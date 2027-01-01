import type { z } from 'zod';
import { sql } from 'kysely';
import type { Database } from '../../db/pool.ts';
import type { OrderEventKind, OrderRow } from '../../db/schema.ts';
import { runTransaction } from '../../db/transaction.ts';
import { AppError } from '../../lib/errors.ts';
import type {
  arrangementBody, changeStatusBody, correctAddressBody, correctEmailBody, dispatchDetailsBody, endAccessBody, noteBody, recordPaymentBody, resendEmailBody, restockBody,
} from './admin-orders.schemas.ts';
import type { Arrangement } from './arrangements.ts';
import { endAllAccess } from './order-access.ts';
import { queueEventEmail, queueOrderLink } from './order-emails.ts';
import { applyToOrder, restockReturned, type OrderEvent } from './order-stock.ts';
import { orderNotFound } from './orders.reader.ts';
import { isTestOrder } from './test-orders.ts';

/**
 * What administrators do with orders. Every action locks the order first, like
 * customers' actions, expiry and emails do, so they take turns. Every action is
 * written to the order's history in the same transaction.
 */

type NextStatus = z.output<typeof changeStatusBody>['status'];

/** docs/checkout-design.md, section 9. The database refuses anything else. */
export function nextStatuses(order: Pick<OrderRow, 'status' | 'payment_status' | 'pay_on_delivery'>): NextStatus[] {
  switch (order.status) {
    case 'pending':
      return order.pay_on_delivery ? ['confirmed', 'cancelled'] : ['cancelled'];
    case 'confirmed':
      return ['processing', 'cancelled'];
    case 'processing':
      return ['shipped', 'cancelled'];
    case 'shipped':
      // After a payment, goods that come back need a refund first (P6-R1).
      return order.pay_on_delivery && order.payment_status === 'unpaid' ? ['delivered', 'returned'] : ['delivered'];
    default:
      return [];
  }
}

/** Never a test order: nothing was sold, so nothing can be received. */
export const canRecordPayment = (order: Pick<OrderRow, 'status' | 'payment_status' | 'pay_on_delivery' | 'payment_method'>): boolean =>
  order.status === 'delivered' && order.payment_status === 'unpaid' && order.pay_on_delivery && !isTestOrder(order);

const naira = (kobo: number) => `₦${(kobo / 100).toLocaleString('en-NG', { minimumFractionDigits: kobo % 100 === 0 ? 0 : 2 })}`;

function refusal(order: OrderRow, to: NextStatus): string {
  if (to === 'confirmed' && order.status === 'pending') return 'This order is confirmed only when its payment has been verified.';
  if (to === 'cancelled' && (order.status === 'shipped' || order.status === 'delivered')) return 'A dispatched order cannot be cancelled.';
  if (to === 'returned') return 'Only a parcel that is on its way and not paid can be marked as returned.';
  return `An order that is ${order.status} cannot become ${to}.`;
}

const conflict = (message: string, field?: string) => new AppError('CONFLICT', message, field ? { [field]: message } : undefined);

async function lockOrder(tx: Database, id: string): Promise<OrderRow> {
  const order = await tx.selectFrom('orders').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
  if (!order) throw orderNotFound();
  return order;
}

function assertSeen(order: OrderRow, version: number): void {
  if (order.version !== version) throw conflict('This order was changed while you were looking at it. Check it and try again.', 'version');
}

