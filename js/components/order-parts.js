/**
 * Parts shared by the order pages of customers and administrators.
 */

import { orderService } from '../services/order.service.js';
import { el, replaceContent } from '../core/dom.js';
import { isReviewVersion, NO_PAYMENT } from './review-notice.js';

const STATUS = {
  pending: ['badge--warning', 'Pending'],
  confirmed: ['badge--info', 'Confirmed'],
  processing: ['badge--info', 'Processing'],
  shipped: ['badge--brand', 'Shipped'],
  delivered: ['badge--success', 'Delivered'],
  cancelled: ['badge--danger', 'Cancelled'],
  returned: ['badge--danger', 'Returned'],
};

const PAYMENT = {
  unpaid: ['badge--neutral', 'Not paid'], // Only possible with pay on delivery.
  pending: ['badge--warning', 'Awaiting payment'],
  failed: ['badge--danger', 'Payment failed'],
  paid: ['badge--success', 'Paid'],
  refund_due: ['badge--info', 'Refund due'],
  refund_pending: ['badge--info', 'Refund on its way'],
  refunded: ['badge--info', 'Refunded'],
};

const choices = (labels) => Object.entries(labels).map(([value, [, label]]) => [value, label]);
/** For filters, as [value, label]. */
export const ORDER_STATUSES = choices(STATUS);
export const PAYMENT_STATUSES = choices(PAYMENT);
export const statusLabel = (status) => STATUS[status]?.[1] || PAYMENT[status]?.[1] || status;

export const isDueOnDelivery = (order) => Boolean(order.payOnDelivery) && order.paymentStatus === 'unpaid' && !['cancelled', 'returned'].includes(order.status) && !order.isTestOrder;

function badge([className, label] = ['badge--neutral', 'Unknown'], prefix = '') {
  return el('span', { className: `badge ${className}` }, `${prefix}${label}`);
}

export const createStatusBadge = (status, prefix = '') => badge(STATUS[status], prefix);
/** An unpaid order says when the money is due. A test order never is. */
export const createPaymentBadge = (order, prefix = '') =>
  isDueOnDelivery(order)
    ? badge(order.status === 'delivered' ? ['badge--warning', 'Payment not recorded'] : ['badge--warning', 'Pay on delivery'], prefix)
    : badge(PAYMENT[order.paymentStatus], prefix);
/** For customers. While the shop is only being shown, no order is due, whatever the shop has recorded. */
export const createCustomerPaymentBadge = (order, prefix = '') => (isReviewVersion ? badge(['badge--neutral', NO_PAYMENT]) : createPaymentBadge(order, prefix));
export const createTestBadge = (order) => (order.isTestOrder ? el('span', { className: 'badge badge--danger' }, 'Test order') : null);

/** For guests who lost the email: sends a new link to the order's own address. */
export function createLostLinkForm() {
  const field = (name, label, attrs) => {
    const input = el('input', { id: `link-${name}`, name, className: 'input', required: true, 'aria-describedby': `link-err-${name}`, ...attrs });
    const error = el('p', { id: `link-err-${name}`, className: 'field__error', hidden: true });
    return { input, error, wrap: el('div', { className: 'field' }, el('label', { for: `link-${name}`, className: 'field__label' }, label), input, error) };
  };
  const fields = {
    orderNumber: field('orderNumber', 'Order Number', { type: 'text', placeholder: 'VYR-2701-ABC234', autocomplete: 'off' }),
    email: field('email', 'Email Address Used for the Order', { type: 'email', placeholder: 'you@example.com', autocomplete: 'email' }),
  };
  const result = el('div', { role: 'status', hidden: true });
  const button = el('button', { type: 'submit', className: 'btn btn--primary' }, 'Email Me a New Link');

  return el(
    'form',
    {
      id: 'lost-link-form',
      className: 'card stack',
      novalidate: true,
      onSubmit: async (event) => {
        event.preventDefault();
        button.disabled = true;
        button.classList.add('is-loading');
        const res = await orderService.requestLink({ orderNumber: fields.orderNumber.input.value, email: fields.email.input.value });
        button.disabled = false;
        button.classList.remove('is-loading');
        for (const [name, { input, error }] of Object.entries(fields)) {
          const message = res.error?.fieldErrors?.[name] || '';
          input.setAttribute('aria-invalid', message ? 'true' : 'false');
          error.textContent = message;
          error.hidden = !message;
        }
        result.hidden = false;
        result.className = `alert alert--${res.ok ? 'info' : 'danger'}`;
        replaceContent(result, res.ok ? res.data.message : res.error.message);
      },
    },
    el('h2', { className: 'h4' }, 'Ordered without an account?'),
    el('p', { className: 'text-sm text-secondary' }, 'Open the link in your order email. If you no longer have it, we can send a new one.'),
    fields.orderNumber.wrap,
    fields.email.wrap,
    result,
    el('div', {}, button)
  );
}
