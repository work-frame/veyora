/**
 * Admin Customers Listing Controller (with read-only Customer Detail Drawer)
 */

import { initAdminShell } from '../../components/admin-shell.js';
import { openDrawer } from '../../components/drawer.js';
import { createEmptyState } from '../../components/states.js';
import { adminService } from '../../services/admin.service.js';
import { el, replaceContent, formatNaira, formatDate, debounce } from '../../core/dom.js';

let searchTerm = '';

function openCustomerDrawer(customer) {
  openDrawer({
    title: customer.fullName,
    side: 'right',
    content: el(
      'div',
      { className: 'stack' },
      el(
        'div',
        { className: 'stack', style: { '--stack-gap': '0.35rem' } },
        el('div', { className: 'text-xs text-muted' }, 'Email'),
        el('div', { className: 'text-sm wrap-anywhere' }, customer.email),
        el('div', { className: 'text-xs text-muted', style: { marginTop: '0.5rem' } }, 'Phone'),
        el('div', { className: 'text-sm' }, customer.phone || '—'),
        el('div', { className: 'text-xs text-muted', style: { marginTop: '0.5rem' } }, 'Joined'),
        el('div', { className: 'text-sm' }, formatDate(customer.createdAt))
      ),
      el('hr', { className: 'order-summary__divider' }),
      el(
        'div',
        { className: 'cluster', style: { justifyContent: 'space-between' } },
        el('div', {}, el('div', { className: 'text-xs text-muted' }, 'Orders'), el('strong', {}, String(customer.orderCount))),
        el('div', {}, el('div', { className: 'text-xs text-muted' }, 'Paid Spend'), el('strong', { className: 'tabular-nums' }, formatNaira(customer.totalSpentKobo)))
      ),
      el('hr', { className: 'order-summary__divider' }),
      el('h3', { className: 'h4' }, 'Recent Orders'),
      customer.recentOrders?.length
        ? el(
            'div',
            { className: 'stack', style: { '--stack-gap': '0.625rem' } },
            customer.recentOrders.map((o) =>
              el(
                'a',
                { href: `order.html?id=${encodeURIComponent(o.id)}`, className: 'card', style: { padding: '0.75rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                el('span', { className: 'font-mono text-xs' }, o.orderNumber),
                el('span', { className: 'text-sm tabular-nums', style: { fontWeight: '600' } }, formatNaira(o.totalKobo))
              )
            )
          )
        : el('p', { className: 'text-sm text-secondary' }, 'No orders recorded for this customer yet.')
    ),
  });
}

async function renderTable() {
  const tableMount = document.getElementById('admin-customers-table');
  const countEl = document.getElementById('admin-customers-count');
  const res = await adminService.listCustomers({ search: searchTerm });
  const customers = res.ok ? res.data : [];

  if (countEl) countEl.textContent = `${customers.length} ${customers.length === 1 ? 'customer' : 'customers'}`;

  if (customers.length === 0) {
    replaceContent(tableMount, el('div', { className: 'admin-panel__body' }, createEmptyState({ iconName: 'users', title: 'No matching customers' })));
    return;
  }

  const table = el(
    'table',
    { className: 'data-table' },
    el('thead', {}, el('tr', {}, el('th', {}, 'Customer'), el('th', {}, 'Phone'), el('th', {}, 'Joined'), el('th', { className: 'col-num' }, 'Orders'), el('th', { className: 'col-num' }, 'Paid Spend'), el('th', {}, 'Action'))),
    el(
      'tbody',
      {},
      customers.map((c) =>
        el(
          'tr',
          {},
          el('td', {}, el('div', { style: { fontWeight: '600' } }, c.fullName), el('div', { className: 'text-xs text-muted wrap-anywhere' }, c.email)),
          el('td', { className: 'text-secondary' }, c.phone || '—'),
          el('td', { className: 'text-secondary' }, formatDate(c.createdAt)),
          el('td', { className: 'col-num' }, String(c.orderCount)),
          el('td', { className: 'col-num' }, formatNaira(c.totalSpentKobo)),
          el('td', {}, el('button', { type: 'button', className: 'btn btn--secondary btn--sm', onClick: () => openCustomerDrawer(c) }, 'View'))
        )
      )
    )
  );

  replaceContent(tableMount, el('div', { className: 'table-scroll' }, table));
}

function boot() {
  initAdminShell({ activeSection: 'customers', pageTitle: 'Customers' });
  const toolbar = document.getElementById('admin-customers-toolbar');
  const searchInput = el('input', { id: 'ac-search', type: 'search', className: 'input', placeholder: 'Search name, email, or phone…' });
  searchInput.addEventListener('input', debounce(() => { searchTerm = searchInput.value; renderTable(); }, 200));
  replaceContent(toolbar, el('div', { className: 'field field--search' }, el('label', { for: 'ac-search', className: 'field__label' }, 'Search'), searchInput));
  renderTable();
}

boot();
