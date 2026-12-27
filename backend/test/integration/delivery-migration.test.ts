import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { sql } from 'kysely';
import { migrate } from '../../src/db/migrate.ts';
import { createDatabase, type Database } from '../../src/db/pool.ts';
import { NIGERIAN_STATES } from '../../src/lib/nigerian-states.ts';
import { silentLogger } from '../helpers.ts';
import { createTestDatabase } from './harness.ts';
import { migrateTest } from './migrations.ts';
import { placeBefore0009 } from './order-fixtures.ts';
import { schemaOf } from './schema-snapshot.ts';

/** Migration 0007 on a database as it is today: 0001 to 0006, with data. */

const open: Database[] = [];
after(() => Promise.all(open.map((db) => db.destroy())));
const ADMIN = '00000000-0000-4000-8000-000000000001';

async function shopBefore(name: string) {
  const url = await createTestDatabase(name);
  await migrateTest(url, { count: 6 });
  const db = createDatabase({ DATABASE_URL: url, DATABASE_POOL_MAX: 3 }, silentLogger);
  open.push(db);
  await sql`INSERT INTO users (id, email, full_name, password_hash, role) VALUES (${ADMIN}, 'a@example.test', 'Admin', '$argon2id$placeholder', 'admin')`.execute(db);
  const { rows } = await sql<{ id: string }>`WITH c AS (INSERT INTO categories (name, slug) VALUES ('Shoes', 'shoes') RETURNING id), p AS (INSERT INTO products (category_id, name, slug) SELECT id, 'Shoe', 'shoe' FROM c RETURNING id),
    v AS (INSERT INTO product_variants (product_id, sku, price_kobo, on_hand_qty) SELECT id, 'SKU-1', 1000, 10 FROM p RETURNING id)
    INSERT INTO inventory_movements (variant_id, kind, delta, qty_before, qty_after, reserved_delta, reserved_before, reserved_after, reason, actor_user_id)
    SELECT id, 'initial', 10, 0, 10, 0, 0, 0, 'Opening', ${ADMIN} FROM v RETURNING variant_id AS id`.execute(db);
  await placeBefore0009(db, rows[0]?.id ?? '', 3);
  return { url, db };
}
const dataOf = async (db: Database) =>
  (await sql`SELECT to_jsonb(u) AS row FROM users u UNION ALL SELECT to_jsonb(v) FROM product_variants v UNION ALL SELECT to_jsonb(m) FROM inventory_movements m
    UNION ALL SELECT to_jsonb(o) FROM orders o UNION ALL SELECT to_jsonb(r) FROM stock_reservations r`.execute(db)).rows;

test('it upgrades a shop with data, touches none of it, and can be undone while unused', async () => {
  const { url, db } = await shopBefore('delivery_upgrade');
  const before = [await schemaOf(db), await dataOf(db)];
  assert.deepEqual(await migrateTest(url, { count: 1 }), ['0007_delivery']);
  assert.deepEqual(await dataOf(db), before[1]);

  // Nothing is offered, and no area, method or fee has been invented.
  const { rows: states } = await sql<{ state: string }>`SELECT state FROM delivery_states WHERE NOT is_active AND version = 1 AND updated_by IS NULL ORDER BY state COLLATE "C"`.execute(db);
  assert.deepEqual(states.map((s) => s.state), [...NIGERIAN_STATES].sort());
  const { rows: others } = await sql`SELECT 1 FROM delivery_areas UNION ALL SELECT 1 FROM delivery_methods UNION ALL SELECT 1 FROM delivery_rates UNION ALL SELECT 1 FROM delivery_changes`.execute(db);
  assert.deepEqual(others, []);
  const { rows: broken } = await sql`SELECT indexrelid FROM pg_index WHERE NOT indisvalid UNION ALL SELECT oid FROM pg_constraint WHERE NOT convalidated`.execute(db);
  assert.deepEqual(broken, []);

  const upgraded = await schemaOf(db);
  await migrateTest(url, { direction: 'down', count: 1 });
  assert.deepEqual([await schemaOf(db), await dataOf(db)], before);
  assert.deepEqual(await migrateTest(url, { count: 1 }), ['0007_delivery']);
  assert.deepEqual(await schemaOf(db), upgraded);

  // Addresses follow as a separate step.
  assert.deepEqual(await migrateTest(url, { count: 1 }), ['0008_addresses']);
});

test('undoing is refused once anything is configured, and changes nothing', async () => {
  const { url, db } = await shopBefore('delivery_undo');
  await migrateTest(url, { count: 1 });
  await sql`UPDATE delivery_states SET is_active = true, updated_by = ${ADMIN} WHERE state = 'Lagos'`.execute(db);
  const before = await schemaOf(db);
  await assert.rejects(migrateTest(url, { direction: 'down', count: 1 }), /Delivery has been configured/);
  assert.deepEqual(await schemaOf(db), before);
  assert.equal((await db.selectFrom('delivery_changes').select('id').execute()).length, 1);
});

test('it gives up instead of waiting behind a busy users table, and leaves nothing behind', async () => {
  const { url, db } = await shopBefore('delivery_busy');
  const before = await schemaOf(db);
  await db.transaction().execute(async (tx) => {
    await sql`UPDATE users SET full_name = 'Busy'`.execute(tx);
    await assert.rejects(migrateTest(url), /lock timeout/);
  });
  assert.deepEqual(await schemaOf(db), before);
  assert.deepEqual(await migrateTest(url, { count: 2 }), ['0007_delivery', '0008_addresses'], 'and then it works');
});

test('0008 cannot be applied before 0007 without the mistake being refused', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'veyora-order-'));
  after(() => rm(dir, { recursive: true, force: true }));
  for (const source of ['../../migrations', '../../../docs/proposals']) {
    const folder = fileURLToPath(new URL(source, import.meta.url));
    for (const file of await readdir(folder).catch(() => [])) if (file < '0009' && !file.startsWith('0007')) await copyFile(join(folder, file), join(dir, file));
  }
  const url = await createTestDatabase('delivery_order');
  assert.equal((await migrate(url, silentLogger, { dir })).at(-1), '0008_addresses');
  await assert.rejects(migrateTest(url), /Not run migration 0007_delivery is preceding already run migration 0008_addresses/);
});
