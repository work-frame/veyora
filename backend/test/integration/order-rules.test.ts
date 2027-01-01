import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { sql } from 'kysely';
import type { Database } from '../../src/db/pool.ts';
import type { OrderStatus, PaymentStatus } from '../../src/db/schema.ts';
import type { OrderEvent } from '../../src/modules/orders/order-stock.ts';
import { createCategory, createProduct, setUpAdmin } from './catalog-fixtures.ts';
import { createHarness } from './harness.ts';
import { apply, assertStockConsistent, place, setOrder, stock } from './order-fixtures.ts';

/** What the database refuses by itself, even if the application code were wrong. */

const h = await createHarness('order_rules');
after(() => h.close());
const { db } = h;
const admin = await setUpAdmin(h);
const adminId = (await admin.get('/me')).body.data.id as string;
const category = await createCategory(admin);
const variant = async (stockQty: number): Promise<string> => (await createProduct(admin, category.id, { stockQty })).variants[0].id;

const UNDO = new Error('undo');
/** Tries a change as if it were being saved, then undoes it. Returns why it was refused, or null. */
async function attempt(change: (tx: Database) => Promise<unknown>): Promise<string | null> {
  try {
    await db.transaction().execute(async (tx) => {
      await change(tx);
      await sql`SET CONSTRAINTS ALL IMMEDIATE`.execute(tx);
      throw UNDO;
    });
  } catch (err) {
    return err === UNDO ? null : (err as Error).message;
  }
  throw new Error('unreachable');
}

const RESERVATIONS = ['held', 'committed', 'fulfilled', 'released'] as const;
type Reservation = (typeof RESERVATIONS)[number];

/** Moves the reservation and its stock correctly, whether or not the move is permitted. */
async function moveReservation(tx: Database, orderId: string, from: Reservation, to: Reservation): Promise<void> {
  if (from === to) return;
  let kind = to === 'released' ? 'order_released' : to === 'fulfilled' ? 'sale' : null;
  if (from === 'released') {
    kind = 'order_reserved';
    await sql`INSERT INTO stock_reservations (order_item_id, variant_id, quantity, status)
      SELECT id, variant_id, quantity, ${to} FROM order_items WHERE order_id = ${orderId}`.execute(tx);
  } else {
    await sql`UPDATE stock_reservations r SET status = ${to} FROM order_items i
      WHERE i.id = r.order_item_id AND i.order_id = ${orderId} AND r.status = ${from}`.execute(tx);
  }
  if (!kind) return;
  const reserved = kind === 'order_reserved' ? 1 : -1;
  const onHand = kind === 'sale' ? -1 : 0;
  await sql`
    WITH r AS (
      SELECT r.id, r.variant_id FROM stock_reservations r JOIN order_items i ON i.id = r.order_item_id
      WHERE i.order_id = ${orderId} AND r.status = ${to} ORDER BY r.created_at DESC LIMIT 1
    ), v AS (
      UPDATE product_variants v SET on_hand_qty = on_hand_qty + ${onHand}::int, reserved_qty = reserved_qty + ${reserved}::int
      FROM r WHERE v.id = r.variant_id RETURNING v.id, v.on_hand_qty, v.reserved_qty
    )
    INSERT INTO inventory_movements (variant_id, kind, delta, qty_before, qty_after, reserved_delta, reserved_before, reserved_after, reservation_id, reason, actor_user_id)
    SELECT v.id, ${kind}, ${onHand}::int, v.on_hand_qty - ${onHand}::int, v.on_hand_qty, ${reserved}::int, v.reserved_qty - ${reserved}::int,
      v.reserved_qty, r.id, 'Attempt', ${adminId} FROM v, r`.execute(tx);
}

