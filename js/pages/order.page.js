/**
 * Customer Order Details Controller. Opened from the order history (?id=...),
 * after ordering (?id=...&placed=1) or from a guest's email (#token=...).
 */

import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { confirmDialog } from '../components/modal.js';
import { createLostLinkForm, createCustomerPaymentBadge, createStatusBadge, createTestBadge, isDueOnDelivery } from '../components/order-parts.js';
import { createOrderSummary, createOrderTimeline } from '../components/order-summary.js';
import { createReviewAlert, forReview, isReviewVersion, NO_PAYMENT } from '../components/review-notice.js';
import { createEmptyState, createErrorState } from '../components/states.js';
import { showToast } from '../components/toast.js';
import { takeToken } from '../components/token-form.js';
import { orderService } from '../services/order.service.js';
import { el, replaceContent, formatNaira, formatDate, formatDateTime, formatOptions, resolveAssetUrl, responsiveImageSrcSet, imageOrFallback } from '../core/dom.js';
import { buildUrl, getQueryParam } from '../core/url.js';

const root = document.getElementById('order-detail-root');
const token = takeToken();
let orderId = getQueryParam('id', '');
const justPlaced = getQueryParam('placed', '') === '1';

const CANCEL_REASONS = {
  customer: 'It was cancelled at your request.',
  expired: 'It was not paid in time.',
  administrator: 'It was cancelled by our team.',
  provider_refund: 'Its payment was refunded.',
};

const ARRANGEMENTS = {
  redirection: 'Your parcel is being sent to another address, as agreed with you.',
  new_attempt: 'The courier will try to deliver your parcel again.',
  outside_area: 'We deliver to your address, although it is outside the delivery area you chose.',
  estimate: 'The delivery estimate has changed.',
};

const formatDays = (min, max) => `${min === max ? min : `${min} to ${max}`} working days`;
const formatAddress = (a) => `${a.street}${a.landmark ? ` (${a.landmark})` : ''}, ${a.city}, ${a.state}`;
/** The server hides most of the address from a browser that has only a guest's access. */
const isGuestView = (order) => order.customerEmail.includes('•');

function showHelp({ title, message, canSignIn }) {
  replaceContent(
    root,
    el(
      'div',
      { className: 'stack' },
      createEmptyState({
        iconName: 'clipboard',
        title,
        message,
        actionLabel: canSignIn ? 'Sign In' : 'View Order History',
        actionHref: canSignIn ? buildUrl('./login.html', { next: buildUrl('./order.html', { id: orderId }) }) : './orders.html',
      }),
      createLostLinkForm()
    )
  );
}

function renderBreadcrumbs(order) {
  replaceContent(
    document.getElementById('order-breadcrumbs'),
    el(
      'nav',
      { className: 'breadcrumbs', 'aria-label': 'Breadcrumb' },
      el(
        'ol',
        {},
        el('li', {}, el('a', { href: './index.html' }, 'Home')),
        el('li', { 'aria-hidden': 'true' }, '/'),
        el('li', {}, el('a', { href: './orders.html' }, 'Orders')),
        el('li', { 'aria-hidden': 'true' }, '/'),
        el('li', { 'aria-current': 'page', className: 'font-mono' }, order.orderNumber)
      )
    )
  );
}

/** A customer cancels here. A guest confirms by email, because anyone may hold a forwarded link. */
function createCancelSection(order) {
  if (!order.canCancel) return null;
  const guest = isGuestView(order);
  const result = el('div', { role: 'status', hidden: true });
  const button = el('button', { type: 'button', className: 'btn btn--secondary btn--sm' }, guest ? 'Email Me a Cancellation Link' : 'Cancel Order');
  button.addEventListener('click', async () => {
    if (!guest) {
      const sure = await confirmDialog({ title: 'Cancel this order?', message: `Order ${order.orderNumber} will be cancelled. This cannot be undone.`, confirmLabel: 'Cancel Order', variant: 'danger' });
      if (!sure) return;
    }
    button.disabled = true;
    const res = guest ? await orderService.requestCancellation(order.id) : await orderService.cancelMyOrder(order.id);
    if (!guest && res.ok) {
      showToast(`Order ${order.orderNumber} is cancelled.`, 'success');
      return renderOrder(res.data);
    }
    if (!res.ok && (res.error.code === 'CONFLICT' || res.error.code === 'UNAUTHENTICATED')) {
      showToast(res.error.message, 'error');
      return load(); // The order has moved on, or this browser may no longer see it.
    }
    button.disabled = res.ok;
    result.hidden = false;
    result.className = `alert alert--${res.ok ? 'info' : 'danger'} text-sm`;
    replaceContent(result, res.ok ? res.data.message : res.error.message);
  });
  return el(
    'section',
    { className: 'card stack', 'aria-label': 'Cancel this order' },
    el('h2', { className: 'h4' }, 'Changed your mind?'),
    el('p', { className: 'text-sm text-secondary' }, guest ? 'We send a link to the email address of this order. The order is cancelled only when you confirm there.' : 'You can cancel this order until we accept it.'),
    result,
    el('div', {}, button)
  );
}

