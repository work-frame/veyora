import type { RawBuilder } from 'kysely';
import { lockVariants } from '../../db/locks.ts';
import type { Database } from '../../db/pool.ts';
import type {
  CancelReason, NewOrderItemRow, NewOrderRow, OrderActorKind, OrderStatus, PaymentStatus, ReservationStatus, VariantRow,
} from '../../db/schema.ts';
import { AppError } from '../../lib/errors.ts';
import { recordMovement } from '../inventory/inventory.service.ts';
import { queueEventEmail } from './order-emails.ts';

/**
 * Keeps an order and its stock in step. The states are defined in
 * docs/checkout-design.md, section 9, and the database refuses any other change.
 * Everything here must run inside runTransaction().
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
  preparing: {
    status: ['confirmed'], payment: ['paid', 'unpaid'],
    to: { status: 'processing' }, stock: 'unchanged', reason: 'Order being prepared',
  },
  dispatched: {
    status: ['processing'], payment: ['paid', 'unpaid'],
    to: { status: 'shipped' }, stock: 'fulfilled', reason: 'Order dispatched',
  },
  delivered: {
    status: ['shipped'], payment: ['paid', 'unpaid', 'refunded'],
    to: { status: 'delivered' }, stock: 'unchanged', reason: 'Order delivered',
  },
  /** Refused at the door or not deliverable. The goods are added back separately, once someone has checked them. */
  returned: {
    status: ['shipped'], payment: ['unpaid'],
    to: { status: 'returned' }, stock: 'unchanged', reason: 'Parcel returned',
  },
  /** Recorded by an administrator. Being delivered does not mean being paid. */
  paidOnDelivery: {
    status: ['delivered'], payment: ['unpaid'],
    to: { payment_status: 'paid' }, stock: 'unchanged', reason: 'Payment received on delivery',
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

export interface NewOrder {
  details: Omit<NewOrderRow, 'id' | 'status' | 'payment_status' | 'cancel_reason' | 'expires_at' | 'created_at' | 'updated_at'> & {
    /** Better calculated by the database, whose clock also decides when it has passed. */
    expires_at: Date | RawBuilder<Date> | null;
  };
  /** Each variant at most once. */
  items: Omit<NewOrderItemRow, 'id' | 'order_id'>[];
}

/** Creates an order and reserves its stock. Refused as a whole if anything is short. */
export async function placeOrder(tx: Database, { details, items }: NewOrder): Promise<string> {
  // Before the items are added: they refer to the variants, which locks them too.
  const variants = await lockVariants(tx, { ids: items.map((i) => i.variant_id) }, 'change');
  if (variants.length < items.length) throw new AppError('CONFLICT', 'An item is no longer available.');
  const { id } = await tx
    .insertInto('orders')
    .values({ ...details, payment_status: details.pay_on_delivery ? 'unpaid' : 'pending', cancel_reason: null })
    .returning('id')
    .executeTakeFirstOrThrow();
  await tx.insertInto('order_items').values(items.map((i) => ({ ...i, order_id: id }))).execute();
  await reserve(tx, id, variants, 'held', 'Order placed', null);
  await tx
    .insertInto('order_events')
    .values({ order_id: id, kind: 'placed', actor_kind: details.user_id ? 'customer' : 'guest', actor_user_id: details.user_id ?? null })
    .execute();
  return id;
}

/**
 * Moves an order on, together with its stock. Returns false, having changed
 * nothing, if the order is not where the event expects it. That makes repeated
 * and competing events safe: the first one wins. `actorId` is the person who
 * did it, or null for a guest and for the system. `note` replaces the usual
 * reason in the order's history.
 */
export async function applyToOrder(tx: Database, orderId: string, event: OrderEvent, actorId: string | null, note?: string): Promise<boolean> {
  const { status, payment, cancelledAs, to, stock, reason }: Transition = TRANSITIONS[event];
  const order = await tx.selectFrom('orders').selectAll().where('id', '=', orderId).forUpdate().executeTakeFirst();
  if (!order) throw new AppError('NOT_FOUND', 'Order not found.');
  if (!status.includes(order.status) || !payment.includes(order.payment_status)) return false;
  if (cancelledAs && order.cancel_reason !== cancelledAs) return false;

  const byCustomer = event === 'cancelledByCustomer';
  const administratorId = byCustomer ? null : actorId; // The stock history names administrators only.
  const actor_kind: OrderActorKind = byCustomer ? (actorId ? 'customer' : 'guest') : actorId ? 'administrator' : 'system';
  await tx.updateTable('orders').set(to).where('id', '=', orderId).execute();
  const changes = [
    { kind: 'status' as const, from_value: order.status, to_value: to.status },
    { kind: 'payment' as const, from_value: order.payment_status, to_value: to.payment_status },
  ].flatMap((c) => (c.to_value && c.to_value !== c.from_value ? [{ ...c, order_id: orderId, note: note ?? reason, actor_kind, actor_user_id: actorId }] : []));
  const events = await tx.insertInto('order_events').values(changes).returning(['id', 'to_value']).execute();
  const cancelled = events.find((e) => e.to_value === 'cancelled');
  // A refund made on the provider's website will have its own email (Phase 6).
  if (cancelled && to.cancel_reason !== 'provider_refund') await queueEventEmail(tx, orderId, 'order_cancelled', cancelled.id);
  const shipped = events.find((e) => e.to_value === 'shipped');
  if (shipped) await queueEventEmail(tx, orderId, 'order_shipped', shipped.id);
  const returned = events.find((e) => e.to_value === 'returned');
  if (returned) await queueEventEmail(tx, orderId, 'order_returned', returned.id);
  if (stock === 'reserve again') {
    const items = await tx.selectFrom('order_items').select('variant_id').where('order_id', '=', orderId).execute();
    const variants = await lockVariants(tx, { ids: items.map((i) => i.variant_id) }, 'change');
    await reserve(tx, orderId, variants, 'committed', reason, administratorId);
  } else if (stock !== 'unchanged') {
    await settle(tx, orderId, stock, reason, administratorId);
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

/**
 * Adds back units of a returned order that are fit to sell. The database accepts
 * it once for each order, and never more than was sent.
 */
export async function restockReturned(
  tx: Database, orderId: string, good: Map<string, number>, reason: string, actorId: string,
): Promise<{ sku: string; sent: number; returned: number }[]> {
  const sent = await tx
    .selectFrom('stock_reservations as r')
    .innerJoin('order_items as i', 'i.id', 'r.order_item_id')
    .select(['r.id', 'r.variant_id', 'r.quantity', 'i.sku'])
    .where('i.order_id', '=', orderId)
    .where('r.status', '=', 'fulfilled')
    .orderBy('i.sku')
    .execute();
  const sentUnits = new Map(sent.map((r) => [r.variant_id, r.quantity]));
  if (good.size !== sent.length || [...good].some(([variantId, units]) => units > (sentUnits.get(variantId) ?? -1))) {
    const message = 'Say for each item how many units are fit to sell, and not more than were sent.';
    throw new AppError('VALIDATION_ERROR', message, { items: message });
  }
  const variants = await lockVariants(tx, { ids: sent.map((r) => r.variant_id) }, 'change');
  for (const variant of variants) {
    const reservation = sent.find((r) => r.variant_id === variant.id);
    const units = good.get(variant.id) ?? 0;
    if (!reservation || units === 0) continue;
    await recordMovement(tx, variant, { kind: 'order_returned', onHand: units, reserved: 0, reason, actorId, reservationId: reservation.id });
  }
  return sent.map((r) => ({ sku: r.sku, sent: r.quantity, returned: good.get(r.variant_id) ?? 0 }));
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
