import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { sql } from 'kysely';
import { createDatabase, type Database } from '../../src/db/pool.ts';
import { silentLogger } from '../helpers.ts';
import { createTestDatabase } from './harness.ts';
import { migrateTest } from './migrations.ts';
import { apply, bypassingTriggers, placeUndispatchable } from './order-fixtures.ts';
import { schemaOf } from './schema-snapshot.ts';

/** Migration 0011 on a database as it is today, 0001 to 0010, that already holds an order with an email. */

const open: Database[] = [];
after(() => Promise.all(open.map((db) => db.destroy())));
const ADMIN = '00000000-0000-4000-8000-000000000001';

async function shopBefore(name: string) {
  const url = await createTestDatabase(name);
  await migrateTest(url, { count: 10 });
  const db = createDatabase({ DATABASE_URL: url, DATABASE_POOL_MAX: 3 }, silentLogger);
  open.push(db);
  await sql`INSERT INTO users (id, email, full_name, password_hash, role) VALUES (${ADMIN}, 'a@example.test', 'Admin', '$argon2id$placeholder', 'admin')`.execute(db);
  const { rows } = await sql<{ id: string }>`WITH c AS (INSERT INTO categories (name, slug) VALUES ('Shoes', 'shoes') RETURNING id), p AS (INSERT INTO products (category_id, name, slug) SELECT id, 'Shoe', 'shoe' FROM c RETURNING id),
    v AS (INSERT INTO product_variants (product_id, sku, price_kobo, on_hand_qty) SELECT id, 'SKU-1', 1000, 10 FROM p RETURNING id)
    INSERT INTO inventory_movements (variant_id, kind, delta, qty_before, qty_after, reserved_delta, reserved_before, reserved_after, reason, actor_user_id)
    SELECT id, 'initial', 10, 0, 10, 0, 0, 0, 'Opening', ${ADMIN} FROM v RETURNING variant_id AS id`.execute(db);
  const [orderId, cancelled] = [await placeUndispatchable(db, { [rows[0]?.id ?? '']: 2 }), await placeUndispatchable(db, { [rows[0]?.id ?? '']: 1 })];
  await apply(db, cancelled, 'cancelledByAdministrator', ADMIN);
  return { url, db, orderId };
}
/** Everything as it was, without the columns that 0011 adds. */
const dataOf = async (db: Database) =>
  (await sql`SELECT to_jsonb(o) - ARRAY['version', 'carrier_name', 'tracking_number'] AS row FROM orders o UNION ALL SELECT to_jsonb(i) FROM order_items i UNION ALL SELECT to_jsonb(e) - 'details' FROM order_events e
    UNION ALL SELECT to_jsonb(m) - 'attempts_before' FROM order_emails m UNION ALL SELECT to_jsonb(r) FROM stock_reservations r UNION ALL SELECT to_jsonb(s) FROM inventory_movements s`.execute(db)).rows;

test('it upgrades a shop that has orders, touches none of them, and can be undone while unused', async () => {
  const { url, db, orderId } = await shopBefore('management_upgrade');
  const before = [await schemaOf(db), await dataOf(db)];
  assert.deepEqual(await migrateTest(url, { count: 1 }), ['0011_order_management']);
  assert.deepEqual(await dataOf(db), before[1]);
  const { rows: broken } = await sql`SELECT indexrelid FROM pg_index WHERE NOT indisvalid UNION ALL SELECT oid FROM pg_constraint WHERE NOT convalidated`.execute(db);
  assert.deepEqual(broken, []);
  const upgraded = await schemaOf(db);
  await migrateTest(url, { direction: 'down', count: 1 });
  assert.deepEqual([await schemaOf(db), await dataOf(db)], before);
  assert.deepEqual(await migrateTest(url, { count: 1 }), ['0011_order_management']);
  assert.deepEqual(await schemaOf(db), upgraded);

  // Undoing is refused once an administrator has done anything.
  await sql`INSERT INTO order_events (order_id, kind, note, actor_kind, actor_user_id) VALUES (${orderId}, 'note', 'Test', 'administrator', ${ADMIN})`.execute(db);
  await assert.rejects(migrateTest(url, { direction: 'down', count: 1 }), /Orders have been managed/);
  assert.deepEqual(await schemaOf(db), upgraded);
});

test('undoing is refused for dispatch details, too', async () => {
  const { url, db, orderId } = await shopBefore('management_undo');
  await migrateTest(url, { count: 1 });
  await bypassingTriggers(db, (tx) => sql`UPDATE orders SET carrier_name = 'Test' WHERE id = ${orderId}`.execute(tx));
  await assert.rejects(migrateTest(url, { direction: 'down', count: 1 }), /Orders have been managed/);
});

test('it refuses a busy table or a dispatched order without a carrier, and leaves nothing behind', async () => {
  const { url, db, orderId } = await shopBefore('management_refused');
  const before = await schemaOf(db);
  await db.transaction().execute(async (tx) => {
    await sql`UPDATE orders SET updated_at = now()`.execute(tx);
    await assert.rejects(migrateTest(url, { count: 1 }), /lock timeout/);
  });
  assert.deepEqual(await schemaOf(db), before);
  await bypassingTriggers(db, (tx) => sql`UPDATE orders SET status = 'shipped' WHERE id = ${orderId}`.execute(tx));
  await assert.rejects(migrateTest(url, { count: 1 }), /without a carrier/);
  assert.deepEqual(await schemaOf(db), before);
});
