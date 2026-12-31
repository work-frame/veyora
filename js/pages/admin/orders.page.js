/**
 * Admin Orders Listing Controller
 */

import { initAdminShell } from '../../components/admin-shell.js';
import { createEmptyState } from '../../components/states.js';
import { adminService } from '../../services/admin.service.js';
import { el, replaceContent, formatNaira, formatDate, debounce } from '../../core/dom.js';

const state = { search: '', status: '', sort: 'newest' };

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

async function renderTable() {
  const tableMount = document.getElementById('admin-orders-table');
  const countEl = document.getElementById('admin-orders-count');
  const res = await adminService.listOrders(state);
  const orders = res.ok ? res.data : [];

  if (countEl) countEl.textContent = `${orders.length} ${orders.length === 1 ? 'order' : 'orders'}`;

  if (orders.length === 0) {
    replaceContent(tableMount, el('div', { className: 'admin-panel__body' }, createEmptyState({ iconName: 'clipboard', title: 'No orders match filters' })));
    return;
  }

  const table = el(
    'table',
    { className: 'data-table' },
    el('thead', {}, el('tr', {}, el('th', {}, 'Order'), el('th', {}, 'Customer'), el('th', {}, 'Payment'), el('th', {}, 'Fulfillment'), el('th', {}, 'Date'), el('th', { className: 'col-num' }, 'Total'), el('th', {}, 'Action'))),
    el(
      'tbody',
      {},
      orders.map((o) =>
        el(
          'tr',
          {},
          el('td', { className: 'font-mono text-xs' }, o.orderNumber, o.isTestOrder ? el('div', {}, el('span', { className: 'badge badge--danger' }, 'Test order')) : null),
          el('td', {}, el('div', { style: { fontWeight: '500' } }, o.customerName), el('div', { className: 'text-xs text-muted' }, o.customerEmail)),
          el('td', {}, el('span', { className: `badge ${PAY_BADGE[o.paymentStatus] || 'badge--neutral'}` }, o.paymentStatus)),
          el('td', {}, el('span', { className: `badge ${STATUS_BADGE[o.status] || 'badge--neutral'}` }, o.status)),
          el('td', { className: 'text-secondary' }, formatDate(o.createdAt)),
          el('td', { className: 'col-num' }, formatNaira(o.totalKobo)),
          el('td', {}, el('a', { href: `order.html?id=${encodeURIComponent(o.id)}`, className: 'btn btn--secondary btn--sm' }, 'Manage'))
        )
      )
    )
  );

  replaceContent(tableMount, el('div', { className: 'table-scroll' }, table));
}

function boot() {
  initAdminShell({ activeSection: 'orders', pageTitle: 'Orders' });

  const toolbar = document.getElementById('admin-orders-toolbar');
  const searchInput = el('input', { id: 'ao-search', type: 'search', className: 'input', placeholder: 'Search order #, name, or email…' });
  const statusSelect = el(
    'select',
    { id: 'ao-status', className: 'select' },
    el('option', { value: '' }, 'All Statuses'),
    el('option', { value: 'pending' }, 'Pending'),
    el('option', { value: 'confirmed' }, 'Confirmed'),
    el('option', { value: 'processing' }, 'Processing'),
    el('option', { value: 'shipped' }, 'Shipped'),
    el('option', { value: 'delivered' }, 'Delivered'),
    el('option', { value: 'cancelled' }, 'Cancelled')
  );
  const sortSelect = el(
    'select',
    { id: 'ao-sort', className: 'select' },
    el('option', { value: 'newest' }, 'Newest First'),
    el('option', { value: 'oldest' }, 'Oldest First')
  );

  searchInput.addEventListener('input', debounce(() => { state.search = searchInput.value; renderTable(); }, 200));
  statusSelect.addEventListener('change', () => { state.status = statusSelect.value; renderTable(); });
  sortSelect.addEventListener('change', () => { state.sort = sortSelect.value; renderTable(); });

  replaceContent(
    toolbar,
    el('div', { className: 'field field--search' }, el('label', { for: 'ao-search', className: 'field__label' }, 'Search'), searchInput),
    el('div', { className: 'field' }, el('label', { for: 'ao-status', className: 'field__label' }, 'Status'), statusSelect),
    el('div', { className: 'field' }, el('label', { for: 'ao-sort', className: 'field__label' }, 'Sort'), sortSelect)
  );

  renderTable();
}

boot();
