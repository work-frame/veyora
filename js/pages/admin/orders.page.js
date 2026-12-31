/**
 * Admin Orders Listing Controller
 */

import { initAdminShell } from '../../components/admin-shell.js';
import { createLoader, selectInput } from '../../components/admin-form.js';
import { createPaymentBadge, createStatusBadge, createTestBadge, ORDER_STATUSES, PAYMENT_STATUSES } from '../../components/order-parts.js';
import { createPagination } from '../../components/pagination.js';
import { createEmptyState } from '../../components/states.js';
import { adminService } from '../../services/admin.service.js';
import { el, replaceContent, formatNaira, formatDateTime, debounce } from '../../core/dom.js';

const state = { search: '', status: '', paymentStatus: '', emailFailed: null, sort: 'newest', page: 1, pageSize: 20 };

const tableMount = document.getElementById('admin-orders-table');
const load = createLoader(tableMount, () => adminService.listOrders(state), (data) => {
  document.getElementById('admin-orders-count').textContent = `${data.total} ${data.total === 1 ? 'order' : 'orders'}`;
  if (data.items.length === 0) {
    replaceContent(tableMount, el('div', { className: 'admin-panel__body' }, createEmptyState({ iconName: 'clipboard', title: 'No orders found', message: 'New orders appear here. If you expected some, check the filters.' })));
    return;
  }
  const headings = [['Order'], ['Customer'], ['Payment'], ['Status'], ['Placed'], ['Total', 'col-num'], ['Action']];
  replaceContent(
    tableMount,
    el(
      'div',
      { className: 'table-scroll' },
      el(
        'table',
        { className: 'data-table' },
        el('thead', {}, el('tr', {}, headings.map(([label, className]) => el('th', { className }, label)))),
        el(
          'tbody',
          {},
          data.items.map((o) =>
            el(
              'tr',
              {},
              el('td', {}, el('div', { className: 'font-mono text-xs' }, o.orderNumber), createTestBadge(o), o.hasFailedEmail ? el('div', {}, el('span', { className: 'badge badge--danger' }, 'Email failed')) : null),
              el('td', {}, el('div', { style: { fontWeight: '500' } }, o.customerName), el('div', { className: 'text-xs text-muted wrap-anywhere' }, `${o.customerEmail}${o.isGuest ? ' (guest)' : ''}`)),
              el('td', {}, createPaymentBadge(o.paymentStatus)),
              el('td', {}, createStatusBadge(o.status)),
              el('td', { className: 'text-secondary' }, formatDateTime(o.createdAt)),
              el('td', { className: 'col-num' }, formatNaira(o.totalKobo), el('div', { className: 'text-xs text-muted' }, `${o.itemCount} ${o.itemCount === 1 ? 'item' : 'items'}`)),
              el('td', {}, el('a', { href: `order.html?id=${encodeURIComponent(o.id)}`, className: 'btn btn--secondary btn--sm', 'aria-label': `Manage order ${o.orderNumber}` }, 'Manage'))
            )
          )
        )
      )
    ),
    el('div', { className: 'admin-panel__body' }, createPagination({ ...data, onPageChange: (next) => { state.page = next; load(); } }))
  );
});

function renderToolbar() {
  const filter = (key, control) => {
    control.id = `ao-${key}`;
    control.addEventListener('change', () => { state[key] = control.value; state.page = 1; load(); });
    return control;
  };
  const search = el('input', { id: 'ao-search', type: 'search', className: 'input', placeholder: 'Search order number, name or email…' });
  search.addEventListener('input', debounce(() => { state.search = search.value; state.page = 1; load(); }, 250));
  const emailFailed = el('input', { type: 'checkbox', onChange: () => { state.emailFailed = emailFailed.checked ? 'true' : null; state.page = 1; load(); } });
  const field = (id, label, control) => el('div', { className: 'field' }, el('label', { for: id, className: 'field__label' }, label), control);

  replaceContent(
    document.getElementById('admin-orders-toolbar'),
    el('div', { className: 'field field--search' }, el('label', { for: 'ao-search', className: 'field__label' }, 'Search'), search),
    field('ao-status', 'Status', filter('status', selectInput([['', 'All'], ...ORDER_STATUSES]))),
    field('ao-paymentStatus', 'Payment', filter('paymentStatus', selectInput([['', 'All'], ...PAYMENT_STATUSES]))),
    field('ao-sort', 'Sort', filter('sort', selectInput([['newest', 'Newest First'], ['oldest', 'Oldest First']], 'newest'))),
    el('label', { className: 'checkbox' }, emailFailed, el('span', {}, 'With a failed email'))
  );
}

initAdminShell({ activeSection: 'orders', pageTitle: 'Orders' });
renderToolbar();
load();
