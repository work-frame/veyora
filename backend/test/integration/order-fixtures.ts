import assert from 'node:assert/strict';
import { sql } from 'kysely';
import type { Database } from '../../src/db/pool.ts';
import type { OrderStatus, PaymentStatus } from '../../src/db/schema.ts';
import { runTransaction } from '../../src/db/transaction.ts';
import { applyToOrder, placeOrder, type OrderEvent } from '../../src/modules/orders/order-stock.ts';

export const place = (db: Database, items: Record<string, number>, payOnDelivery = false): Promise<string> =>
  runTransaction(db, (tx) =>
    placeOrder(tx, { payOnDelivery, items: Object.entries(items).map(([variantId, quantity]) => ({ variantId, quantity })) }));

export const apply = (db: Database, orderId: string, event: OrderEvent, actorId: string | null = null): Promise<boolean> =>
  runTransaction(db, (tx) => applyToOrder(tx, orderId, event, actorId));

/** Changes that do not touch stock, for which later checkpoints add the code. */
export const setOrder = (db: Database, orderId: string, to: { status?: OrderStatus; payment_status?: PaymentStatus }) =>
  db.updateTable('orders').set(to).where('id', '=', orderId).execute();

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
