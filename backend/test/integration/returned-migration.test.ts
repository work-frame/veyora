import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { sql } from 'kysely';
import { createDatabase, type Database } from '../../src/db/pool.ts';
import { silentLogger } from '../helpers.ts';
import { createTestDatabase } from './harness.ts';
import { migrateTest } from './migrations.ts';
import { apply, place } from './order-fixtures.ts';
import { schemaOf } from './schema-snapshot.ts';

/** Migration 0014 on a database as it is today, 0001 to 0013, with orders in different states. */
const open: Database[] = [];
after(() => Promise.all(open.map((db) => db.destroy())));
const ADMIN = '00000000-0000-4000-8000-000000000001';

test('it upgrades a shop that has orders, touches none of them, and can be undone until it is used', async () => {
  const url = await createTestDatabase('returned_upgrade');
  await migrateTest(url, { count: 13 });
  const db = createDatabase({ DATABASE_URL: url, DATABASE_POOL_MAX: 3 }, silentLogger);
  open.push(db);
  await sql`INSERT INTO users (id, email, full_name, password_hash, role) VALUES (${ADMIN}, 'a@example.test', 'Admin', '$argon2id$placeholder', 'admin')`.execute(db);
  const { rows } = await sql<{ id: string }>`WITH c AS (INSERT INTO categories (name, slug) VALUES ('Shoes', 'shoes') RETURNING id), p AS (INSERT INTO products (category_id, name, slug) SELECT id, 'Shoe', 'shoe' FROM c RETURNING id),
    v AS (INSERT INTO product_variants (product_id, sku, price_kobo, on_hand_qty) SELECT id, 'SKU-1', 1000, 10 FROM p RETURNING id)
    INSERT INTO inventory_movements (variant_id, kind, delta, qty_before, qty_after, reserved_delta, reserved_before, reserved_after, reason, actor_user_id)
    SELECT id, 'initial', 10, 0, 10, 0, 0, 0, 'Opening', ${ADMIN} FROM v RETURNING variant_id AS id`.execute(db);
  const item = rows[0]?.id ?? '';
  const shipped = await place(db, { [item]: 2 }, true);
  for (const event of ['acceptedForPayOnDelivery', 'preparing', 'dispatched'] as const) assert.equal(await apply(db, shipped, event, ADMIN), true);
  await place(db, { [item]: 1 }, true);

  const dataOf = async () => (await sql`SELECT to_jsonb(o) AS row FROM orders o UNION ALL SELECT to_jsonb(e) FROM order_events e UNION ALL SELECT to_jsonb(m) FROM order_emails m
    UNION ALL SELECT to_jsonb(r) FROM stock_reservations r UNION ALL SELECT to_jsonb(s) FROM inventory_movements s ORDER BY 1`.execute(db)).rows;
  const before = [await schemaOf(db), await dataOf()];
  const NAME = '0014_returned_orders_and_shop_alerts';
  assert.deepEqual(await migrateTest(url, { count: 1 }), [NAME]);
  assert.deepEqual(await dataOf(), before[1]);
  const { rows: broken } = await sql`SELECT indexrelid FROM pg_index WHERE NOT indisvalid UNION ALL SELECT oid FROM pg_constraint WHERE NOT convalidated`.execute(db);
  assert.deepEqual(broken, []);
  const upgraded = await schemaOf(db);
  await migrateTest(url, { direction: 'down', count: 1 });
  assert.deepEqual([await schemaOf(db), await dataOf()], before);
  await migrateTest(url, { count: 1 });
  assert.deepEqual(await schemaOf(db), upgraded);

  assert.equal(await apply(db, shipped, 'returned', ADMIN), true);
  await assert.rejects(migrateTest(url, { direction: 'down', count: 1 }), /would destroy their history/);
  assert.deepEqual(await schemaOf(db), upgraded);

  // Gives up rather than blocking a busy shop.
  await db.transaction().execute(async (tx) => {
    await sql`UPDATE orders SET updated_at = now()`.execute(tx);
    await assert.rejects(migrateTest(url, { direction: 'down', count: 1 }), /lock timeout/);
  });
});