function createDeliverySection(order) {
  const { delivery } = order;
  const phoneAndEmail = [order.customerPhone, order.customerEmail].filter(Boolean).join(' · ');
  return el(
    'section',
    { className: 'card stack' },
    el('h2', { className: 'h4' }, 'Delivery Details'),
    el('p', { className: 'text-sm', style: { fontWeight: '600' } }, order.shippingAddressSnapshot.recipientName),
    el('p', { className: 'text-sm text-secondary' }, formatAddress(order.shippingAddressSnapshot)),
    el('p', { className: 'text-xs text-muted' }, phoneAndEmail),
    el('p', { className: 'text-xs text-secondary' }, `${order.deliveryMethod}, to ${delivery.areaName}`),
    ['cancelled', 'returned'].includes(order.status) ? null : el('p', { className: 'text-xs text-secondary' }, forReview(`Sample estimate: ${formatDays(delivery.minDays, delivery.maxDays)}. Nothing will be delivered.`, `Estimated ${formatDays(delivery.minDays, delivery.maxDays)} after your order is confirmed. This is an estimate, not a guarantee.`)),
    order.deliveryArrangements.map((change) =>
      el(
        'div',
        { className: 'alert alert--info text-sm' },
        el(
          'div',
          {},
          el('p', {}, `${formatDate(change.createdAt)}: ${forReview('The sample delivery details were changed.', ARRANGEMENTS[change.type])}`),
          change.newAddress ? el('p', {}, `New address: ${formatAddress(change.newAddress)}`) : null,
          el('p', {}, forReview(`New sample estimate: ${formatDays(change.minDays, change.maxDays)}.`, `New estimate: ${formatDays(change.minDays, change.maxDays)} after your order was confirmed. Your delivery fee has not changed.`))
        )
      )
    ),
    order.carrierName ? el('p', { className: 'text-sm' }, forReview('Sample carrier: ', 'Carrier: '), el('strong', {}, order.carrierName)) : null,
    order.trackingNumber ? el('p', { className: 'text-sm wrap-anywhere' }, forReview('Sample tracking number: ', 'Tracking number: '), el('strong', { className: 'font-mono' }, order.trackingNumber)) : null,
    order.customerNote ? el('p', { className: 'text-xs text-muted' }, `Note: "${order.customerNote}"`) : null
  );
}

function createItemsSection(order) {
  return el(
    'section',
    { className: 'card stack' },
    el('h2', { className: 'h4' }, `Items (${order.itemCount})`),
    el(
      'div',
      {},
      order.items.map((item) =>
        el(
          'div',
          { className: 'order-line-item' },
          imageOrFallback(item.imageUrlSnapshot, item.nameSnapshot, {
            src: resolveAssetUrl(item.imageUrlSnapshot), width: 60, height: 75, srcset: responsiveImageSrcSet(item.imageUrlSnapshot, [160, 320]), sizes: '60px',
          }),
          el(
            'div',
            { style: { minWidth: '0' } },
            el('div', { className: 'text-sm', style: { fontWeight: '600' } }, item.nameSnapshot),
            formatOptions(item.options) ? el('div', { className: 'text-xs text-secondary' }, formatOptions(item.options)) : null,
            el('div', { className: 'text-xs text-muted font-mono' }, item.sku),
            el('div', { className: 'text-xs text-secondary tabular-nums' }, `${formatNaira(item.unitPriceKobo)} × ${item.quantity}`)
          ),
          el('strong', { className: 'text-sm tabular-nums' }, formatNaira(item.lineTotalKobo))
        )
      )
    )
  );
}