test('from every state, exactly the permitted changes are accepted', async () => {
  const id = await variant(100);
  type Step = OrderEvent | { status?: OrderStatus; payment_status?: PaymentStatus };
  const order = (payOnDelivery: boolean, ...steps: Step[]) => async () => {
    const orderId = await place(db, { [id]: 1 }, payOnDelivery);
    for (const step of steps) {
      if (typeof step === 'string') assert.equal(await apply(db, orderId, step, adminId), true, step);
      else await setOrder(db, orderId, step);
    }
    return orderId;
  };
  const processing = { status: 'processing' } as const;
  const due = { payment_status: 'refund_due' } as const;
  const pending = { payment_status: 'refund_pending' } as const;
  const cancelUnpaid = ['customer', 'administrator', 'expired'].flatMap((by) => ['pending', 'failed'].map((p) => `cancelled ${p} released by ${by}`));
  const afterPaid = ['cancelled refund_due committed by administrator', 'cancelled refunded released by provider_refund'];

  // Each line: a state, its reservation, and everything it may become in one transaction.
  const map: [string, () => Promise<string>, Reservation, string[]][] = [
    ['waiting for payment', order(false), 'held', ['pending failed held', 'confirmed paid committed', ...cancelUnpaid]],
    ['payment failed', order(false, { payment_status: 'failed' }), 'held', ['pending pending held', 'confirmed paid committed', ...cancelUnpaid]],
    ['paid', order(false, 'paid'), 'committed', ['processing paid committed', ...afterPaid]],
    ['paid, preparing', order(false, 'paid', processing), 'committed', ['shipped paid fulfilled', ...afterPaid]],
    ['dispatched', order(false, 'paid', processing, 'dispatched'), 'fulfilled',
      ['shipped refunded fulfilled', 'delivered paid fulfilled', 'delivered refunded fulfilled']],
    ['delivered', order(false, 'paid', processing, 'dispatched', { status: 'delivered' }), 'fulfilled', ['delivered refunded fulfilled']],
    ['dispatched, refunded', order(false, 'paid', processing, 'dispatched', 'refundedAfterDispatch'), 'fulfilled', ['delivered refunded fulfilled']],
    ['cancelled, refund due', order(false, 'paid', 'cancelledAfterPayment'), 'committed',
      ['cancelled refund_pending committed by administrator', 'cancelled refunded released by administrator']],
    ['cancelled, refund pending', order(false, 'paid', 'cancelledAfterPayment', pending), 'committed',
      ['cancelled refund_due committed by administrator', 'cancelled refunded released by administrator']],
    ['cancelled, refunded', order(false, 'paid', 'cancelledAfterPayment', 'refunded'), 'released', []],
    ['expired', order(false, 'expired'), 'released',
      ['confirmed paid committed', 'cancelled failed released by expired', 'cancelled refund_due released by expired']],
    ['expired, paid late', order(false, 'expired', due), 'released',
      ['confirmed paid committed', 'cancelled refund_pending released by expired', 'cancelled refunded released by expired']],
    ['expired, refund pending', order(false, 'expired', due, pending), 'released',
      ['cancelled refund_due released by expired', 'cancelled refunded released by expired']],
    ['cancelled by the customer', order(false, 'cancelledByCustomer'), 'released',
      ['cancelled failed released by customer', 'cancelled refund_due released by customer']],
    ['pay on delivery', order(true), 'held', ['confirmed unpaid committed', 'confirmed paid committed',
      ...['customer', 'administrator', 'expired'].map((by) => `cancelled unpaid released by ${by}`)]],
    ['pay on delivery, accepted', order(true, 'acceptedForPayOnDelivery'), 'committed',
      ['confirmed paid committed', 'processing unpaid committed', 'processing paid committed', 'cancelled unpaid released by administrator']],
    ['pay on delivery, preparing', order(true, 'acceptedForPayOnDelivery', processing), 'committed',
      ['processing paid committed', 'shipped unpaid fulfilled', 'shipped paid fulfilled', 'cancelled unpaid released by administrator']],
    ['pay on delivery, dispatched', order(true, 'acceptedForPayOnDelivery', processing, 'dispatched'), 'fulfilled',
      ['shipped paid fulfilled', 'delivered unpaid fulfilled', 'delivered paid fulfilled', 'returned unpaid fulfilled']],
    ['pay on delivery, returned', order(true, 'acceptedForPayOnDelivery', processing, 'dispatched', 'returned'), 'fulfilled', []],
  ];

  const statuses = ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'returned'];
  const payments = ['unpaid', 'pending', 'failed', 'paid', 'refund_due', 'refund_pending', 'refunded'];
  const reasons = ['customer', 'administrator', 'expired', 'provider_refund'];
  let tried = 0;
  for (const [name, create, reservation, permitted] of map) {
    const orderId = await create();
    const now = await db.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirstOrThrow();
    const accepted: string[] = [];
    for (const status of statuses) for (const payment of payments) for (const next of RESERVATIONS) {
      for (const by of status === 'cancelled' ? reasons : [null]) {
        if (status === now.status && payment === now.payment_status && next === reservation && by === now.cancel_reason) continue;
        tried += 1;
        const refused = await attempt(async (tx) => {
          await sql`UPDATE orders SET status = ${status}, payment_status = ${payment}, cancel_reason = ${by} WHERE id = ${orderId}`.execute(tx);
          await moveReservation(tx, orderId, reservation, next);
        });
        if (!refused) accepted.push(`${status} ${payment} ${next}${by ? ` by ${by}` : ''}`);
        else assert.match(refused, /^(An? (order|payment|reservation|cancellation reason) cannot |Order is |new row for relation "orders" violates)/);
      }
    }
    assert.deepEqual(accepted.sort(), permitted.sort(), name);
  }
  assert.equal(tried, 19 * (6 * 7 * 4 + 7 * 4 * 4) - 19);
});

