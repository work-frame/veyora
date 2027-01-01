import type { Database } from '../../db/pool.ts';
import type { OrderItemRow, OrderRow } from '../../db/schema.ts';
import type { MailMessage } from '../../mail/mailer.ts';
import type { Arrangement } from './arrangements.ts';
import { isTestOrder } from './test-orders.ts';

/**
 * What order emails say, and saving that one is due. No email contains the
 * customer's name, address, phone, note or delivery area: a guest's email address
 * is not verified, so those could be used to write to strangers.
 */

/** Call this in the transaction of the event itself, so that both are saved or neither. */
export async function queueEventEmail(
  tx: Database, orderId: string, kind: 'order_received' | 'order_cancelled' | 'cancel_link' | 'order_shipped' | 'delivery_changed' | 'order_returned' | 'shop_new_order', eventId: string,
): Promise<void> {
  await tx.insertInto('order_emails').values({ order_id: orderId, kind, event_id: eventId }).execute();
}

/** To the customer, and to the shop if it wants to be told. */
export async function queueOrderReceived(tx: Database, orderId: string, tellShop = false): Promise<void> {
  const event = await tx.selectFrom('order_events').select('id').where('order_id', '=', orderId).where('kind', '=', 'placed').executeTakeFirstOrThrow();
  await queueEventEmail(tx, orderId, 'order_received', event.id);
  if (tellShop) await queueEventEmail(tx, orderId, 'shop_new_order', event.id);
}

/** Asking again before the last one is sent changes nothing. */
export async function queueOrderLink(db: Database, orderId: string): Promise<void> {
  await db.insertInto('order_emails').values({ order_id: orderId, kind: 'order_link', event_id: null }).onConflict((oc) => oc.doNothing()).execute();
}

/** Every email about a test order says so, in its subject and first line. */
export const markIfTest = (order: OrderRow, message: MailMessage): MailMessage =>
  isTestOrder(order)
    ? {
        ...message,
        subject: `[TEST ORDER] ${message.subject}`,
        text: `THIS IS A TEST ORDER. Nothing was paid, nothing will be delivered, and the delivery fee is a demonstration value.\n\n${message.text}`,
      }
    : message;

