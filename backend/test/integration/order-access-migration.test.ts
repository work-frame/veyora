import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { sql } from 'kysely';
import { createDatabase, type Database } from '../../src/db/pool.ts';
import { silentLogger } from '../helpers.ts';
import { createTestDatabase } from './harness.ts';
import { migrateTest } from './migrations.ts';
import { apply, placeUndispatchable as place } from './order-fixtures.ts';
import { schemaOf } from './schema-snapshot.ts';

/** Migration 0010 on a database as it is today, 0001 to 0009, that already holds an order. */

const open: Database[] = [];
after(() => Promise.all(open.map((db) => db.destroy())));
const ADMIN = '00000000-0000-4000-8000-000000000001';

async function shopBefore(name: string) {
  const url = await createTestDatabase(name);
  await migrateTest(url, { count: 9 });
  const db = createDatabase({ DATABASE_URL: url, DATABASE_POOL_MAX: 3 }, silentLogger);
  open.push(db);
  await sql`INSERT INTO users (id, email, full_name, password_hash, role) VALUES (${ADMIN}, 'a@example.test', 'Admin', '$argon2id$placeholder', 'admin')`.execute(db);
  const { rows } = await sql<{ id: string }>`WITH c AS (INSERT INTO categories (name, slug) VALUES ('Shoes', 'shoes') RETURNING id), p AS (INSERT INTO products (category_id, name, slug) SELECT id, 'Shoe', 'shoe' FROM c RETURNING id),
    v AS (INSERT INTO product_variants (product_id, sku, price_kobo, on_hand_qty) SELECT id, 'SKU-1', 1000, 10 FROM p RETURNING id)
    INSERT INTO inventory_movements (variant_id, kind, delta, qty_before, qty_after, reserved_delta, reserved_before, reserved_after, reason, actor_user_id)
    SELECT id, 'initial', 10, 0, 10, 0, 0, 0, 'Opening', ${ADMIN} FROM v RETURNING variant_id AS id`.execute(db);
  return { url, db, orderId: await place(db, { [rows[0]?.id ?? '']: 2 }) };
}
const dataOf = async (db: Database) =>
  (await sql`SELECT to_jsonb(o) AS row FROM orders o UNION ALL SELECT to_jsonb(i) FROM order_items i UNION ALL SELECT to_jsonb(e) FROM order_events e
    UNION ALL SELECT to_jsonb(r) FROM stock_reservations r UNION ALL SELECT to_jsonb(m) FROM inventory_movements m UNION ALL SELECT to_jsonb(v) FROM product_variants v`.execute(db)).rows;

test('it upgrades a shop that has orders, touches none of them, and can be undone while unused', async () => {
  const { url, db, orderId } = await shopBefore('access_upgrade');
  const before = [await schemaOf(db), await dataOf(db)];
  assert.deepEqual(await migrateTest(url, { count: 1 }), ['0010_order_access_and_emails']);
  assert.deepEqual(await dataOf(db), before[1]);
  const { rows: broken } = await sql`SELECT indexrelid FROM pg_index WHERE NOT indisvalid UNION ALL SELECT oid FROM pg_constraint WHERE NOT convalidated`.execute(db);
  assert.deepEqual(broken, []);
  const upgraded = await schemaOf(db);
  await migrateTest(url, { direction: 'down', count: 1 });
  assert.deepEqual([await schemaOf(db), await dataOf(db)], before);
  assert.deepEqual(await migrateTest(url, { count: 1 }), ['0010_order_access_and_emails']);
  assert.deepEqual(await schemaOf(db), upgraded);

  // The earlier order works on, and once an email exists the migration stays.
  assert.equal(await apply(db, orderId, 'cancelledByAdministrator', ADMIN), true);
  await assert.rejects(migrateTest(url, { direction: 'down', count: 1 }), /links or emails exist/);
  assert.deepEqual(await schemaOf(db), upgraded);
  assert.equal((await db.selectFrom('order_emails').select('id').execute()).length, 1);
});

test('undoing is refused for a link or a request to cancel, too', async () => {
  const { url, db, orderId } = await shopBefore('access_undo');
  await migrateTest(url, { count: 1 });
  await sql`INSERT INTO order_access (order_id, kind, token_hash, expires_at) VALUES (${orderId}, 'view_link', sha256('x'), now() + interval '1 day')`.execute(db);
  await assert.rejects(migrateTest(url, { direction: 'down', count: 1 }), /links or emails exist/);
  await sql`DELETE FROM order_access`.execute(db);
  await sql`INSERT INTO order_events (order_id, kind, actor_kind) VALUES (${orderId}, 'cancel_requested', 'guest')`.execute(db);
  await assert.rejects(migrateTest(url, { direction: 'down', count: 1 }), /links or emails exist/);
});

test('it gives up on a busy orders table and leaves nothing behind', async () => {
  const { url, db } = await shopBefore('access_busy');
  const before = await schemaOf(db);
  await db.transaction().execute(async (tx) => {
    await sql`UPDATE orders SET updated_at = now()`.execute(tx);
    await assert.rejects(migrateTest(url, { count: 1 }), /lock timeout/);
  });
  assert.deepEqual(await schemaOf(db), before);
  assert.deepEqual(await migrateTest(url, { count: 1 }), ['0010_order_access_and_emails'], 'and then it works');
});
