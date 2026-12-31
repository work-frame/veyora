/**
 * Admin Dashboard Overview Controller. Built from the same lists as the other
 * pages. Sales are not shown: the shop has no payments yet.
 */

import { initAdminShell } from '../components/admin-shell.js';
import { createLoader } from '../components/admin-form.js';
import { icon } from '../components/icons.js';
import { createStatusBadge, createTestBadge } from '../components/order-parts.js';
import { createEmptyState } from '../components/states.js';
import { adminService } from '../services/admin.service.js';
import { el, replaceContent, formatNaira, formatDate, formatOptions } from '../core/dom.js';

const ordersMount = document.getElementById('admin-recent-orders');
const alertsMount = document.getElementById('admin-inventory-alerts');
const kpiMount = document.getElementById('admin-kpi-grid');

const createKpiCard = ({ label, note, iconName, href }) => {
  const value = el('div', { className: 'kpi-card__value' }, '…');
  const card = el(
    'article',
    { className: 'kpi-card' },
    el('div', { className: 'kpi-card__top' }, el('span', { className: 'kpi-card__label' }, label), el('span', { className: 'kpi-card__icon' }, icon(iconName, { size: 17 }))),
    value,
    el('a', { href, className: 'kpi-card__note text-link' }, note)
  );
  return { card, show: (number) => { value.textContent = String(number); } };
};
const kpis = {
  orders: createKpiCard({ label: 'Orders', note: 'View all orders', iconName: 'clipboard', href: 'orders.html' }),
  pending: createKpiCard({ label: 'Waiting to Be Accepted or Paid', note: 'Open orders', iconName: 'alertTriangle', href: 'orders.html' }),
  products: createKpiCard({ label: 'Products', note: 'Manage products', iconName: 'package', href: 'products.html' }),
  stock: createKpiCard({ label: 'Low or Out of Stock', note: 'Manage inventory', iconName: 'layers', href: 'inventory.html' }),
};
replaceContent(kpiMount, Object.values(kpis).map((kpi) => kpi.card));

const loadOrders = createLoader(ordersMount, () => adminService.listOrders({ pageSize: 6 }), ({ items, total }) => {
  kpis.orders.show(total);
  if (items.length === 0) return replaceContent(ordersMount, createEmptyState({ iconName: 'clipboard', title: 'No orders yet', message: 'New orders appear here.' }));
  return replaceContent(
    ordersMount,
    el(
      'div',
      { className: 'table-scroll' },
      el(
        'table',
        { className: 'data-table data-table--compact' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Order'), el('th', {}, 'Customer'), el('th', {}, 'Status'), el('th', {}, 'Date'), el('th', { className: 'col-num' }, 'Total'))),
        el(
          'tbody',
          {},
          items.map((order) =>
            el(
              'tr',
              {},
              el('td', {}, el('a', { href: `order.html?id=${encodeURIComponent(order.id)}`, className: 'font-mono text-xs text-link' }, order.orderNumber), ' ', createTestBadge(order)),
              el('td', {}, order.customerName),
              el('td', {}, createStatusBadge(order.status)),
              el('td', { className: 'text-secondary' }, formatDate(order.createdAt)),
              el('td', { className: 'col-num' }, formatNaira(order.totalKobo))
            )
          )
        )
      )
    )
  );
});

/** What is sold out first, then what is running low. */
async function requestAlerts() {
  const [out, low] = await Promise.all(['out', 'low'].map((filter) => adminService.listInventory({ filter, pageSize: 6 })));
  const failed = [out, low].find((res) => !res.ok);
  return failed || { ok: true, data: { summary: out.data.summary, items: [...out.data.items, ...low.data.items].slice(0, 8) } };
}
const loadAlerts = createLoader(alertsMount, requestAlerts, ({ summary, items }) => {
  kpis.stock.show(summary.lowStockCount + summary.outOfStockCount);
  if (items.length === 0) return replaceContent(alertsMount, createEmptyState({ iconName: 'checkCircle', title: 'All stocked well', message: 'Nothing is low or sold out.' }));
  return replaceContent(
    alertsMount,
    el(
      'div',
      { className: 'inventory-alert-list' },
      items.map((item) =>
        el(
          'div',
          { className: 'inventory-alert-row' },
          el(
            'div',
            { style: { minWidth: '0' } },
            el('a', { href: `product-form.html?id=${encodeURIComponent(item.productId)}`, className: 'inventory-alert-row__title text-link' }, [item.productName, formatOptions(item.options)].filter(Boolean).join(', ')),
            el('div', { className: 'inventory-alert-row__sku' }, item.sku)
          ),
          el('span', { className: item.stockStatus === 'out' ? 'badge badge--danger' : 'badge badge--warning' }, item.stockStatus === 'out' ? 'Out of stock' : `${item.stockQty} left`)
        )
      )
    )
  );
});

async function loadCounts() {
  const [pending, products] = await Promise.all([adminService.listOrders({ status: 'pending', pageSize: 1 }), adminService.listProducts({ pageSize: 1 })]);
  kpis.pending.show(pending.ok ? pending.data.total : '—');
  kpis.products.show(products.ok ? products.data.total : '—');
}

initAdminShell({
  activeSection: 'overview',
  pageTitle: 'Dashboard Overview',
  headerActions: el('a', { href: 'product-form.html', className: 'btn btn--primary btn--sm' }, icon('plus', { size: 15 }), 'Add Product'),
});
loadOrders();
loadAlerts();
loadCounts();
