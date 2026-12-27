import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { sql } from 'kysely';
import { createDatabase, type Database } from '../../src/db/pool.ts';
import { silentLogger } from '../helpers.ts';
import { createTestDatabase } from './harness.ts';
import { migrateTest } from './migrations.ts';
import { place } from './order-fixtures.ts';

/** Migration 0006 on a database that already has stock and history. */

const open: Database[] = [];
after(() => Promise.all(open.map((db) => db.destroy())));

const ADMIN = '00000000-0000-4000-8000-000000000001';

/** A shop as it was before: 20 variants, one never stocked, one sold out, one retired, with several changes each. */
async function shopBefore(name: string) {
  const url = await createTestDatabase(name);
  await migrateTest(url, { count: 5 });
  const db = createDatabase({ DATABASE_URL: url, DATABASE_POOL_MAX: 3 }, silentLogger);
  open.push(db);
  await sql`INSERT INTO users (id, email, full_name, password_hash, role) VALUES (${ADMIN}, 'a@example.test', 'Admin', '$argon2id$placeholder', 'admin')`.execute(db);
  await sql`WITH c AS (INSERT INTO categories (name, slug) VALUES ('Shoes', 'shoes') RETURNING id), p AS (INSERT INTO products (category_id, name, slug) SELECT id, 'Shoe', 'shoe' FROM c RETURNING id)
    INSERT INTO product_variants (product_id, sku, price_kobo, options, is_active, stock_qty)
    SELECT p.id, 'SKU-' || n, 1000, jsonb_build_object('Size', n), n <> 3, CASE n WHEN 1 THEN 0 WHEN 2 THEN 0 ELSE n + 4 END FROM p, generate_series(1, 20) n`.execute(db);
  // Opening stock 10, less 6, plus or minus the rest. SKU-1 was never stocked.
  await sql`INSERT INTO inventory_movements (variant_id, kind, delta, qty_before, qty_after, reason, actor_user_id)
    SELECT v.id, m.kind, m.after - m.before, m.before, m.after, 'Before', ${ADMIN} FROM product_variants v,
      LATERAL (VALUES (1, 'initial', 0, 10), (2, 'reduction', 10, 4), (3, 'correction', 4, v.stock_qty)) AS m (n, kind, before, after)
    WHERE v.sku <> 'SKU-1' AND m.before <> m.after ORDER BY v.id, m.n`.execute(db);
  return { url, db };
}

/** Every column, constraint, index, trigger and function. */
const schemaOf = async (db: Database) => (await sql`
  SELECT 'column' AS kind, table_name || '.' || column_name AS name, concat_ws(' ', data_type, is_nullable, column_default, generation_expression) AS definition
    FROM information_schema.columns WHERE table_schema = 'public'
  UNION ALL SELECT 'constraint', conrelid::regclass || '.' || conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = 'public'::regnamespace
  UNION ALL SELECT 'index', indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'
  UNION ALL SELECT 'trigger', tgrelid::regclass || '.' || tgname, pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal
  UNION ALL SELECT 'function', p.oid::regprocedure::text, p.prosrc FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  ORDER BY 1, 2, 3`.execute(db)).rows;

const OLD_HISTORY = sql`id, variant_id, kind, delta, qty_before, qty_after, reason, actor_user_id, created_at`;
const historyOf = async (db: Database) => (await sql`SELECT ${OLD_HISTORY} FROM inventory_movements ORDER BY id`.execute(db)).rows;
/** Where each row is stored: it changes if a row is rewritten, even with the same values. */
const storageOf = async (db: Database) => (await sql`SELECT id, ctid::text, xmin::text FROM inventory_movements ORDER BY id`.execute(db)).rows;
const stockOf = async (db: Database, column: 'stock_qty' | 'on_hand_qty') =>
  (await sql`SELECT id, sku, is_active, ${sql.ref(column)} AS quantity, updated_at FROM product_variants ORDER BY id`.execute(db)).rows;
