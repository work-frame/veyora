/**
 * Customer Order Details Controller
 */

import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { createOrderSummary, createOrderTimeline } from '../components/order-summary.js';
import { createEmptyState } from '../components/states.js';
import { orderService } from '../services/order.service.js';
import { el, replaceContent, formatNaira, formatDate, resolveAssetUrl, responsiveImageSrcSet, imageErrorHandler } from '../core/dom.js';
import { getQueryParam } from '../core/url.js';

const STATUS_BADGE = {
  pending: 'badge--warning',
  confirmed: 'badge--info',
  processing: 'badge--info',
  shipped: 'badge--brand',
  delivered: 'badge--success',
  cancelled: 'badge--danger',
};

const PAY_BADGE = {
  paid: 'badge--success',
  pending: 'badge--warning',
  unpaid: 'badge--neutral',
  failed: 'badge--danger',
  refunded: 'badge--info',
};

async function boot() {
  await Promise.all([initHeader({ activePage: 'account' }), initFooter()]);
  const id = getQueryParam('id', '');
  const justPlaced = getQueryParam('placed', '') === '1';
  const root = document.getElementById('order-detail-root');
  const crumbs = document.getElementById('order-breadcrumbs');
  if (!root) return;

  if (!id) {
    replaceContent(
      root,
      createEmptyState({
        iconName: 'clipboard',
        title: 'No order selected',
        message: 'Choose an order from your order history to view full details.',
        actionLabel: 'View Order History',
        actionHref: './orders.html',
      })
    );
    return;
  }

  const res = await orderService.getMyOrderById(id);
  if (!res.ok) {
    replaceContent(
      root,
      createEmptyState({
        iconName: 'alertTriangle',
        title: 'Order not found',
        message: 'We could not locate that order record in preview data.',
        actionLabel: 'Back to Orders',
        actionHref: './orders.html',
      })
    );
    return;
  }

  const order = res.data;
  document.title = `Order ${order.orderNumber} — Veyora`;

  if (crumbs) {
    replaceContent(
      crumbs,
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

  const addr = order.shippingAddressSnapshot || {};

  replaceContent(
    root,
    el(
      'div',
      { className: 'stack', style: { '--stack-gap': '1.5rem' } },
      justPlaced
        ? el('div', { className: 'alert alert--success', role: 'status' }, `Thank you! Your preview order ${order.orderNumber} has been saved locally. No real payment was charged.`)
        : null,
      el(
        'div',
        { className: 'section__header', style: { marginBottom: '0' } },
        el(
          'div',
          { className: 'section__heading-group' },
          el('h1', { className: 'font-mono' }, order.orderNumber),
          el('p', { className: 'section__subtitle' }, `Placed on ${formatDate(order.createdAt)}`)
        ),
        el(
          'div',
          { className: 'cluster' },
          el('span', { className: `badge ${STATUS_BADGE[order.status] || 'badge--neutral'}` }, `Order: ${order.status}`),
          el('span', { className: `badge ${PAY_BADGE[order.paymentStatus] || 'badge--neutral'}` }, `Payment: ${order.paymentStatus}`)
        )
      ),
      el('section', { className: 'card stack', 'aria-label': 'Order progress' }, el('h2', { className: 'h4' }, 'Order Progress'), createOrderTimeline(order.status)),
      el(
        'div',
        { className: 'order-detail-grid' },
        el(
          'section',
          { className: 'card stack' },
          el('h2', { className: 'h4' }, `Items (${order.itemCount || order.items?.length || 0})`),
          el(
            'div',
            {},
            (order.items || []).map((item) =>
              el(
                'div',
                { className: 'order-line-item' },
                el('img', {
                  src: resolveAssetUrl(item.imageUrlSnapshot),
                  alt: item.nameSnapshot,
                  width: 60,
                  height: 75,
                  srcset: responsiveImageSrcSet(item.imageUrlSnapshot, [160, 320]),
                  sizes: '60px',
                  onError: imageErrorHandler(`${item.nameSnapshot} image unavailable`),
                }),
                el(
                  'div',
                  { style: { minWidth: '0' } },
                  el('div', { className: 'text-sm', style: { fontWeight: '600' } }, item.nameSnapshot),
                  el('div', { className: 'text-xs text-muted font-mono' }, item.sku),
                  el('div', { className: 'text-xs text-secondary tabular-nums' }, `${formatNaira(item.unitPriceKobo)} × ${item.quantity}`)
                ),
                el('strong', { className: 'text-sm tabular-nums' }, formatNaira(item.lineTotalKobo))
              )
            )
          )
        ),
        el(
          'div',
          { className: 'stack' },
          createOrderSummary({
            title: 'Payment Summary',
            subtotalKobo: order.subtotalKobo,
            deliveryFeeKobo: order.deliveryFeeKobo,
            totalKobo: order.totalKobo,
            note: `Method: ${order.paymentMethod}${order.paymentReference ? ` · Ref: ${order.paymentReference}` : ''}`,
          }),
          el(
            'section',
            { className: 'card stack', style: { '--stack-gap': '0.5rem' } },
            el('h2', { className: 'h4' }, 'Delivery Details'),
            el('p', { className: 'text-sm', style: { fontWeight: '600' } }, addr.recipientName || order.customerName),
            el('p', { className: 'text-sm text-secondary' }, `${addr.street || ''}${addr.landmark ? ` (${addr.landmark})` : ''}, ${addr.city || ''}, ${addr.state || ''}`),
            el('p', { className: 'text-xs text-muted' }, `${order.customerPhone || addr.phone || ''} · ${order.customerEmail || ''}`),
            el('p', { className: 'text-xs text-secondary' }, `Delivery: ${order.deliveryMethod}`),
            order.customerNote ? el('p', { className: 'text-xs text-muted' }, `Note: "${order.customerNote}"`) : null
          ),
          el(
            'div',
            { className: 'cluster' },
            el('a', { href: './orders.html', className: 'btn btn--secondary btn--sm' }, 'Back to Orders'),
            el('a', { href: `./contact.html?order=${encodeURIComponent(order.orderNumber)}`, className: 'btn btn--soft btn--sm' }, 'Need help with this order?')
          )
        )
      )
    )
  );
}

boot();
