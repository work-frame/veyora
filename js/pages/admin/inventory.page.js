/**
 * Admin Inventory Controller: one row for each variant.
 * On hand = physical units. Available = on hand less what orders have reserved.
 */

import { initAdminShell } from '../../components/admin-shell.js';
import { createField, createLoader, openFormModal, selectInput, textInput } from '../../components/admin-form.js';
import { openDrawer } from '../../components/drawer.js';
import { createPagination } from '../../components/pagination.js';
import { createEmptyState } from '../../components/states.js';
import { showToast } from '../../components/toast.js';
import { icon } from '../../components/icons.js';
import { adminService } from '../../services/admin.service.js';
import { el, replaceContent, debounce, formatDateTime, formatOptions } from '../../core/dom.js';

const state = { search: '', filter: 'all', includeInactive: null, page: 1, pageSize: 20 };

const nameOf = (item) => [item.productName, formatOptions(item.options)].filter(Boolean).join(', ');

const KINDS = {
  initial: 'Opening stock', addition: 'Added', reduction: 'Removed', correction: 'Counted',
  order_reserved: 'Reserved for an order', order_released: 'Reservation ended', sale: 'Sent to a customer', order_returned: 'Came back from a customer',
};
const signed = (number) => (number > 0 ? `+${number}` : String(number));

function openAdjustModal(listed) {
  let item = listed;
  const mode = createField('What happened?', selectInput([['add', 'Units arrived (+)'], ['subtract', 'Units were lost or removed (−)'], ['set', 'I counted them (=)']], 'add'));
  const amount = createField('Units', textInput({ type: 'number', min: '0', step: '1', inputmode: 'numeric' }));
  const reason = createField('Reason *', textInput({ maxlength: 300, placeholder: 'e.g. Restock, damaged, stock count' }));
  const preview = el('div', { className: 'alert alert--info text-sm', 'aria-live': 'polite' });

  const sync = () => {
    const reserved = item.onHandQty - item.stockQty;
    const units = Number(amount.control.value);
    const isValid = amount.control.value !== '' && Number.isInteger(units) && units >= 0;
    const next = { add: item.onHandQty + units, subtract: item.onHandQty - units, set: units }[mode.control.value];
    const lines = [`On hand now: ${item.onHandQty}. Reserved for orders: ${reserved}. Available: ${item.stockQty}.`];
    if (mode.control.value === 'set') lines.push('Count every unit that is physically here, including those packed for orders that have not been sent.');
    if (isValid) lines.push(next < reserved ? `This is not possible: ${reserved} units are reserved for orders.` : `After this: ${next} on hand, ${next - reserved} available.`);
    replaceContent(preview, el('div', {}, lines.map((line) => el('p', {}, line))));
  };
  mode.control.addEventListener('change', sync);
  amount.control.addEventListener('input', sync);
  sync();

  openFormModal({
    title: 'Adjust Stock',
    fields: { mode, amount, reason },
    body: [el('p', { className: 'text-sm', style: { fontWeight: '600' } }, `${nameOf(item)} (${item.sku})`), mode.wrap, amount.wrap, reason.wrap, preview],
    submitLabel: 'Save',
    submit: async () => {
      if (amount.control.value === '') {
        amount.setError('Enter a number of units.');
        return null;
      }
      // Always with what was on the screen, so that a repeated click is refused instead of counted twice.
      const res = await adminService.adjustStock(item.variantId, { mode: mode.control.value, amount: Number(amount.control.value), reason: reason.control.value, expectedQty: item.onHandQty });
      if (res.error?.code === 'CONFLICT') {
        // The stock has changed, or orders hold it. Show the current numbers and keep what was typed.
        const current = await adminService.listInventory({ search: item.sku, includeInactive: 'true', pageSize: 100 });
        item = current.data?.items.find((i) => i.variantId === item.variantId) || item;
        sync();
        load();
      }
      return res;
    },
    onDone: ({ qtyAfter, stockQty }) => {
      showToast(`${nameOf(item)}: ${qtyAfter} on hand, ${stockQty} available.`, 'success');
      load();
    },
  });
}

function openHistory(item) {
  const list = el('div', { className: 'stack' });
  let page = 1;
  const loadHistory = createLoader(list, () => adminService.listMovements({ variantId: item.variantId, page, pageSize: 20 }), (data) => {
    replaceContent(
      list,
      data.items.length === 0 ? el('p', { className: 'text-sm text-secondary' }, 'No stock has ever been recorded.') : null,
      data.items.map((m) =>
        el(
          'div',
          { className: 'admin-log-item' },
          el('div', { className: 'admin-log-item__head' }, el('strong', {}, KINDS[m.kind]), el('span', { className: 'text-xs text-muted' }, formatDateTime(m.createdAt))),
          m.delta !== 0 ? el('div', {}, `On hand ${signed(m.delta)}: ${m.qtyBefore} → ${m.qtyAfter}`) : null,
          m.reservedDelta !== 0 ? el('div', {}, `Reserved ${signed(m.reservedDelta)}: ${m.reservedBefore} → ${m.reservedAfter}`) : null,
          el('div', { className: 'text-secondary' }, `${m.reason} · ${m.actor?.fullName || 'automatic'}`)
        )
      ),
      data.totalPages > 1 ? createPagination({ ...data, onPageChange: (next) => { page = next; loadHistory(); } }) : null
    );
  });
  openDrawer({ title: `Stock History: ${nameOf(item)}`, side: 'right', content: list });
  loadHistory();
}