const everything = async (db: Database) => ({ schema: await schemaOf(db), stock: await stockOf(db, 'stock_qty'), history: await historyOf(db), storage: await storageOf(db) });

test('existing stock becomes stock on hand, and no history row is touched', async () => {
  const { url, db } = await shopBefore('stock_upgrade');
  const before = await everything(db);
  assert.equal(before.stock.length, 20);
  assert.ok(before.history.length > 50);

  assert.deepEqual(await migrateTest(url), ['0006_stock_reservations']);
  assert.deepEqual(await stockOf(db, 'on_hand_qty'), before.stock);
  assert.deepEqual(await historyOf(db), before.history);
  assert.deepEqual(await storageOf(db), before.storage, 'not even rewritten with the same values');
  const { rows } = await sql`SELECT id FROM product_variants WHERE reserved_qty <> 0 OR available_qty <> on_hand_qty
    UNION ALL SELECT id FROM inventory_movements WHERE (reserved_delta, reserved_before, reserved_after) <> (0, 0, 0) OR reservation_id IS NOT NULL`.execute(db);
  assert.deepEqual(rows, [], 'nothing was reserved before');

  // Undo, compare, and apply again.
  await migrateTest(url, { direction: 'down', count: 1 });
  const undone = await everything(db);
  assert.deepEqual(undone.schema, before.schema);
  assert.deepEqual([undone.stock, undone.history], [before.stock, before.history]);
  assert.deepEqual(await migrateTest(url), ['0006_stock_reservations']);
  assert.deepEqual(await stockOf(db, 'on_hand_qty'), before.stock);
});

test('undoing is refused once an order exists, and changes nothing', async () => {
  const { url, db } = await shopBefore('stock_undo');
  await migrateTest(url);
  const variant = await db.selectFrom('product_variants').select('id').where('sku', '=', 'SKU-9').executeTakeFirstOrThrow();
  await place(db, { [variant.id]: 2 });
  const before = [await schemaOf(db), await stockOf(db, 'on_hand_qty'), await historyOf(db)];
  await assert.rejects(migrateTest(url, { direction: 'down', count: 1 }), /Orders exist/);
  assert.deepEqual([await schemaOf(db), await stockOf(db, 'on_hand_qty'), await historyOf(db)], before);
});

test('a migration that cannot finish leaves the database exactly as it was', async () => {
  const { url, db } = await shopBefore('stock_failure');
  const unchangedAfter = async (reason: RegExp) => {
    const before = await everything(db);
    await assert.rejects(migrateTest(url), reason);
    assert.deepEqual(await everything(db), before);
  };

  // Stock that disagrees with its history, in either direction.
  for (const wrong of [1, -1]) {
    await sql`UPDATE product_variants SET stock_qty = stock_qty + ${wrong}::int WHERE sku IN ('SKU-5', 'SKU-6')`.execute(db);
    await unchangedAfter(/Stock does not match its history for: SKU-5, SKU-6/);
    await sql`UPDATE product_variants SET stock_qty = stock_qty - ${wrong}::int WHERE sku IN ('SKU-5', 'SKU-6')`.execute(db);
  }

  // A failure near the end, after the tables have been changed.
  await sql`CREATE FUNCTION check_order_agrees() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NULL; END'`.execute(db);
  await unchangedAfter(/check_order_agrees/);
  await sql`DROP FUNCTION check_order_agrees()`.execute(db);

  // Someone is using the stock: it gives up instead of holding up the shop.
  await db.transaction().execute(async (tx) => {
    await sql`SELECT 1 FROM product_variants FOR UPDATE`.execute(tx);
    const started = Date.now();
    await unchangedAfter(/lock timeout/);
    assert.ok(Date.now() - started < 10_000);
  });

  assert.deepEqual(await migrateTest(url), ['0006_stock_reservations'], 'and then it works');
});