function createNotices(order) {
  const guest = isGuestView(order);
  return [
    createReviewAlert(),
    justPlaced && !['cancelled', 'returned'].includes(order.status)
      ? el(
          'div',
          { className: 'alert alert--success', role: 'status' },
          `Thank you! We received your ${forReview('demo order', 'order')} ${order.orderNumber}. ${guest ? 'We are sending an email with a link to it, so that you can find it again.' : 'You can always find it in your order history.'}`
        )
      : null,
    order.isTestOrder
      ? el('div', { className: 'alert alert--warning', role: 'status' }, 'This is a test order. No payment was taken, nothing will be delivered, and the delivery fee is a demonstration value.')
      : null,
    !isReviewVersion && isDueOnDelivery(order) && order.status !== 'delivered'
      ? el(
          'div',
          { className: 'alert alert--info' },
          `Nothing has been paid yet. You pay ${formatNaira(order.totalKobo)} when your parcel arrives.${order.status === 'pending' ? ' We confirm your order before we send it.' : ''}`
        )
      : null,
    order.status === 'returned' ? el('div', { className: 'alert alert--info' }, forReview('This only shows what a customer sees when an order is returned.', 'Nothing was paid for this order. If you still want these products, please place a new one.')) : null,
    order.status === 'cancelled' && order.cancelReason ? el('div', { className: 'alert alert--info' }, CANCEL_REASONS[order.cancelReason]) : null,
    order.status === 'pending' && order.expiresAt
      ? el('div', { className: 'alert alert--warning' }, `This order is not paid yet. Without payment by ${formatDateTime(order.expiresAt)}, it is cancelled.`)
      : null,
  ];
}

function renderOrder(order) {
  document.title = `Order ${order.orderNumber} — Veyora`;
  renderBreadcrumbs(order);
  replaceContent(
    root,
    el(
      'div',
      { className: 'stack' },
      createNotices(order),
      el(
        'div',
        { className: 'section__header', style: { marginBottom: '0' } },
        el(
          'div',
          { className: 'section__heading-group' },
          el('h1', { className: 'font-mono' }, order.orderNumber),
          el('p', { className: 'section__subtitle' }, `Placed on ${formatDate(order.createdAt)}`)
        ),
        el('div', { className: 'cluster' }, createTestBadge(order), createStatusBadge(order.status, 'Order: '), createCustomerPaymentBadge(order, 'Payment: '))
      ),
      el('section', { className: 'card stack', 'aria-label': 'Order progress' }, el('h2', { className: 'h4' }, 'Order Progress'), createOrderTimeline(order.status, forReview('This demo order was marked as returned, and is closed.', undefined))),
      el(
        'div',
        { className: 'order-detail-grid' },
        createItemsSection(order),
        el(
          'div',
          { className: 'stack' },
          createOrderSummary({
            title: 'Payment Summary',
            subtotalKobo: order.subtotalKobo,
            deliveryFeeKobo: order.deliveryFeeKobo,
            totalKobo: order.totalKobo,
            note: forReview(NO_PAYMENT, `Method: ${order.paymentMethod}`),
          }),
          createDeliverySection(order),
          createCancelSection(order),
          isGuestView(order) ? null : el('div', {}, el('a', { href: './orders.html', className: 'btn btn--secondary btn--sm' }, 'Back to Orders'))
        )
      )
    )
  );
}

async function load() {
  replaceContent(root, el('p', { className: 'text-secondary', role: 'status' }, 'Loading your order…'));
  const useToken = token && !orderId;
  if (!useToken && !orderId) {
    return showHelp({ title: 'No order selected', message: 'Choose an order from your order history, or use the link in your order email.' });
  }
  const res = useToken ? await orderService.openByLink(token) : await orderService.getMyOrderById(orderId);
  if (res.ok) {
    if (useToken) {
      // From now on this browser may open the order by its ID, also after reloading.
      orderId = res.data.id;
      window.history.replaceState(null, '', buildUrl('./order.html', { id: orderId }));
    }
    return renderOrder(res.data);
  }
  const { code, message } = res.error;
  if (useToken && code === 'VALIDATION_ERROR') return showHelp({ title: 'This link does not work', message });
  if (code === 'UNAUTHENTICATED') return showHelp({ title: 'Sign in to see this order', message: 'Sign in with the account that placed it, or open the link in your order email.', canSignIn: true });
  // An ID that is not one gets the same answer as one that belongs to nobody, or to someone else.
  if (code === 'NOT_FOUND' || code === 'VALIDATION_ERROR') return showHelp({ title: 'Order not found', message: 'We could not find this order in your account.' });
  replaceContent(root, createErrorState({ title: 'Unable to load your order', message, onRetry: load }));
}

// Another emailed link opened in the same tab changes only the part after #, which loads nothing by itself.
window.addEventListener('hashchange', () => { if (window.location.hash.includes('token=')) window.location.reload(); });
initFooter();
await initHeader({ activePage: 'account' });
load();