test('forged, partial and contradictory changes are refused', async () => {
  const [id, other] = [await variant(10), await variant(10)];
  const held = await place(db, { [id]: 2, [other]: 1 });
  const released = await place(db, { [id]: 1 });
  await apply(db, released, 'expired');
  const reservation = (order: string) => sql`(SELECT r.id FROM stock_reservations r JOIN order_items i ON i.id = r.order_item_id
    WHERE i.order_id = ${order} AND r.variant_id = ${id})`;
  const movement = (kind: string, onHand: number, reserved: number, { from = sql`NULL::uuid`, actor = adminId as string | null, save = true } = {}) =>
    async (tx: Database) => {
      await sql`INSERT INTO inventory_movements (variant_id, kind, delta, qty_before, qty_after, reserved_delta, reserved_before, reserved_after, reservation_id, reason, actor_user_id)
        SELECT id, ${kind}, ${onHand}::int, on_hand_qty, on_hand_qty + ${onHand}::int, ${reserved}::int, reserved_qty, reserved_qty + ${reserved}::int, ${from}, 'Forged', ${actor}::uuid
        FROM product_variants WHERE id = ${id}`.execute(tx);
      if (save) await sql`UPDATE product_variants SET on_hand_qty = on_hand_qty + ${onHand}::int, reserved_qty = reserved_qty + ${reserved}::int WHERE id = ${id}`.execute(tx);
    };
  const run = (query: ReturnType<typeof sql>) => (tx: Database) => query.execute(tx);
  assert.equal(await attempt(movement('addition', 1, 0)), null, 'the same statement is accepted when it is right');

  const cases: [string, (tx: Database) => Promise<unknown>, RegExp][] = [
    // History and quantities
    ['a movement without its quantity', movement('addition', 5, 0, { save: false }), /does not match its history/],
    ['a quantity without its movement', run(sql`UPDATE product_variants SET on_hand_qty = on_hand_qty + 1 WHERE id = ${id}`), /does not match its history/],
    ['a reserved quantity without its movement', run(sql`UPDATE product_variants SET reserved_qty = 0 WHERE id = ${id}`), /does not match its history/],
    ['a new variant that starts with stock', run(sql`INSERT INTO product_variants (product_id, sku, price_kobo, on_hand_qty, options)
      SELECT product_id, 'FORGED', 1, 5, '{"a":"b"}' FROM product_variants WHERE id = ${id}`), /does not match its history/],
    ['writing to available', run(sql`UPDATE product_variants SET available_qty = 99`), /can only be updated to DEFAULT/],
    ['fewer on hand than reserved', run(sql`UPDATE product_variants SET on_hand_qty = 1 WHERE id = ${id}`), /reserved_within_on_hand/],
    ['more reserved than on hand', run(sql`UPDATE product_variants SET reserved_qty = 11 WHERE id = ${id}`), /reserved_within_on_hand/],
    ['an adjustment of reserved stock', movement('correction', -1, -1), /kind_rules/],
    ['an adjustment by nobody', movement('addition', 1, 0, { actor: null }), /kind_rules/],
    ['a sale by nobody', movement('sale', -2, -2, { from: reservation(held), actor: null }), /kind_rules/],
    ['a release without a reservation', movement('order_released', 0, -1), /kind_rules/],
    ['an unknown kind', movement('gift', 1, 0), /kind_rules/],
    // Reservations
    ['releasing in the history only', movement('order_released', 0, -2, { from: reservation(held) }), /does not match the stock history/],
    ['releasing twice', movement('order_released', 0, -1, { from: reservation(released) }), /closed_once/],
    ['releasing the wrong quantity', async (tx) => {
      await sql`UPDATE orders SET status = 'cancelled', cancel_reason = 'customer' WHERE id = ${held}`.execute(tx);
      await sql`UPDATE stock_reservations SET status = 'released' WHERE order_item_id IN (SELECT id FROM order_items WHERE order_id = ${held})`.execute(tx);
      await movement('order_released', 0, -1, { from: reservation(held) })(tx);
    }, /does not match the stock history/],
    ['releasing without history', async (tx) => {
      await sql`UPDATE orders SET status = 'cancelled', cancel_reason = 'customer' WHERE id = ${held}`.execute(tx);
      await sql`UPDATE stock_reservations SET status = 'released' WHERE order_item_id IN (SELECT id FROM order_items WHERE order_id = ${held})`.execute(tx);
    }, /does not match the stock history/],
    ['another variant\'s reservation', movement('order_reserved', 0, 1, { from: sql`(SELECT id FROM stock_reservations WHERE variant_id = ${other})` }), /opened_once|reservation_fkey/],
    ['a second reservation for one item', run(sql`INSERT INTO stock_reservations (order_item_id, variant_id, quantity, status)
      SELECT order_item_id, variant_id, quantity, 'held' FROM stock_reservations WHERE status = 'held'`), /one_current/],
    ['a different quantity from the item', run(sql`UPDATE stock_reservations SET quantity = 9`), /Only the status/],
    ['deleting a reservation', run(sql`DELETE FROM stock_reservations`), /append-only/],
    ['emptying the reservations', run(sql`TRUNCATE stock_reservations CASCADE`), /append-only/],
    // Orders
    ['a new order that is already paid', run(sql`INSERT INTO orders (payment_status) VALUES ('paid')`), /must be pending/],
    ['a new order that is already confirmed', run(sql`INSERT INTO orders (status, payment_status) VALUES ('confirmed', 'pending')`), /must be pending/],
    ['an order without items', run(sql`INSERT INTO orders SELECT (jsonb_populate_record(o, jsonb_build_object('id', gen_random_uuid(), 'order_number', 'VYR-2612-ZZZZZZ', 'request_key', 'copy'))).*
      FROM orders o WHERE id = ${held}`), /at least one item/],
    ['an item without a reservation', async (tx) => {
      await sql`INSERT INTO order_items (order_id, variant_id, quantity, product_name, sku, options, unit_price_kobo) VALUES (${released}, ${other}, 1, 'Item', 'SKU', '{}', 1000)`.execute(tx);
    }, /reservations are/],
    ['only some items released', async (tx) => {
      await sql`UPDATE orders SET status = 'confirmed', payment_status = 'paid' WHERE id = ${held}`.execute(tx);
      await sql`UPDATE stock_reservations SET status = 'committed' WHERE status = 'held' AND variant_id = ${id}`.execute(tx);
    }, /its reservations are committed, held/],
    ['changing how an order is paid', run(sql`UPDATE orders SET pay_on_delivery = true, payment_status = 'unpaid' WHERE id = ${held}`), /How an order is paid/],
    ['editing an item', run(sql`UPDATE order_items SET quantity = 9`), /append-only/],
    ['deleting an order', run(sql`DELETE FROM orders`), /foreign key/],
    ['emptying the orders', run(sql`TRUNCATE orders CASCADE`), /append-only/],
    ['deleting an ordered variant', run(sql`DELETE FROM product_variants WHERE id = ${id}`), /foreign key/],
  ];
  for (const [name, change, expected] of cases) {
    const refused = await attempt(change);
    assert.ok(refused, `accepted: ${name}`);
    assert.match(refused, expected, name);
  }
  assert.equal(await stock(db, id), '10/2/8');
  await assertStockConsistent(db);
});

test('checking an order does not read the whole stock history', async () => {
  const { rows } = await sql<{ indexdef: string }>`SELECT indexdef FROM pg_indexes WHERE tablename = 'inventory_movements'`.execute(db);
  assert.ok(rows.some((r) => /\(reservation_id\) WHERE \(reservation_id IS NOT NULL\)/.test(r.indexdef)));
  // Never a full scan if there is any other way, so this does not depend on the size of the table.
  await db.transaction().execute(async (tx) => {
    await sql`SET LOCAL enable_seqscan = off`.execute(tx);
    const plan = await sql`EXPLAIN SELECT 1 FROM stock_reservations r LEFT JOIN inventory_movements m ON m.reservation_id = r.id
      WHERE r.id = '00000000-0000-4000-8000-000000000000'`.execute(tx);
    assert.match(JSON.stringify(plan.rows), /inventory_movements_reservation_idx/);
  });
});
