import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import express from 'express';
import { sql } from 'kysely';
import { createApp } from '../../src/app.ts';
import { createDatabase } from '../../src/db/pool.ts';
import { Background } from '../../src/lib/background.ts';
import { createHealthRouter } from '../../src/modules/health/health.routes.ts';
import { createErrorHandler } from '../../src/http/error-handler.ts';
import { silentLogger, testEnv, testImages, withServer } from '../helpers.ts';
import { createTestDatabase } from './harness.ts';
import { migrateTest } from './migrations.ts';

const databaseUrl = await createTestDatabase('migrations');
const db = createDatabase({ DATABASE_URL: databaseUrl, DATABASE_POOL_MAX: 2 }, silentLogger);
after(() => db.destroy());

test('migrations apply from empty, are idempotent, and reverse cleanly', async () => {
  const applied = await migrateTest(databaseUrl);
  assert.deepEqual(applied, ['0001_baseline', '0002_auth', '0003_catalog', '0004_protect_stock_history', '0005_cart', '0006_stock_reservations', '0007_delivery', '0008_addresses', '0009_orders', '0010_order_access_and_emails', '0011_order_management', '0012_restricted_api_role', '0013_catalogue_versions', '0014_returned_orders_and_shop_alerts', '0015_sign_in_codes_and_restock_check']);
  assert.deepEqual(await migrateTest(databaseUrl), []);

  await migrateTest(databaseUrl, { direction: 'down' });
  const { rows } = await sql`
    SELECT relname FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname <> 'schema_migrations'`.execute(db);
  assert.deepEqual(rows, []);

  assert.deepEqual(await migrateTest(databaseUrl), applied);
});

test('the schema rejects plaintext passwords, raw tokens, unknown roles and duplicate emails', async () => {
  const hash = '$argon2id$v=19$placeholder';
  const insert = (email: string, passwordHash: string, role: string) =>
    sql`INSERT INTO users (email, full_name, password_hash, role) VALUES (${email}, 'Ada', ${passwordHash}, ${role}) RETURNING id, updated_at`.execute(db);

  await assert.rejects(insert('a@example.test', 'hunter2', 'customer'), /password_hash_check/);
  await assert.rejects(insert('a@example.test', hash, 'staff'), /role_check/);
  await insert('Ada@Example.test', hash, 'customer');
  await assert.rejects(insert('ada@example.TEST', hash, 'customer'), /users_email_key/);
  await assert.rejects(
    sql`INSERT INTO sessions (user_id, token_hash, expires_at) SELECT id, 'raw-token', now() FROM users`.execute(db),
    /token_hash_check/,
  );
  const { rows } = await sql<{ touched: boolean }>`
    UPDATE users SET full_name = 'Ada L' RETURNING updated_at > created_at AS touched`.execute(db);
  assert.deepEqual(rows, [{ touched: true }]);
});

test('readiness succeeds against a real database', () => {
  const app = createApp({
    env: testEnv,
    logger: silentLogger,
    db,
    mailer: { send: async () => {} },
    background: new Background(silentLogger),
    images: testImages,
  });
  return withServer(app, async (url) => {
    assert.equal((await fetch(`${url}/health/ready`)).status, 200);
  });
});

test('readiness does not wait for ever for a database that does not answer', async () => {
  const busy = createDatabase({ DATABASE_URL: databaseUrl, DATABASE_POOL_MAX: 1 }, silentLogger);
  const sleeping = sql`SELECT pg_sleep(1.5)`.execute(busy);
  const app = express().use(createHealthRouter(busy, silentLogger, 100)).use(createErrorHandler(silentLogger));
  await withServer(app, async (url) => {
    const started = Date.now();
    assert.equal((await fetch(`${url}/ready`)).status, 503);
    assert.ok(Date.now() - started < 1_000);
    await sleeping;
    assert.equal((await fetch(`${url}/ready`)).status, 200, 'and recovers by itself');
  });
  await busy.destroy();
});
