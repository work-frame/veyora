import { lockVariants } from '../../db/locks.ts';
import type { Database } from '../../db/pool.ts';
import type { CancelReason, OrderStatus, PaymentStatus, ReservationStatus, VariantRow } from '../../db/schema.ts';
import { AppError } from '../../lib/errors.ts';
import { recordMovement } from '../inventory/inventory.service.ts';

/**
 * Keeps an order and its stock in step. The states are defined in
 * docs/checkout-design.md, section 9, and the database refuses any other change.
 * Everything here must run inside runTransaction(). No endpoint uses it yet.
 */

interface Transition {
  /** The order must be in one of each of these, or nothing happens. */
  status: OrderStatus[];
  payment: PaymentStatus[];
  cancelledAs?: CancelReason;
  to: { status?: OrderStatus; payment_status?: PaymentStatus; cancel_reason?: CancelReason | null };
  /** What becomes of the reservations. Dispatched goods never come back by themselves. */
  stock: 'committed' | 'fulfilled' | 'released' | 'reserve again' | 'unchanged';
  reason: string;
}

const notPaid: PaymentStatus[] = ['unpaid', 'pending', 'failed'];

const TRANSITIONS = {
  paid: {
    status: ['pending'], payment: ['pending', 'failed'],
    to: { status: 'confirmed', payment_status: 'paid' }, stock: 'committed', reason: 'Order paid',
  },
  acceptedForPayOnDelivery: {
    status: ['pending'], payment: ['unpaid'],
    to: { status: 'confirmed' }, stock: 'committed', reason: 'Order accepted',
  },
  dispatched: {
    status: ['processing'], payment: ['paid', 'unpaid'],
    to: { status: 'shipped' }, stock: 'fulfilled', reason: 'Order dispatched',
  },
  expired: {
    status: ['pending'], payment: notPaid,
    to: { status: 'cancelled', cancel_reason: 'expired' }, stock: 'released', reason: 'Order expired',
  },
  cancelledByCustomer: {
    status: ['pending'], payment: notPaid,
    to: { status: 'cancelled', cancel_reason: 'customer' }, stock: 'released', reason: 'Order cancelled by the customer',
  },
  cancelledByAdministrator: {
    status: ['pending', 'confirmed', 'processing'], payment: notPaid,
    to: { status: 'cancelled', cancel_reason: 'administrator' }, stock: 'released', reason: 'Order cancelled',
  },
  /** The stock stays reserved until the refund is confirmed. */
  cancelledAfterPayment: {
    status: ['confirmed', 'processing'], payment: ['paid'],
    to: { status: 'cancelled', payment_status: 'refund_due', cancel_reason: 'administrator' }, stock: 'unchanged', reason: 'Order cancelled',
  },
  refunded: {
    status: ['cancelled'], payment: ['refund_due', 'refund_pending'],
    to: { payment_status: 'refunded' }, stock: 'released', reason: 'Order refunded',
  },
  refundedOnProviderWebsite: {
    status: ['confirmed', 'processing'], payment: ['paid'],
    to: { status: 'cancelled', payment_status: 'refunded', cancel_reason: 'provider_refund' }, stock: 'released', reason: 'Order refunded',
  },
  refundedAfterDispatch: {
    status: ['shipped', 'delivered'], payment: ['paid'],
    to: { payment_status: 'refunded' }, stock: 'unchanged', reason: 'Order refunded',
  },
  /** A payment arrived after the order expired. Fails with OUT_OF_STOCK if its stock has gone. */
  reinstated: {
    status: ['cancelled'], payment: ['pending', 'failed', 'refund_due'], cancelledAs: 'expired',
    to: { status: 'confirmed', payment_status: 'paid', cancel_reason: null }, stock: 'reserve again', reason: 'Order reinstated',
  },
} satisfies Record<string, Transition>;

export type OrderEvent = keyof typeof TRANSITIONS;

interface NewOrder {
  payOnDelivery: boolean;
  /** Each variant at most once. */
  items: { variantId: string; quantity: number }[];
}

