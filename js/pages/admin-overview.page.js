/**
 * Admin Dashboard Overview Controller (Links wired to live admin pages)
 */

import { initAdminShell } from '../components/admin-shell.js';
import { icon } from '../components/icons.js';
import { createEmptyState, createErrorState } from '../components/states.js';
import { adminService } from '../services/admin.service.js';
import { el, replaceContent, formatNaira, formatDate } from '../core/dom.js';

const ORDER_STATUS_BADGE = {
  pending: 'badge--warning',
  confirmed: 'badge--info',
  processing: 'badge--info',
  shipped: 'badge--brand',
  delivered: 'badge--success',
  cancelled: 'badge--danger',
};

function createKpiCard({ label, value, note, iconName, href }) {
  const card = el(
    'article',
    { className: 'kpi-card' },
    el(
      'div',
      { className: 'kpi-card__top' },
      el('span', { className: 'kpi-card__label' }, label),
      el('span', { className: 'kpi-card__icon' }, icon(iconName, { size: 17 }))
    ),
    el('div', { className: 'kpi-card__value' }, value),
    href ? el('a', { href, className: 'kpi-card__note text-link' }, note) : el('div', { className: 'kpi-card__note' }, note)
  );
  return card;
}

async function loadDashboard() {
  const kpiMount = document.getElementById('admin-kpi-grid');
  const ordersMount = document.getElementById('admin-recent-orders');
  const alertsMount = document.getElementById('admin-inventory-alerts');

  const res = await adminService.getDashboardSummary();
  if (!res.ok) {
    if (ordersMount) replaceContent(ordersMount, createErrorState({ message: res.error?.message, onRetry: loadDashboard }));
    return;
  }

  const data = res.data;

  if (kpiMount) {
    replaceContent(
      kpiMount,
      createKpiCard({
        label: 'Total Orders',
        value: String(data.totalOrders),
        note: 'View all orders',
        iconName: 'clipboard',
        href: 'orders.html',
      }),
      createKpiCard({
        label: 'Total Products',
        value: String(data.totalProducts),
        note: 'Manage products',
        iconName: 'package',
        href: 'products.html',
      }),
      createKpiCard({
        label: 'Registered Customers',
        value: String(data.totalCustomers),
        note: 'Customer directory',
        iconName: 'users',
        href: 'customers.html',
      }),
      createKpiCard({
        label: 'Recorded Sales',
        value: formatNaira(data.totalSalesKobo),
        note: 'Paid mock orders only',
        iconName: 'wallet',
      })
    );
  }

  if (ordersMount) {
    if (data.recentOrders.length === 0) {
      replaceContent(ordersMount, createEmptyState({ title: 'No orders yet' }));
    } else {
      const table = el(
        'table',
        { className: 'data-table data-table--compact' },
        el(
          'thead',
          {},
          el('tr', {}, el('th', {}, 'Order'), el('th', {}, 'Customer'), el('th', {}, 'Status'), el('th', {}, 'Date'), el('th', { className: 'col-num' }, 'Total'))
        ),
        el(
          'tbody',
          {},
          data.recentOrders.map((order) =>
            el(
              'tr',
              {},
              el('td', {}, el('a', { href: `order.html?id=${encodeURIComponent(order.id)}`, className: 'font-mono text-xs text-link' }, order.orderNumber)),
              el('td', {}, order.customerName),
              el(
                'td',
                {},
                el(
                  'span',
                  { className: `badge ${ORDER_STATUS_BADGE[order.status] || 'badge--neutral'}` },
                  order.status.charAt(0).toUpperCase() + order.status.slice(1)
                )
              ),
              el('td', { className: 'text-secondary' }, formatDate(order.createdAt)),
              el('td', { className: 'col-num' }, formatNaira(order.totalKobo))
            )
          )
        )
      );
      replaceContent(ordersMount, el('div', { className: 'table-scroll' }, table));
    }
  }

  if (alertsMount) {
    if (data.inventoryAlerts.length === 0) {
      replaceContent(alertsMount, createEmptyState({ iconName: 'checkCircle', title: 'All stocked well' }));
    } else {
      replaceContent(
        alertsMount,
        el(
          'div',
          { className: 'inventory-alert-list' },
          data.inventoryAlerts.map((item) =>
            el(
              'div',
              { className: 'inventory-alert-row' },
              el(
                'div',
                { style: { minWidth: '0' } },
                el('a', { href: `product-form.html?id=${encodeURIComponent(item.id)}`, className: 'inventory-alert-row__title text-link' }, item.name),
                el('div', { className: 'inventory-alert-row__sku' }, item.sku)
              ),
              el(
                'span',
                { className: item.stockQty === 0 ? 'badge badge--danger' : 'badge badge--warning' },
                item.stockQty === 0 ? 'Out of stock' : `${item.stockQty} left`
              )
            )
          ),
          el('a', { href: 'inventory.html', className: 'btn btn--soft btn--sm btn--block', style: { marginTop: '0.5rem' } }, 'Manage Inventory')
        )
      );
    }
  }
}

initAdminShell({
  activeSection: 'overview',
  pageTitle: 'Dashboard Overview',
  headerActions: el('a', { href: 'product-form.html', className: 'btn btn--primary btn--sm' }, icon('plus', { size: 15 }), 'Add Product'),
});
loadDashboard();