const STATUS = { ok: ['badge--success', 'Healthy'], low: ['badge--warning', 'Low Stock'], out: ['badge--danger', 'Out of Stock'] };
const tableMount = document.getElementById('admin-inventory-table');
const load = createLoader(tableMount, () => adminService.listInventory(state), showInventory);

function showInventory(data) {
  const { summary } = data;
  const card = (label, value, color) => el('article', { className: 'kpi-card' }, el('span', { className: 'kpi-card__label' }, label), el('div', { className: 'kpi-card__value', style: color ? { color } : {} }, String(value)));
  replaceContent(
    document.getElementById('admin-inventory-kpis'),
    card('Tracked SKUs', summary.trackedSkus),
    card('Units Available', summary.totalUnits),
    card('Low Stock', summary.lowStockCount, 'var(--color-warning)'),
    card('Out of Stock', summary.outOfStockCount, 'var(--color-danger)')
  );

  if (data.items.length === 0) {
    replaceContent(tableMount, el('div', { className: 'admin-panel__body' }, createEmptyState({ iconName: 'layers', title: 'Nothing matches', message: 'Try another search or filter.' })));
    return;
  }
  const headings = [['Product'], ['SKU'], ['On Hand', 'col-num'], ['Reserved', 'col-num'], ['Available', 'col-num'], ['Low Alert', 'col-num'], ['Status'], ['Actions']];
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
          data.items.map((item) =>
            el(
              'tr',
              {},
              el(
                'td',
                {},
                el('a', { href: `product-form.html?id=${encodeURIComponent(item.productId)}`, className: 'text-link', style: { fontWeight: '600' } }, item.productName),
                formatOptions(item.options) ? el('div', { className: 'text-xs text-secondary' }, formatOptions(item.options)) : null,
                !item.isActive || item.productStatus !== 'active' ? el('div', { className: 'text-xs text-muted' }, item.isActive ? `Product is ${item.productStatus}` : 'Not sold') : null
              ),
              el('td', { className: 'font-mono text-xs text-muted' }, item.sku),
              el('td', { className: 'col-num' }, String(item.onHandQty)),
              el('td', { className: 'col-num text-secondary' }, String(item.reservedUnpaid + item.reservedToDispatch)),
              el('td', { className: 'col-num', style: { fontWeight: '700' } }, String(item.stockQty)),
              el('td', { className: 'col-num text-secondary' }, String(item.lowStockThreshold)),
              el('td', {}, el('span', { className: `badge ${STATUS[item.stockStatus][0]}` }, STATUS[item.stockStatus][1])),
              el(
                'td',
                {},
                el(
                  'div',
                  { className: 'table-actions' },
                  el('button', { type: 'button', className: 'btn btn--soft btn--sm', 'aria-label': `Adjust stock of ${nameOf(item)}`, onClick: () => openAdjustModal(item) }, 'Adjust'),
                  el('button', { type: 'button', className: 'btn btn--ghost btn--sm', 'aria-label': `Stock history of ${nameOf(item)}`, onClick: () => openHistory(item) }, 'History')
                )
              )
            )
          )
        )
      )
    ),
    el('div', { className: 'admin-panel__body' }, createPagination({ ...data, onPageChange: (next) => { state.page = next; load(); } }))
  );
}

function renderToolbar() {
  const search = el('input', { id: 'ai-search', type: 'search', className: 'input', placeholder: 'Search SKU or product name…' });
  search.addEventListener('input', debounce(() => { state.search = search.value; state.page = 1; load(); }, 250));
  const inactive = el('input', { type: 'checkbox', onChange: () => { state.includeInactive = inactive.checked ? 'true' : null; state.page = 1; load(); } });
  const tabs = [['all', 'All'], ['low', 'Low Stock'], ['out', 'Out of Stock'], ['ok', 'Healthy']].map(([key, label]) =>
    el(
      'button',
      {
        type: 'button',
        className: 'filter-tab',
        'aria-pressed': String(state.filter === key),
        onClick: (event) => {
          state.filter = key;
          state.page = 1;
          for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab === event.currentTarget));
          load();
        },
      },
      label
    )
  );
  replaceContent(
    document.getElementById('admin-inventory-toolbar'),
    el('div', { className: 'field field--search' }, el('label', { for: 'ai-search', className: 'field__label' }, 'Search'), search),
    el('div', { className: 'filter-tab-row' }, tabs),
    el('label', { className: 'checkbox' }, inactive, el('span', {}, 'Include items not sold'))
  );
}

initAdminShell({
  activeSection: 'inventory',
  pageTitle: 'Inventory',
  headerActions: el('a', { href: 'product-form.html', className: 'btn btn--primary btn--sm' }, icon('plus', { size: 15 }), 'Add Product'),
});
renderToolbar();
load();