export const naira = (kobo: number) =>
  `₦${(kobo / 100).toLocaleString('en-NG', { minimumFractionDigits: kobo % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
const dateTime = (date: Date) =>
  `${new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', dateStyle: 'long', timeStyle: 'short' }).format(date)} (Nigerian time)`;

const dueOnDelivery = (order: OrderRow) => order.pay_on_delivery && order.payment_status === 'unpaid' && !isTestOrder(order);

function summary(order: OrderRow, items: OrderItemRow[]): string {
  const lines = items.map((i) => {
    const options = Object.values(i.options).join(', ');
    return `${i.quantity} x ${i.product_name}${options ? ` (${options})` : ''}: ${naira(i.line_total_kobo)}`;
  });
  return `${lines.join('\n')}

Subtotal: ${naira(order.subtotal_kobo)}
Delivery (${order.delivery_method_name}): ${naira(order.delivery_fee_kobo)}
Total: ${naira(order.total_kobo)}`;
}

/** For a guest, a fresh secret link. A customer signs in instead. */
export function viewing(order: OrderRow, origin: string, token: string | null): string {
  return token
    ? `See your order:\n${origin}/order.html#token=${token}\n\nThe link works for 30 days. Anyone who has it can see this order, so do not share it.`
    : `See your order after signing in:\n${origin}/order.html?id=${order.id}`;
}

const workingDays = ({ minDays, maxDays }: { minDays: number; maxDays: number }) => `${minDays === maxDays ? minDays : `${minDays} to ${maxDays}`} working days`;

export function orderShippedEmail(order: OrderRow, items: OrderItemRow[], origin: string, token: string | null): MailMessage {
  return {
    to: order.customer_email,
    subject: `Your order ${order.order_number} is on its way`,
    text: `Your order ${order.order_number} has been handed to the courier.

Carrier: ${order.carrier_name}
Tracking number: ${order.tracking_number}
${dueOnDelivery(order) ? `\nPlease have ${naira(order.total_kobo)} ready: you pay when your parcel arrives.\n` : ''}
${summary(order, items)}

${viewing(order, origin, token)}`,
  };
}

/** Leaves out the new address. The fee never changes. */
export function deliveryChangedEmail(order: OrderRow, arrangement: Arrangement, origin: string, token: string | null): MailMessage {
  const what = {
    redirection: 'Your parcel is being sent to the new address we agreed with you.',
    new_attempt: 'The courier will try to deliver your parcel again.',
    outside_area: 'We will deliver to your address, although it is outside the delivery area you chose.',
    estimate: 'The delivery estimate has changed.',
  }[arrangement.type];
  return {
    to: order.customer_email,
    subject: `Delivery of your order ${order.order_number} has changed`,
    text: `${what}

Estimated delivery: ${workingDays(arrangement.revisedEstimate)} after your order was confirmed (before: ${workingDays(arrangement.originalEstimate)}). This is an estimate, not a guarantee.
Your delivery fee has not changed.

If this is not what you agreed with us, please contact us.

${viewing(order, origin, token)}`,
  };
}

export function orderReceivedEmail(order: OrderRow, items: OrderItemRow[], origin: string, token: string | null): MailMessage {
  const payment = isTestOrder(order) ? 'No payment was taken, and none is due.' : order.pay_on_delivery
    ? `Nothing has been paid yet. You pay ${naira(order.total_kobo)} on delivery, once we have accepted your order.`
    : `This order is not paid yet. ${order.expires_at ? `Without payment by ${dateTime(order.expires_at)}, it is cancelled.` : ''}`.trim();
  return {
    to: order.customer_email,
    subject: `We received your order ${order.order_number}`,
    text: `We received your order ${order.order_number}.

${payment}

${summary(order, items)}

Estimated delivery: ${workingDays({ minDays: order.delivery_min_days, maxDays: order.delivery_max_days })} after your order is confirmed. This is an estimate, not a guarantee.

${viewing(order, origin, token)}`,
  };
}

export function orderCancelledEmail(order: OrderRow, items: OrderItemRow[], origin: string, token: string | null): MailMessage {
  const why = {
    customer: 'It was cancelled at your request.',
    expired: 'It was not paid in time.',
    administrator: 'It was cancelled by our team.',
    provider_refund: '',
  }[order.cancel_reason ?? 'provider_refund'];
  return {
    to: order.customer_email,
    subject: `Your order ${order.order_number} was cancelled`,
    text: `Your order ${order.order_number} was cancelled. ${why}

${summary(order, items)}

${viewing(order, origin, token)}`,
  };
}

/** Says what happened and nothing about why, or about what the shop's rules are. */
export function orderReturnedEmail(order: OrderRow, items: OrderItemRow[], origin: string, token: string | null): MailMessage {
  return {
    to: order.customer_email,
    subject: `Your order ${order.order_number} was not delivered`,
    text: `The parcel with your order ${order.order_number} could not be delivered and has come back to us. This order is now closed. Nothing was paid for it.

If you still want these products, please place a new order. If you think this is a mistake, please contact us.

${summary(order, items)}

${viewing(order, origin, token)}`,
  };
}

/** For the shop itself. Who ordered is shown only after signing in, not in a mailbox. */
export function shopNewOrderEmail(order: OrderRow, items: OrderItemRow[], origin: string, to: readonly string[]): MailMessage {
  return {
    to: to.join(', '),
    subject: `New order ${order.order_number}: ${naira(order.total_kobo)}`,
    text: `A new order is waiting: ${order.order_number}.

${summary(order, items)}

Payment: ${order.payment_method_name}
Deliver to: ${order.delivery_area_name || 'anywhere'}, ${order.delivery_state}

Open it in the administration:
${origin}/admin/order.html?id=${order.id}`,
  };
}

export function orderLinkEmail(order: OrderRow, origin: string, token: string): MailMessage {
  return {
    to: order.customer_email,
    subject: `Your link to order ${order.order_number}`,
    text: `Someone asked for a new link to order ${order.order_number}.

${viewing(order, origin, token)}

If you did not ask for this, ignore this email. Older links stop working only once this one is opened.`,
  };
}

export function cancelLinkEmail(order: OrderRow, origin: string, token: string): MailMessage {
  return {
    to: order.customer_email,
    subject: `Confirm that you want to cancel order ${order.order_number}`,
    text: `Someone asked to cancel order ${order.order_number}. It is NOT cancelled yet. To cancel it, open this link and confirm:

${origin}/cancel-order.html#token=${token}

The link works once, for 30 minutes. If you want to keep the order, ignore this email.`,
  };
}
