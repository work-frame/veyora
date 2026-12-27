import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { sql } from 'kysely';
import { createDatabase, type Database } from '../../src/db/pool.ts';
import { silentLogger } from '../helpers.ts';
import { createTestDatabase } from './harness.ts';
import { migrateTest } from './migrations.ts';
import { placeBefore0009, placeUndispatchable as place } from './order-fixtures.ts';
import { schemaOf } from './schema-snapshot.ts';

/** Migration 0009 on a database as it is today: 0001 to 0008. */

const open: Database[] = [];
after(() => Promise.all(open.map((db) => db.destroy())));
const ADMIN = '00000000-0000-4000-8000-000000000001';

async function shopBefore(name: string) {
  const url = await createTestDatabase(name);
  await migrateTest(url, { count: 8 });
  const db = createDatabase({ DATABASE_URL: url, DATABASE_POOL_MAX: 3 }, silentLogger);
  open.push(db);
  await sql`INSERT INTO users (id, email, full_name, password_hash, role) VALUES (${ADMIN}, 'a@example.test', 'Admin', '$argon2id$placeholder', 'admin')`.execute(db);
  const { rows } = await sql<{ id: string }>`WITH c AS (INSERT INTO categories (name, slug) VALUES ('Shoes', 'shoes') RETURNING id), p AS (INSERT INTO products (category_id, name, slug) SELECT id, 'Shoe', 'shoe' FROM c RETURNING id),
    v AS (INSERT INTO product_variants (product_id, sku, price_kobo, on_hand_qty) SELECT id, 'SKU-1', 1000, 10 FROM p RETURNING id)
    INSERT INTO inventory_movements (variant_id, kind, delta, qty_before, qty_after, reserved_delta, reserved_before, reserved_after, reason, actor_user_id)
    SELECT id, 'initial', 10, 0, 10, 0, 0, 0, 'Opening', ${ADMIN} FROM v RETURNING variant_id AS id`.execute(db);
  await sql`INSERT INTO addresses (user_id, label, recipient_name, phone, street, city, state) VALUES (${ADMIN}, 'Home', 'Ada', '08031234567', '1 Street', 'Ikeja', 'Lagos')`.execute(db);
  return { url, db, variantId: rows[0]?.id ?? '' };
}
const dataOf = async (db: Database) =>
  (await sql`SELECT to_jsonb(u) AS row FROM users u UNION ALL SELECT to_jsonb(v) FROM product_variants v UNION ALL SELECT to_jsonb(m) FROM inventory_movements m
    UNION ALL SELECT to_jsonb(a) FROM addresses a UNION ALL (SELECT to_jsonb(s) FROM delivery_states s ORDER BY state)`.execute(db)).rows;

test('it upgrades a shop with data, touches none of it, and can be undone until the first order', async () => {
  const { url, db, variantId } = await shopBefore('orders_upgrade');
  const before = [await schemaOf(db), await dataOf(db)];
  assert.deepEqual(await migrateTest(url, { count: 1 }), ['0009_orders']);
  assert.deepEqual(await dataOf(db), before[1]);
  const { rows: broken } = await sql`SELECT indexrelid FROM pg_index WHERE NOT indisvalid UNION ALL SELECT oid FROM pg_constraint WHERE NOT convalidated`.execute(db);
  assert.deepEqual(broken, []);
  const upgraded = await schemaOf(db);
  await migrateTest(url, { direction: 'down', count: 1 });
  assert.deepEqual([await schemaOf(db), await dataOf(db)], before);
  assert.deepEqual(await migrateTest(url, { count: 1 }), ['0009_orders']);
  assert.deepEqual(await schemaOf(db), upgraded);

  await place(db, { [variantId]: 2 });
  await assert.rejects(migrateTest(url, { direction: 'down', count: 1 }), /Orders exist/);
  assert.deepEqual(await schemaOf(db), upgraded);
  assert.equal((await db.selectFrom('orders').select('id').execute()).length, 1);
});

test('it refuses a database that already holds an order, or a busy one, and leaves nothing behind', async () => {
  const { url, db, variantId } = await shopBefore('orders_refused');
  const before = await schemaOf(db);
  await db.transaction().execute(async (tx) => {
    await sql`LOCK TABLE orders IN ROW EXCLUSIVE MODE`.execute(tx);
    await assert.rejects(migrateTest(url, { count: 1 }), /lock timeout/);
  });
  assert.deepEqual(await schemaOf(db), before);
  await placeBefore0009(db, variantId, 1);
  await assert.rejects(migrateTest(url, { count: 1 }), /Orders exist without a customer/);
  assert.deepEqual(await schemaOf(db), before);
});
