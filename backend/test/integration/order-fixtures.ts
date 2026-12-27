import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import type { Database } from '../../src/db/pool.ts';
import type { OrderStatus, PaymentStatus } from '../../src/db/schema.ts';
import { runTransaction } from '../../src/db/transaction.ts';
import { createOrderNumber } from '../../src/modules/checkout/checkout.service.ts';
import { applyToOrder, placeOrder, type NewOrder, type OrderEvent } from '../../src/modules/orders/order-stock.ts';

/** An inactive delivery area and method, for tests about stock that do not care about delivery. Needs an existing user. */
async function anyDelivery(db: Database): Promise<{ areaId: string; methodId: string }> {
  await sql`INSERT INTO delivery_areas (state, name, covers, updated_by) SELECT 'Zamfara', 'Fixture', 'Nowhere', id FROM users ORDER BY id LIMIT 1 ON CONFLICT DO NOTHING`.execute(db);
  await sql`INSERT INTO delivery_methods (name, updated_by) SELECT 'Fixture', id FROM users ORDER BY id LIMIT 1 ON CONFLICT DO NOTHING`.execute(db);
  const area = await db.selectFrom('delivery_areas').select('id').where('name', '=', 'Fixture').executeTakeFirstOrThrow();
  const method = await db.selectFrom('delivery_methods').select('id').where('name', '=', 'Fixture').executeTakeFirstOrThrow();
  return { areaId: area.id, methodId: method.id };
}

/** A complete guest order. Every value is invented. */
export async function newOrder(db: Database, items: [variantId: string, quantity: number][], payOnDelivery = false): Promise<NewOrder> {
  const { areaId, methodId } = await anyDelivery(db);
  const subtotal = items.reduce((total, [, quantity]) => total + 1000 * quantity, 0);
  return {
    details: {
      order_number: createOrderNumber(), user_id: null, guest_token_hash: randomBytes(32), request_key: randomUUID(), request_hash: randomBytes(32),
      customer_name: 'Test Person', customer_email: 'guest@example.test', customer_phone: '08031234567',
      shipping_street: '1 Test Street', shipping_landmark: '', shipping_city: 'Gusau', customer_note: '',
      delivery_state: 'Zamfara', delivery_area_id: areaId, delivery_area_name: 'Fixture', delivery_area_covers: 'Nowhere', delivery_area_terms: 1,
      delivery_method_id: methodId, delivery_method_name: 'Fixture', delivery_method_description: '', delivery_method_terms: 1,
      delivery_rate_terms: 1, delivery_min_days: 1, delivery_max_days: 2,
      pay_on_delivery: payOnDelivery, payment_method: 'test', payment_method_name: 'Test', expires_at: new Date(Date.now() + 3_600_000),
      subtotal_kobo: subtotal, delivery_fee_kobo: 500, total_kobo: subtotal + 500,
    },
    items: items.map(([variant_id, quantity]) => ({
      variant_id, quantity, product_name: 'Item', sku: 'SKU', options: '{}', image_url: null, image_storage_key: null, unit_price_kobo: 1000,
    })),
  };
}

/** With dispatch details, so that tests about states and stock can go straight to 'shipped'. */
export async function place(db: Database, items: Record<string, number>, payOnDelivery = false): Promise<string> {
  const order = await newOrder(db, Object.entries(items), payOnDelivery);
  return runTransaction(db, (tx) => placeOrder(tx, { ...order, details: { ...order.details, carrier_name: 'Fixture', tracking_number: 'T-1' } }));
}

/** As orders really start, and as they were before migration 0011. */
export async function placeUndispatchable(db: Database, items: Record<string, number>): Promise<string> {
  const order = await newOrder(db, Object.entries(items));
  return runTransaction(db, (tx) => placeOrder(tx, order));
}

/** An order as migration 0006 knew it, for tests that upgrade an older database. */
export const placeBefore0009 = (db: Database, variantId: string, quantity: number) =>
  db.transaction().execute(async (tx) => {
    await sql`
      WITH o AS (INSERT INTO orders (payment_status) VALUES ('pending') RETURNING id)
      INSERT INTO order_items (order_id, variant_id, quantity) SELECT id, ${variantId}, ${quantity} FROM o`.execute(tx);
    await sql`
      WITH r AS (
        INSERT INTO stock_reservations (order_item_id, variant_id, quantity, status) SELECT id, variant_id, quantity, 'held' FROM order_items RETURNING *
      ), v AS (
        UPDATE product_variants v SET reserved_qty = v.reserved_qty + r.quantity FROM r WHERE v.id = r.variant_id RETURNING v.id, v.on_hand_qty, v.reserved_qty
      )
      INSERT INTO inventory_movements (variant_id, kind, delta, qty_before, qty_after, reserved_delta, reserved_before, reserved_after, reservation_id, reason)
      SELECT v.id, 'order_reserved', 0, v.on_hand_qty, v.on_hand_qty, r.quantity, v.reserved_qty - r.quantity, v.reserved_qty, r.id, 'Order placed' FROM v, r`.execute(tx);
  });

export const apply = (db: Database, orderId: string, event: OrderEvent, actorId: string | null = null): Promise<boolean> =>
  runTransaction(db, (tx) => applyToOrder(tx, orderId, event, actorId));

/** Changes that do not touch stock, for which later checkpoints add the code. */
export const setOrder = (db: Database, orderId: string, to: { status?: OrderStatus; payment_status?: PaymentStatus }) =>
  db.updateTable('orders').set(to).where('id', '=', orderId).execute();

/** Runs statements the database would refuse, such as moving a deadline. Only this one session is affected. */
export const bypassingTriggers = (db: Database, run: (tx: Database) => Promise<unknown>) =>
  db.transaction().execute(async (tx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(tx);
    await run(tx);
  });

/** As if the order's deadline had just passed. */
export const makeOverdue = (db: Database, orderId: string) =>
  bypassingTriggers(db, (tx) => sql`UPDATE orders SET expires_at = now() - interval '1 second' WHERE id = ${orderId}`.execute(tx));

/** "on hand / reserved / available" */
export async function stock(db: Database, variantId: string): Promise<string> {
  const v = await db.selectFrom('product_variants').selectAll().where('id', '=', variantId).executeTakeFirstOrThrow();
  return `${v.on_hand_qty}/${v.reserved_qty}/${v.available_qty}`;
}

/** Quantities equal their history and reservations, and each variant's history is an unbroken chain. */
export async function assertStockConsistent(db: Database): Promise<void> {
  const { rows } = await sql`
    SELECT v.sku FROM product_variants v
    WHERE v.on_hand_qty <> (SELECT coalesce(sum(delta), 0) FROM inventory_movements WHERE variant_id = v.id)
      OR v.reserved_qty <> (SELECT coalesce(sum(reserved_delta), 0) FROM inventory_movements WHERE variant_id = v.id)
      OR v.reserved_qty <> (SELECT coalesce(sum(quantity), 0) FROM stock_reservations WHERE variant_id = v.id AND status IN ('held', 'committed'))
    UNION ALL
    SELECT 'gap in history' FROM (
      SELECT qty_before, reserved_before, lag(qty_after, 1, 0) OVER w AS qty, lag(reserved_after, 1, 0) OVER w AS reserved
      FROM inventory_movements WINDOW w AS (PARTITION BY variant_id ORDER BY created_at)
    ) AS m WHERE (qty_before, reserved_before) <> (qty, reserved)`.execute(db);
  assert.deepEqual(rows, []);
}
