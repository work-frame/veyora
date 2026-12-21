/**
 * Admin Inventory Management Controller
 */

import { initAdminShell } from '../../components/admin-shell.js';
import { openModal } from '../../components/modal.js';
import { showToast } from '../../components/toast.js';
import { icon } from '../../components/icons.js';
import { adminService } from '../../services/admin.service.js';
import { el, replaceContent, debounce } from '../../core/dom.js';

const state = { search: '', filter: 'all' };

function openAdjustModal(product, onSaved) {
  const modeSelect = el(
    'select',
    { className: 'select' },
    el('option', { value: 'add' }, 'Add stock (+)'),
    el('option', { value: 'subtract' }, 'Subtract stock (−)'),
    el('option', { value: 'set' }, 'Set exact quantity (=)')
  );
  const amountInput = el('input', { type: 'number', min: '0', step: '1', className: 'input', value: '5' });
  const reasonInput = el('input', { type: 'text', className: 'input', placeholder: 'e.g. Restock, Damaged, Stock count' });
  const preview = el('p', { className: 'text-sm text-secondary' }, '');

  const syncPreview = () => {
    const qty = Math.max(0, Math.floor(Number(amountInput.value) || 0));
    let next = product.stockQty;
    if (modeSelect.value === 'add') next = product.stockQty + qty;
    if (modeSelect.value === 'subtract') next = Math.max(0, product.stockQty - qty);
    if (modeSelect.value === 'set') next = qty;
    preview.textContent = `Current: ${product.stockQty} → New stock: ${next}`;
  };
  modeSelect.addEventListener('change', syncPreview);
  amountInput.addEventListener('input', syncPreview);
  syncPreview();

  const form = el(
    'form',
    {
      className: 'stack',
      style: { '--stack-gap': '0.85rem' },
      onSubmit: async (event) => {
        event.preventDefault();
        const res = await adminService.adjustInventory(product.id, {
          mode: modeSelect.value,
          amount: amountInput.value,
          reason: reasonInput.value,
        });
        if (!res.ok) {
          showToast(res.error?.message || 'Adjustment failed.', 'error');
          return;
        }
        modal.close();
        showToast(`Updated stock for "${product.name}" to ${res.data.stockQty}.`, 'success');
        onSaved();
      },
    },
    el('p', { className: 'text-sm', style: { fontWeight: '600' } }, `${product.name} (${product.sku})`),
    el('div', { className: 'field' }, el('label', { className: 'field__label' }, 'Adjustment Mode'), modeSelect),
    el('div', { className: 'field' }, el('label', { className: 'field__label' }, 'Quantity'), amountInput),
    el('div', { className: 'field' }, el('label', { className: 'field__label' }, 'Reason (optional)'), reasonInput),
    el('div', { className: 'alert alert--info text-xs' }, preview)
  );

  const modal = openModal({
    title: 'Adjust Stock',
    body: form,
    footer: [
      el('button', { type: 'button', className: 'btn btn--secondary', onClick: () => modal.close() }, 'Cancel'),
      el('button', { type: 'button', className: 'btn btn--primary', onClick: () => form.requestSubmit() }, 'Apply Adjustment'),
    ],
  });
}

async function renderInventory() {
  const kpiMount = document.getElementById('admin-inventory-kpis');
  const tableMount = document.getElementById('admin-inventory-table');

  const allRes = await adminService.listInventory({ search: '', filter: 'all' });
  const all = allRes.ok ? allRes.data : [];
  const lowCount = all.filter((p) => p.stockQty > 0 && p.stockQty <= p.lowStockThreshold).length;
  const outCount = all.filter((p) => p.stockQty === 0).length;

  replaceContent(
    kpiMount,
    el('article', { className: 'kpi-card' }, el('span', { className: 'kpi-card__label' }, 'Tracked SKUs'), el('div', { className: 'kpi-card__value' }, String(all.length))),
    el('article', { className: 'kpi-card' }, el('span', { className: 'kpi-card__label' }, 'Low Stock Alerts'), el('div', { className: 'kpi-card__value', style: { color: 'var(--color-warning)' } }, String(lowCount))),
    el('article', { className: 'kpi-card' }, el('span', { className: 'kpi-card__label' }, 'Out of Stock'), el('div', { className: 'kpi-card__value', style: { color: 'var(--color-danger)' } }, String(outCount)))
  );

  const res = await adminService.listInventory(state);
  const items = res.ok ? res.data : [];

  const table = el(
    'table',
    { className: 'data-table' },
    el('thead', {}, el('tr', {}, el('th', {}, 'Product'), el('th', {}, 'SKU'), el('th', { className: 'col-num' }, 'Available'), el('th', { className: 'col-num' }, 'Threshold'), el('th', {}, 'Status'), el('th', {}, 'Action'))),
    el(
      'tbody',
      {},
      items.map((p) =>
        el(
          'tr',
          {},
          el('td', { style: { fontWeight: '600' } }, p.name),
          el('td', { className: 'font-mono text-xs text-muted' }, p.sku),
          el('td', { className: 'col-num', style: { fontWeight: '700' } }, String(p.stockQty)),
          el('td', { className: 'col-num text-secondary' }, String(p.lowStockThreshold)),
          el(
            'td',
            {},
            p.stockQty === 0
              ? el('span', { className: 'badge badge--danger' }, 'Out of Stock')
              : p.stockQty <= p.lowStockThreshold
                ? el('span', { className: 'badge badge--warning' }, 'Low Stock')
                : el('span', { className: 'badge badge--success' }, 'Healthy')
          ),
          el('td', {}, el('button', { type: 'button', className: 'btn btn--soft btn--sm', onClick: () => openAdjustModal(p, renderInventory) }, 'Adjust Stock'))
        )
      )
    )
  );

  replaceContent(tableMount, el('div', { className: 'table-scroll' }, table));
}

function renderToolbar() {
  const toolbar = document.getElementById('admin-inventory-toolbar');
  const searchInput = el('input', { id: 'ai-search', type: 'search', className: 'input', placeholder: 'Search SKU or product name…', value: state.search });
  searchInput.addEventListener('input', debounce(() => { state.search = searchInput.value; renderInventory(); }, 200));

  const tabs = [
    ['all', 'All'],
    ['low', 'Low Stock'],
    ['out', 'Out of Stock'],
    ['ok', 'Healthy'],
  ].map(([key, label]) =>
    el(
      'button',
      {
        type: 'button',
        className: 'filter-tab',
        'aria-pressed': state.filter === key ? 'true' : 'false',
        onClick: () => {
          state.filter = key;
          renderToolbar();
          renderInventory();
        },
      },
      label
    )
  );

  replaceContent(
    toolbar,
    el('div', { className: 'field field--search' }, el('label', { for: 'ai-search', className: 'field__label' }, 'Search'), searchInput),
    el('div', { className: 'filter-tab-row' }, tabs)
  );
}

initAdminShell({
  activeSection: 'inventory',
  pageTitle: 'Inventory',
  headerActions: el('a', { href: 'product-form.html', className: 'btn btn--primary btn--sm' }, icon('plus', { size: 15 }), 'Add Product'),
});
renderToolbar();
renderInventory();
