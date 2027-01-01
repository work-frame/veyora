import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { sql } from 'kysely';
import { createDatabase } from '../../src/db/pool.ts';
import { assertRestrictedRole } from '../../src/db/restricted-role.ts';
import { silentLogger } from '../helpers.ts';
import { asApiRole, createHarness } from './harness.ts';
import { createCategory, createProduct, setUpAdmin } from './catalog-fixtures.ts';
import { schemaOf } from './schema-snapshot.ts';
import { migrateTest } from './migrations.ts';

/** Migration 0012. Every other integration test runs the server with this role, so they show that it is allowed enough. */
const h = await createHarness('restricted_role');
const api = createDatabase({ DATABASE_URL: asApiRole(h.databaseUrl), DATABASE_POOL_MAX: 2 }, silentLogger);
after(async () => { await api.destroy(); await h.close(); });
const admin = await setUpAdmin(h);
await createProduct(admin, (await createCategory(admin)).id);

const denied = (statement: string) => assert.rejects(sql.raw(statement).execute(api), /permission denied|must be owner/, statement);

test('the server cannot make an administrator, rewrite history or change the schema', async () => {
  assert.equal((await sql<{ name: string }>`SELECT current_user AS name`.execute(api)).rows[0]?.name, 'veyora_api');
  for (const statement of [
    "UPDATE users SET role = 'admin'",
    'UPDATE users SET disabled_at = NULL',
    "INSERT INTO users (email, full_name, password_hash, role) VALUES ('x@example.test', 'X', '$argon2id$x', 'admin')",
    'DELETE FROM users',
    ...['order_items', 'order_events', 'inventory_movements', 'delivery_changes'].flatMap((t) => [`DELETE FROM ${t}`, `TRUNCATE ${t} CASCADE`, `ALTER TABLE ${t} DISABLE TRIGGER ALL`]),
    "UPDATE inventory_movements SET reason = 'x'", "UPDATE order_events SET note = 'x'", 'UPDATE order_items SET quantity = 1', "UPDATE delivery_changes SET change_note = 'x'",
    'DELETE FROM orders', 'DELETE FROM stock_reservations', 'DELETE FROM delivery_states',
    'SET session_replication_role = replica', 'CREATE TABLE extra ()', 'DROP TABLE users', 'SELECT * FROM schema_migrations',
    'ALTER TABLE users DISABLE ROW LEVEL SECURITY',
  ]) await denied(statement);
});

test('every table has Row Level Security and one policy, for the server only', async () => {
  const { rows } = await sql<{ name: string; secured: boolean; policies: string[] }>`
    SELECT c.relname AS name, c.relrowsecurity AS secured, coalesce(array_agg(p.polroles::regrole[]::text) FILTER (WHERE p.oid IS NOT NULL), '{}') AS policies
    FROM pg_class c LEFT JOIN pg_policy p ON p.polrelid = c.oid
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' GROUP BY c.oid ORDER BY 1`.execute(h.db);
  assert.ok(rows.length >= 26);
  // A new table must be added to the grants and policies in its own migration.
  for (const { name, secured, policies } of rows) {
    assert.deepEqual({ name, secured, policies }, { name, secured: true, policies: name === 'schema_migrations' ? [] : ['{veyora_api}'] });
  }
});

test('another role sees no rows, even if it is granted a table', async () => {
  await h.db.transaction().execute(async (tx) => {
    await sql`CREATE ROLE veyora_test_stranger`.execute(tx);
    await sql`GRANT veyora_test_stranger TO CURRENT_USER`.execute(tx); // The owner is not a superuser on Supabase.
    await sql`GRANT SELECT, INSERT ON users, categories TO veyora_test_stranger`.execute(tx);
    await sql`SET LOCAL ROLE veyora_test_stranger`.execute(tx);
    assert.deepEqual((await sql`SELECT id FROM users UNION ALL SELECT id FROM categories`.execute(tx)).rows, []);
    await sql`SAVEPOINT before`.execute(tx);
    await assert.rejects(sql`INSERT INTO categories (name, slug) VALUES ('X', 'x')`.execute(tx), /row-level security/);
    await sql`ROLLBACK TO before`.execute(tx);
    await sql`RESET ROLE`.execute(tx);
    throw new Error('roll back');
  }).catch((err: Error) => assert.equal(err.message, 'roll back'));
});

test('a production server refuses the owner of the tables', async () => {
  await assert.rejects(assertRestrictedRole(h.db), /restricted role veyora_api/);
  await assertRestrictedRole(api);
});

test('it can be undone and applied again', async () => {
  const before = await schemaOf(h.db);
  await migrateTest(h.databaseUrl, { direction: 'down', count: 4 });
  assert.deepEqual((await sql`SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relrowsecurity`.execute(h.db)).rows, []);
  await denied('SELECT id FROM categories');
  assert.deepEqual(await migrateTest(h.databaseUrl), ['0012_restricted_api_role', '0013_catalogue_versions', '0014_returned_orders_and_shop_alerts', '0015_sign_in_codes_and_restock_check']);
  assert.deepEqual(await schemaOf(h.db), before);
  assert.equal((await admin.get('/admin/products')).status, 200);
});
