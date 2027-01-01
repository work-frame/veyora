import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { sql } from 'kysely';
import { createDatabase, type Database } from '../../src/db/pool.ts';
import { silentLogger } from '../helpers.ts';
import { createTestDatabase } from './harness.ts';
import { migrateTest } from './migrations.ts';
import { apply, place } from './order-fixtures.ts';
import { schemaOf } from './schema-snapshot.ts';

/** Migration 0015 on a shop that used 0014. */
const open: Database[] = [];
after(() => Promise.all(open.map((db) => db.destroy())));
const ADMIN = '00000000-0000-4000-8000-000000000001';

test('it finds a false entry that 0014 accepted, upgrades a shop without one, and keeps codes that are in use', async () => {
  const url = await createTestDatabase('codes_upgrade');
  await migrateTest(url, { count: 14 });
  const db = createDatabase({ DATABASE_URL: url, DATABASE_POOL_MAX: 3 }, silentLogger);
  open.push(db);
  await sql`INSERT INTO users (id, email, full_name, password_hash, role) VALUES (${ADMIN}, 'a@example.test', 'Admin', '$argon2id$placeholder', 'admin')`.execute(db);
  const { rows } = await sql<{ id: string }>`WITH c AS (INSERT INTO categories (name, slug) VALUES ('Shoes', 'shoes') RETURNING id), p AS (INSERT INTO products (category_id, name, slug) SELECT id, 'Shoe', 'shoe' FROM c RETURNING id),
    v AS (INSERT INTO product_variants (product_id, sku, price_kobo, on_hand_qty) SELECT id, 'SKU-1', 1000, 10 FROM p RETURNING id)
    INSERT INTO inventory_movements (variant_id, kind, delta, qty_before, qty_after, reserved_delta, reserved_before, reserved_after, reason, actor_user_id)
    SELECT id, 'initial', 10, 0, 10, 0, 0, 0, 'Opening', ${ADMIN} FROM v RETURNING variant_id AS id`.execute(db);
  const order = await place(db, { [rows[0]?.id ?? '']: 2 }, true);
  for (const event of ['acceptedForPayOnDelivery', 'preparing', 'dispatched', 'returned'] as const) assert.equal(await apply(db, order, event, ADMIN), true);

  const before = await schemaOf(db);
  const undo = new Error('undo');
  await db.transaction().execute(async (tx) => {
    await sql`INSERT INTO order_events (order_id, kind, note, details, actor_kind, actor_user_id) VALUES (${order}, 'restocked', 'False', '{"units": 2, "items": [{"sku": "SKU-1", "sent": 2, "returned": 2}]}', 'administrator', ${ADMIN})`.execute(tx);
    await sql`SET CONSTRAINTS ALL IMMEDIATE`.execute(tx); // 0014 has no objection.
    throw undo;
  }).catch((err) => assert.equal(err, undo));

  assert.deepEqual(await migrateTest(url), ['0015_sign_in_codes_and_restock_check']);
  const upgraded = await schemaOf(db);
  await migrateTest(url, { direction: 'down', count: 1 });
  assert.deepEqual(await schemaOf(db), before);

  await sql`INSERT INTO order_events (order_id, kind, note, details, actor_kind, actor_user_id) VALUES (${order}, 'restocked', 'False', '{"units": 2, "items": []}', 'administrator', ${ADMIN})`.execute(db);
  await assert.rejects(migrateTest(url), /stock history does not/);
  assert.deepEqual(await schemaOf(db), before, 'nothing of it was applied');
  await sql`ALTER TABLE order_events DISABLE TRIGGER USER`.execute(db);
  await sql`DELETE FROM order_events WHERE kind = 'restocked'`.execute(db);
  await sql`ALTER TABLE order_events ENABLE TRIGGER USER`.execute(db);

  await migrateTest(url);
  assert.deepEqual(await schemaOf(db), upgraded);
  await sql`INSERT INTO admin_sign_in_codes (user_id, encrypted_key, last_step) VALUES (${ADMIN}, ${Buffer.alloc(48)}, 1)`.execute(db);
  await assert.rejects(migrateTest(url, { direction: 'down', count: 1 }), /second factor/);
});
