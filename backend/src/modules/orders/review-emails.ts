import type { OrderItemRow, OrderRow } from '../../db/schema.ts';
import type { MailMessage } from '../../mail/mailer.ts';
import type { Arrangement } from './arrangements.ts';
import { naira, viewing } from './order-emails.ts';

/**
 * The order emails of a shop that is only being shown (REVIEW_MODE=true). Each replaces the one of the same
 * name in order-emails.ts. They ask for no money and announce no parcel, carrier or date.
 */

export const DEMO_NOTICE = 'This is a demo order. It is fictional: no payment will be collected and nothing will be delivered.';

const message = (order: OrderRow, subject: string, ...parts: string[]): MailMessage => ({ to: order.customer_email, subject, text: [DEMO_NOTICE, ...parts].join('\n\n') });

function summary(order: OrderRow, items: OrderItemRow[]): string {
  const lines = items.map((i) => {
    const options = Object.values(i.options).join(', ');
    return `${i.quantity} x ${i.product_name}${options ? ` (${options})` : ''}: ${naira(i.line_total_kobo)}`;
  });
  return `What the demo order contains, with sample prices:
${lines.join('\n')}

Sample subtotal: ${naira(order.subtotal_kobo)}
Sample delivery fee: ${naira(order.delivery_fee_kobo)}
Sample total: ${naira(order.total_kobo)} (you do not have to pay this)`;
}

export const orderReceivedEmail = (order: OrderRow, items: OrderItemRow[], origin: string, token: string | null): MailMessage =>
  message(order, `Demo order ${order.order_number} received`, `We received your demo order ${order.order_number}.`, summary(order, items), viewing(order, origin, token));

export const orderShippedEmail = (order: OrderRow, items: OrderItemRow[], origin: string, token: string | null): MailMessage =>
  message(order, `Demo order ${order.order_number}: status changed to Shipped`,
    `Your demo order ${order.order_number} now has the status "Shipped". This only shows how updates work. No parcel was sent.`, summary(order, items), viewing(order, origin, token));

export const deliveryChangedEmail = (order: OrderRow, _arrangement: Arrangement, origin: string, token: string | null): MailMessage =>
  message(order, `Demo order ${order.order_number}: sample delivery details changed`,
    `The sample delivery details of your demo order ${order.order_number} were changed. This only shows how updates work.`, viewing(order, origin, token));

export const orderCancelledEmail = (order: OrderRow, items: OrderItemRow[], origin: string, token: string | null): MailMessage =>
  message(order, `Demo order ${order.order_number} was cancelled`, `Your demo order ${order.order_number} was cancelled.`, summary(order, items), viewing(order, origin, token));

export const orderReturnedEmail = (order: OrderRow, items: OrderItemRow[], origin: string, token: string | null): MailMessage =>
  message(order, `Demo order ${order.order_number}: status changed to Returned`,
    `Your demo order ${order.order_number} now has the status "Returned" and is closed. This only shows how updates work.`, summary(order, items), viewing(order, origin, token));

export const orderLinkEmail = (order: OrderRow, origin: string, token: string): MailMessage =>
  message(order, `Your link to demo order ${order.order_number}`, `Someone asked for a new link to demo order ${order.order_number}.`, viewing(order, origin, token),
    'If you did not ask for this, ignore this email. Older links stop working only once this one is opened.');

export const cancelLinkEmail = (order: OrderRow, origin: string, token: string): MailMessage =>
  message(order, `Confirm that you want to cancel demo order ${order.order_number}`, `Someone asked to cancel demo order ${order.order_number}. It is NOT cancelled yet. To cancel it, open this link and confirm:`,
    `${origin}/cancel-order.html#token=${token}`, 'The link works once, for 30 minutes. If you want to keep the demo order, ignore this email.');

/** For the shop itself, so that nobody prepares a parcel. */
export const shopNewOrderEmail = (order: OrderRow, items: OrderItemRow[], origin: string, to: readonly string[]): MailMessage => ({
  to: to.join(', '),
  subject: `New demo order ${order.order_number}`,
  text: [DEMO_NOTICE, `A new demo order was placed: ${order.order_number}.`, summary(order, items), `Open it in the administration:\n${origin}/admin/order.html?id=${order.id}`].join('\n\n'),
});