async function record(
  tx: Database, orderId: string, actorId: string, kind: OrderEventKind, note: string, details: object | null = null,
): Promise<string> {
  const { id } = await tx
    .insertInto('order_events')
    .values({ order_id: orderId, kind, note, details: details && JSON.stringify(details), actor_kind: 'administrator', actor_user_id: actorId })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

export function createAdminOrderService(db: Database) {
  const change = <T>(id: string, run: (tx: Database, order: OrderRow) => Promise<T>): Promise<T> =>
    runTransaction(db, async (tx) => run(tx, await lockOrder(tx, id)));

  return {
    /** Repeating a change that has been made changes nothing. */
    changeStatus: (id: string, actorId: string, input: z.output<typeof changeStatusBody>) =>
      change(id, async (tx, order) => {
        if (order.status === input.status) return;
        assertSeen(order, input.version);
        if (!nextStatuses(order).includes(input.status)) throw conflict(refusal(order, input.status), 'status');
        if (input.status === 'shipped' && !(order.carrier_name && order.tracking_number)) {
          const message = 'Enter the carrier and tracking number first.';
          throw new AppError('CONFLICT', message, {
            ...(order.carrier_name ? {} : { carrierName: message }),
            ...(order.tracking_number ? {} : { trackingNumber: message }),
          });
        }
        const event: OrderEvent = {
          confirmed: 'acceptedForPayOnDelivery',
          processing: 'preparing',
          shipped: 'dispatched',
          delivered: 'delivered',
          returned: 'returned',
          // Paid: the refund becomes due, and the stock stays reserved until it is confirmed (Phase 6).
          cancelled: order.payment_status === 'paid' ? 'cancelledAfterPayment' : 'cancelledByAdministrator',
        }[input.status] as OrderEvent;
        if (!(await applyToOrder(tx, id, event, actorId, input.reason))) throw conflict(refusal(order, input.status), 'status');
      }),

    /** The stock is untouched: it left when the order was dispatched. Repeating it changes nothing. */
    recordPayment: (id: string, actorId: string, input: z.output<typeof recordPaymentBody>) =>
      change(id, async (tx, order) => {
        if (isTestOrder(order)) throw conflict('This is a test order. It can never be marked as paid.');
        if (!order.pay_on_delivery) throw conflict('Only a payment on delivery is recorded by hand.');
        if (input.amountKobo !== order.total_kobo) {
          const message = `The amount due is ${naira(order.total_kobo)}. Record the payment only when all of it has been received. Until then, add a note.`;
          throw new AppError('CONFLICT', message, { amountKobo: message });
        }
        if (order.payment_status === 'paid') return;
        assertSeen(order, input.version);
        if (!canRecordPayment(order)) throw conflict('A payment on delivery is recorded after the order is marked as delivered.');
        await applyToOrder(tx, id, 'paidOnDelivery', actorId, `${naira(order.total_kobo)} received on delivery. ${input.note}`);
      }),

    /**
     * Once for each order: the locked order, its version, its history and the
     * database each refuse a second time.
     */
    restock: (id: string, actorId: string, input: z.output<typeof restockBody>) =>
      change(id, async (tx, order) => {
        if (order.status !== 'returned') throw conflict('Only the units of a returned order can be added to the stock again.');
        const before = await tx.selectFrom('order_events').select('id').where('order_id', '=', id).where('kind', '=', 'restocked').executeTakeFirst();
        if (before) throw conflict('The units of this order have already been added to the stock. Correct a mistake in Inventory.');
        assertSeen(order, input.version);
        const items = await restockReturned(tx, id, new Map(input.items.map((i) => [i.variantId, i.quantity])), `Returned with order ${order.order_number}`, actorId);
        await record(tx, id, actorId, 'restocked', input.note, { units: items.reduce((total, i) => total + i.returned, 0), items });
        await tx.updateTable('orders').set({ updated_at: sql<Date>`now()` }).where('id', '=', id).execute(); // Raises the version.
      }),

    saveDispatchDetails: (id: string, actorId: string, input: z.output<typeof dispatchDetailsBody>) =>
      change(id, async (tx, order) => {
        const from = { carrierName: order.carrier_name, trackingNumber: order.tracking_number };
        const to = { carrierName: input.carrierName, trackingNumber: input.trackingNumber };
        if (from.carrierName === to.carrierName && from.trackingNumber === to.trackingNumber) return;
        assertSeen(order, input.version);
        if (order.status === 'cancelled') throw conflict('This order is cancelled.');
        if (['shipped', 'delivered', 'returned'].includes(order.status) && !(to.carrierName && to.trackingNumber)) {
          throw conflict('A dispatched order keeps its carrier and tracking number. They can only be corrected.');
        }
        await tx.updateTable('orders').set({ carrier_name: to.carrierName, tracking_number: to.trackingNumber }).where('id', '=', id).execute();
        await record(tx, id, actorId, 'dispatch_details', '', { from, to });
      }),

    /** D28. The area, state and fee are untouched. */
    correctAddress: (id: string, actorId: string, input: z.output<typeof correctAddressBody>) =>
      change(id, async (tx, order) => {
        const from = { street: order.shipping_street, landmark: order.shipping_landmark, city: order.shipping_city, phone: order.customer_phone };
        const to = {
          street: input.street ?? from.street, landmark: input.landmark ?? from.landmark, city: input.city ?? from.city, phone: input.phone ?? from.phone,
        };
        assertSeen(order, input.version);
        if (!['pending', 'confirmed', 'processing'].includes(order.status)) {
          throw conflict('An address can be corrected only before dispatch. For a parcel on its way, record a revised arrangement.');
        }
        if (JSON.stringify(from) === JSON.stringify(to)) throw conflict('This is already the address of the order.');
        await tx
          .updateTable('orders')
          .set({ shipping_street: to.street, shipping_landmark: to.landmark, shipping_city: to.city, customer_phone: to.phone })
          .where('id', '=', id)
          .execute();
        await record(tx, id, actorId, 'address_corrected', input.reason, { from, to });
      }),

    /** Everything that could open the order stops working, and a new link goes to the corrected address. */
    correctEmail: (id: string, actorId: string, input: z.output<typeof correctEmailBody>) =>
      change(id, async (tx, order) => {
        assertSeen(order, input.version);
        if (order.user_id) throw conflict('This order belongs to an account and uses its email address.');
        if (order.customer_email === input.email) throw conflict('This is already the email address of the order.');
        await tx.updateTable('orders').set({ customer_email: input.email }).where('id', '=', id).execute();
        await record(tx, id, actorId, 'email_corrected', input.reason, { from: { email: order.customer_email }, to: { email: input.email } });
        await endAllAccess(tx, id);
        await queueOrderLink(tx, id);
      }),

    /**
     * D22. Recorded beside the original terms, which stay as they are. Without the
     * customer's agreement it is only a record: nothing is applied or sent, and how
     * long to wait for an answer (D26) is for people to decide.
     */
    recordArrangement: (id: string, actorId: string, input: z.output<typeof arrangementBody>) =>
      change(id, async (tx, order) => {
        assertSeen(order, input.version);
        if (!['confirmed', 'processing', 'shipped'].includes(order.status)) {
          throw conflict(`An order that is ${order.status} cannot have a revised delivery arrangement.`);
        }
        const shipped = order.status === 'shipped';
        if (!shipped && (input.type === 'redirection' || input.type === 'new_attempt')) {
          throw conflict('This order has not been dispatched yet. Correct its address, or record a delivery outside its area.', 'type');
        }
        if (shipped && input.type === 'outside_area') throw conflict('This order is on its way. Record a redirection instead.', 'type');
        const contactedAt = new Date(input.customer.contactedAt);
        if (contactedAt.getTime() > Date.now() + 60_000 || contactedAt < order.created_at) {
          throw new AppError('VALIDATION_ERROR', 'Please fix the highlighted fields.', { 'customer.contactedAt': 'This must be after the order was placed, and not in the future.' });
        }
        const { answer, contactedBy, summary } = input.customer;
        const arrangement: Arrangement = {
          type: input.type,
          decision: answer === 'agreed' || answer === 'informed' ? 'applied' : 'not_applied',
          answer,
          communication: { contactedAt: contactedAt.toISOString(), contactedBy, summary },
          newAddress: input.newAddress ?? null,
          originalEstimate: { minDays: order.delivery_min_days, maxDays: order.delivery_max_days },
          revisedEstimate: input.revisedEstimate,
          courierConfirmation: input.courierConfirmation ?? null,
          deliveryFeeKobo: order.delivery_fee_kobo,
          extraCostPaidBy: 'shop',
        };
        const eventId = await record(tx, id, actorId, 'arrangement', input.reason, arrangement);
        if (arrangement.decision === 'applied') await queueEventEmail(tx, id, 'delivery_changed', eventId);
        // Raises the version, so that a double click or a colleague's older page cannot add a second one.
        await tx.updateTable('orders').set({ updated_at: sql<Date>`now()` }).where('id', '=', id).execute();
      }),

    addNote: (id: string, actorId: string, input: z.output<typeof noteBody>) =>
      change(id, async (tx) => void (await record(tx, id, actorId, 'note', input.note))),

    /** For example after a link was forwarded. The guest can ask for a new one. */
    endGuestAccess: (id: string, actorId: string, input: z.output<typeof endAccessBody>) =>
      change(id, async (tx, order) => {
        if (order.user_id) throw conflict('This order belongs to an account and has no guest links.');
        if ((await endAllAccess(tx, id)) > 0) await record(tx, id, actorId, 'access_ended', input.reason);
      }),

    /** Only an email that was given up. The same row is used, so it can never become two emails. */
    resendEmail: (id: string, actorId: string, input: z.output<typeof resendEmailBody>) =>
      change(id, async (tx) => {
        // Not locked: the order's lock already makes administrators take turns, and the sender skips a locked email.
        const email = await tx.selectFrom('order_emails').selectAll().where('id', '=', input.emailId).where('order_id', '=', id).executeTakeFirst();
        if (!email) throw new AppError('NOT_FOUND', 'Email not found.');
        if (email.status !== 'failed') throw conflict(email.status === 'due' ? 'This email is already waiting to be sent.' : 'Only an email that failed can be sent again.');
        if (email.kind === 'cancel_link') throw conflict('A cancellation link must be asked for by the guest again.');
        if (email.kind === 'order_link') {
          const waiting = await tx.selectFrom('order_emails').select('id').where('order_id', '=', id).where('kind', '=', 'order_link').where('status', '=', 'due').executeTakeFirst();
          if (waiting) throw conflict('A newer link is already waiting to be sent.');
        }
        await tx
          .updateTable('order_emails')
          .set({ status: 'due', finished_at: null, attempts_before: email.attempts, next_attempt_at: sql<Date>`clock_timestamp()` })
          .where('id', '=', email.id)
          .where('status', '=', 'failed')
          .execute();
        await record(tx, id, actorId, 'email_resent', '', { emailId: email.id, kind: email.kind, lastError: email.last_error });
      }),
  };
}
