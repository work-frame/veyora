/**
 * Admin Order Details & Status Management Controller
 */

import { initAdminShell } from '../../components/admin-shell.js';
import { createOrderSummary, createOrderTimeline } from '../../components/order-summary.js';
import { showToast } from '../../components/toast.js';
import { adminService } from '../../services/admin.service.js';
import { el, replaceContent, formatNaira, formatDate, resolveAssetUrl, responsiveImageSrcSet, imageErrorHandler } from '../../core/dom.js';
import { getQueryParam } from '../../core/url.js';

async function renderOrder(id) {
  const root = document.getElementById('admin-order-detail-root');
  if (!id) {
    replaceContent(root, el('div', { className: 'alert alert--warning' }, 'No order ID provided. ', el('a', { href: 'orders.html', className: 'text-link' }, 'Back to orders')));
    return;
  }

  const res = await adminService.getOrderById(id);
  if (!res.ok) {
    replaceContent(root, el('div', { className: 'alert alert--danger' }, 'Order not found.'));
    return;
  }

  const order = res.data;
  const addr = order.shippingAddressSnapshot || {};

  const statusSelect = el(
    'select',
    { className: 'select' },
    ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'].map((s) =>
      el('option', { value: s, selected: s === order.status }, s.charAt(0).toUpperCase() + s.slice(1))
    )
  );
  const paySelect = el(
    'select',
    { id: 'admin-order-payment-status', className: 'select' },
    ['pending', 'paid', 'unpaid', 'failed', 'refunded'].map((s) =>
      el('option', { value: s, selected: s === order.paymentStatus }, s.charAt(0).toUpperCase() + s.slice(1))
    )
  );
  statusSelect.id = 'admin-order-fulfillment-status';
  const noteInput = el('textarea', { className: 'textarea', style: { minHeight: '78px' }, placeholder: 'Internal fulfillment note…' }, order.internalNote || '');
  noteInput.id = 'admin-order-internal-note';

  const statusForm = el(
    'form',
    {
      className: 'card stack',
      onSubmit: async (event) => {
        event.preventDefault();
        const upd = await adminService.updateOrderStatus(order.id, {
          status: statusSelect.value,
          paymentStatus: paySelect.value,
          note: noteInput.value,
        });
        if (!upd.ok) {
          showToast(upd.error?.message || 'Update failed.', 'error');
          return;
        }
        showToast(`Order ${order.orderNumber} updated.`, 'success');
        renderOrder(id);
      },
    },
    el('h2', { className: 'h4' }, 'Update Order Status'),
    el('div', { className: 'field' }, el('label', { for: 'admin-order-fulfillment-status', className: 'field__label' }, 'Fulfillment Status'), statusSelect),
    el('div', { className: 'field' }, el('label', { for: 'admin-order-payment-status', className: 'field__label' }, 'Payment Status'), paySelect),
    el('div', { className: 'field' }, el('label', { for: 'admin-order-internal-note', className: 'field__label' }, 'Internal Note'), noteInput),
    el('button', { type: 'submit', className: 'btn btn--primary btn--block' }, 'Save Status Update')
  );

  replaceContent(
    root,
    el(
      'div',
      { className: 'stack', style: { '--stack-gap': '1.25rem' } },
      order.isTestOrder
        ? el('div', { className: 'alert alert--danger', role: 'status' }, 'Test order: no payment was taken, nothing must be sent, and the delivery fee is a demonstration value.')
        : null,
      el('section', { className: 'card stack' }, el('div', { className: 'cluster', style: { justifyContent: 'space-between' } }, el('h2', { className: 'h3 font-mono' }, order.orderNumber), el('span', { className: 'text-xs text-muted' }, `Placed ${formatDate(order.createdAt)}`)), createOrderTimeline(order.status)),
      el(
        'div',
        { className: 'order-detail-grid' },
        el(
          'div',
          { className: 'stack' },
          el(
            'section',
            { className: 'card stack' },
            el('h2', { className: 'h4' }, 'Order Items'),
            (order.items || []).map((item) =>
              el(
                'div',
                { className: 'order-line-item' },
                el('img', {
                  src: resolveAssetUrl(item.imageUrlSnapshot, '../'),
                  alt: item.nameSnapshot,
                  width: 60,
                  height: 75,
                  srcset: responsiveImageSrcSet(item.imageUrlSnapshot, [160, 320], '../'),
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
          ),
          createOrderSummary({
            title: 'Totals',
            subtotalKobo: order.subtotalKobo,
            deliveryFeeKobo: order.deliveryFeeKobo,
            totalKobo: order.totalKobo,
            note: `Payment: ${order.paymentMethod}${order.paymentReference ? ` · Ref: ${order.paymentReference}` : ''}`,
          })
        ),
        el(
          'div',
          { className: 'stack' },
          statusForm,
          el(
            'section',
            { className: 'card stack', style: { '--stack-gap': '0.5rem' } },
            el('h2', { className: 'h4' }, 'Customer & Delivery'),
            el('p', { className: 'text-sm', style: { fontWeight: '600' } }, order.customerName),
            el('p', { className: 'text-xs text-secondary wrap-anywhere' }, `${order.customerEmail} · ${order.customerPhone || ''}`),
            el('p', { className: 'text-sm text-secondary' }, `${addr.street || ''}${addr.landmark ? ` (${addr.landmark})` : ''}, ${addr.city || ''}, ${addr.state || ''}`),
            order.customerNote ? el('p', { className: 'text-xs text-muted' }, `Customer note: "${order.customerNote}"`) : null
          )
        )
      )
    )
  );
}

const orderId = getQueryParam('id', '');
initAdminShell({
  activeSection: 'orders',
  pageTitle: 'Order Details',
  headerActions: el('a', { href: 'orders.html', className: 'btn btn--ghost btn--sm' }, 'Back to Orders'),
});
renderOrder(orderId);