/** Creates an order and reserves its stock. Refused as a whole if anything is short. */
export async function placeOrder(tx: Database, { payOnDelivery, items }: NewOrder): Promise<string> {
  // Before the items are added: they refer to the variants, which locks them too.
  const variants = await lockVariants(tx, { ids: items.map((i) => i.variantId) }, 'change');
  if (variants.length < items.length) throw new AppError('CONFLICT', 'An item is no longer available.');
  const { id } = await tx
    .insertInto('orders')
    .values({ payment_status: payOnDelivery ? 'unpaid' : 'pending', pay_on_delivery: payOnDelivery })
    .returning('id')
    .executeTakeFirstOrThrow();
  await tx.insertInto('order_items').values(items.map((i) => ({ order_id: id, variant_id: i.variantId, quantity: i.quantity }))).execute();
  await reserve(tx, id, variants, 'held', 'Order placed', null);
  return id;
}

/**
 * Moves an order on, together with its stock. Returns false, having changed
 * nothing, if the order is not where the event expects it. That makes repeated
 * and competing events safe: the first one wins.
 */
export async function applyToOrder(tx: Database, orderId: string, event: OrderEvent, actorId: string | null): Promise<boolean> {
  const { status, payment, cancelledAs, to, stock, reason }: Transition = TRANSITIONS[event];
  const order = await tx.selectFrom('orders').selectAll().where('id', '=', orderId).forUpdate().executeTakeFirst();
  if (!order) throw new AppError('NOT_FOUND', 'Order not found.');
  if (!status.includes(order.status) || !payment.includes(order.payment_status)) return false;
  if (cancelledAs && order.cancel_reason !== cancelledAs) return false;

  await tx.updateTable('orders').set(to).where('id', '=', orderId).execute();
  if (stock === 'reserve again') {
    const items = await tx.selectFrom('order_items').select('variant_id').where('order_id', '=', orderId).execute();
    const variants = await lockVariants(tx, { ids: items.map((i) => i.variant_id) }, 'change');
    await reserve(tx, orderId, variants, 'committed', reason, actorId);
  } else if (stock !== 'unchanged') {
    await settle(tx, orderId, stock, reason, actorId);
  }
  return true;
}

async function reserve(
  tx: Database, orderId: string, variants: VariantRow[], status: 'held' | 'committed', reason: string, actorId: string | null,
): Promise<void> {
  const items = await tx.selectFrom('order_items').selectAll().where('order_id', '=', orderId).execute();
  const wanted = new Map(items.map((i) => [i.variant_id, i]));
  const short = variants.filter((v) => v.available_qty < (wanted.get(v.id)?.quantity ?? 0));
  if (short.length > 0) {
    throw new AppError('OUT_OF_STOCK', `Not enough stock: ${short.map((v) => `${v.sku} (${v.available_qty} left)`).join(', ')}.`);
  }
  for (const variant of variants) {
    const item = wanted.get(variant.id);
    if (!item) continue;
    const { id } = await tx
      .insertInto('stock_reservations')
      .values({ order_item_id: item.id, variant_id: variant.id, quantity: item.quantity, status })
      .returning('id')
      .executeTakeFirstOrThrow();
    await recordMovement(tx, variant, { kind: 'order_reserved', onHand: 0, reserved: item.quantity, reason, actorId, reservationId: id });
  }
}

/** Gives every current reservation of the order its next status, and moves its stock. */
async function settle(
  tx: Database, orderId: string, status: Exclude<ReservationStatus, 'held'>, reason: string, actorId: string | null,
): Promise<void> {
  const changed = await tx
    .updateTable('stock_reservations as r')
    .from('order_items as i')
    .set({ status })
    .whereRef('i.id', '=', 'r.order_item_id')
    .where('i.order_id', '=', orderId)
    .where('r.status', 'in', ['held', 'committed'])
    .returning(['r.id', 'r.variant_id', 'r.quantity'])
    .execute();
  if (status === 'committed' || changed.length === 0) return; // Still reserved, or released before.

  const variants = await lockVariants(tx, { ids: changed.map((r) => r.variant_id) }, 'change');
  const byVariant = new Map(changed.map((r) => [r.variant_id, r]));
  for (const variant of variants) {
    const reservation = byVariant.get(variant.id);
    if (!reservation) continue;
    const { id: reservationId, quantity } = reservation;
    const kind = status === 'fulfilled' ? 'sale' : 'order_released';
    await recordMovement(tx, variant, { kind, onHand: kind === 'sale' ? -quantity : 0, reserved: -quantity, reason, actorId, reservationId });
  }
}
