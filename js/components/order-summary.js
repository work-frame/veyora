/**
 * Reusable Order Summary & Status Timeline Components
 */

import { el, formatNaira } from '../core/dom.js';

export function createOrderSummary({
  title = 'Order Summary',
  subtotalKobo = 0,
  deliveryFeeKobo = null,
  totalKobo = null,
  deliveryText = 'Calculated at checkout', // While the fee is not known
  actionNode = null,
  note = 'Final delivery fees, inventory, and totals are confirmed by the server at checkout.',
}) {
  const computedTotal = typeof totalKobo === 'number'
    ? totalKobo
    : subtotalKobo + (typeof deliveryFeeKobo === 'number' ? deliveryFeeKobo : 0);

  return el(
    'aside',
    { className: 'order-summary', 'aria-label': title },
    el('h3', { className: 'h4' }, title),
    el(
      'div',
      { className: 'order-summary__rows' },
      el('div', { className: 'order-summary__row' }, el('span', {}, 'Subtotal'), el('strong', {}, formatNaira(subtotalKobo))),
      el(
        'div',
        { className: 'order-summary__row' },
        el('span', {}, 'Delivery'),
        el('strong', {}, typeof deliveryFeeKobo === 'number' ? formatNaira(deliveryFeeKobo) : deliveryText)
      )
    ),
    el('hr', { className: 'order-summary__divider' }),
    el(
      'div',
      { className: 'order-summary__total' },
      el('span', {}, deliveryFeeKobo === null ? 'Estimated Subtotal' : 'Total'),
      el('span', {}, formatNaira(computedTotal))
    ),
    actionNode,
    note ? el('p', { className: 'order-summary__note' }, note) : null
  );
}

const TIMELINE_STEPS = [
  { key: 'pending', label: 'Pending' },
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'processing', label: 'Processing' },
  { key: 'shipped', label: 'Shipped' },
  { key: 'delivered', label: 'Delivered' },
];

export function createOrderTimeline(currentStatus = 'pending', returnedText = 'The parcel could not be delivered and came back. This order is closed.') {
  if (currentStatus === 'cancelled') {
    return el('div', { className: 'alert alert--danger' }, 'This order has been cancelled.');
  }

  if (currentStatus === 'returned') {
    return el('div', { className: 'alert alert--danger' }, returnedText);
  }

  const currentIdx = Math.max(0, TIMELINE_STEPS.findIndex((s) => s.key === currentStatus));

  return el(
    'ol',
    { className: 'timeline', 'aria-label': 'Order progress' },
    TIMELINE_STEPS.map((step, idx) => {
      const classes = ['timeline__step'];
      if (idx < currentIdx) classes.push('is-done');
      if (idx === currentIdx) classes.push('is-current');
      return el(
        'li',
        { className: classes.join(' '), 'aria-current': idx === currentIdx ? 'step' : null },
        el('span', { className: 'timeline__dot', 'aria-hidden': 'true' }),
        el('span', {}, step.label)
      );
    })
  );
}
