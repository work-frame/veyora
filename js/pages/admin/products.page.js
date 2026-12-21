/**
 * Admin Products Listing Controller
 */

import { initAdminShell } from '../../components/admin-shell.js';
import { createEmptyState } from '../../components/states.js';
import { createPagination } from '../../components/pagination.js';
import { confirmDialog } from '../../components/modal.js';
import { showToast } from '../../components/toast.js';
import { icon } from '../../components/icons.js';
import { adminService } from '../../services/admin.service.js';
import { el, replaceContent, formatNaira, debounce, resolveAssetUrl, responsiveImageSrcSet, imageErrorHandler } from '../../core/dom.js';

const state = { search: '', categoryId: '', status: '', stock: '', page: 1, pageSize: 10 };

const STATUS_BADGE = {
  active: 'badge--success',
  draft: 'badge--warning',
  archived: 'badge--neutral',
};

async function renderTable() {
  const tableMount = document.getElementById('admin-products-table');
  const countEl = document.getElementById('admin-products-count');
  const paginationMount = document.getElementById('admin-products-pagination');
  if (!tableMount) return;

  const res = await adminService.listProducts(state);
  if (!res.ok) return;
  const { items, total, page, totalPages, pageSize } = res.data;

  if (countEl) countEl.textContent = `${total} ${total === 1 ? 'product' : 'products'}`;
  replaceContent(paginationMount);

  if (items.length === 0) {
    replaceContent(
      tableMount,
      el(
        'div',
        { className: 'admin-panel__body' },
        createEmptyState({
          iconName: 'package',
          title: 'No products found',
          message: 'Try clearing filters or add a new product.',
          actionLabel: 'Add Product',
          actionHref: 'product-form.html',
        })
      )
    );
    return;
  }

  const table = el(
    'table',
    { className: 'data-table' },
    el(
      'thead',
      {},
      el(
        'tr',
        {},
        el('th', {}, 'Product'),
        el('th', {}, 'Category'),
        el('th', { className: 'col-num' }, 'Price'),
        el('th', {}, 'Stock'),
        el('th', {}, 'Status'),
        el('th', {}, 'Actions')
      )
    ),
    el(
      'tbody',
      {},
      items.map((p) => {
        const imgUrl = p.images?.[0]?.url ? resolveAssetUrl(p.images[0].url, '../') : resolveAssetUrl('https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=1000&q=82', '../');
        const stockBadge = p.stockQty === 0
          ? el('span', { className: 'badge badge--danger' }, 'Out of stock')
          : p.stockQty <= p.lowStockThreshold
            ? el('span', { className: 'badge badge--warning' }, `${p.stockQty} (low)`)
            : el('span', { className: 'badge badge--success' }, `${p.stockQty}`);

        return el(
          'tr',
          {},
          el(
            'td',
            {},
            el(
              'div',
              { className: 'table-thumb-cell' },
              el('img', {
                src: imgUrl,
                alt: `${p.name} product image`,
                width: 44,
                height: 55,
                srcset: responsiveImageSrcSet(p.images?.[0]?.url, [160, 320], '../'),
                sizes: '44px',
                onError: imageErrorHandler(`${p.name} image unavailable`),
              }),
              el(
                'div',
                { style: { minWidth: '0' } },
                el('a', { href: `product-form.html?id=${encodeURIComponent(p.id)}`, className: 'text-sm text-link', style: { fontWeight: '600' } }, p.name),
                el('div', { className: 'font-mono text-xs text-muted' }, p.sku)
              )
            )
          ),
          el('td', { className: 'text-secondary' }, p.categoryName),
          el('td', { className: 'col-num' }, formatNaira(p.priceKobo)),
          el('td', {}, stockBadge),
          el('td', {}, el('span', { className: `badge ${STATUS_BADGE[p.status] || 'badge--neutral'}` }, p.status)),
          el(
            'td',
            {},
            el(
              'div',
              { className: 'table-actions' },
              el('a', { href: `product-form.html?id=${encodeURIComponent(p.id)}`, className: 'btn btn--secondary btn--sm' }, 'Edit'),
              el(
                'button',
                {
                  type: 'button',
                  className: 'btn btn--ghost btn--sm',
                  onClick: async () => {
                    const nextStatus = p.status === 'active' ? 'draft' : 'active';
                    await adminService.updateProduct(p.id, { status: nextStatus });
                    showToast(`Status set to ${nextStatus}.`, 'success');
                    renderTable();
                  },
                },
                p.status === 'active' ? 'Set Draft' : 'Publish'
              ),
              el(
                'button',
                {
                  type: 'button',
                  className: 'btn btn--ghost btn--sm',
                  'aria-label': `Delete ${p.name}`,
                  style: { color: 'var(--color-danger)' },
                  onClick: async () => {
                    const yes = await confirmDialog({
                      title: 'Delete product?',
                      message: `Permanently remove "${p.name}" from mock catalog?`,
                      confirmLabel: 'Delete',
                    });
                    if (yes) {
                      await adminService.deleteProduct(p.id);
                      showToast('Product deleted.', 'info');
                      renderTable();
                    }
                  },
                },
                icon('trash', { size: 15 })
              )
            )
          )
        );
      })
    )
  );

  replaceContent(tableMount, el('div', { className: 'table-scroll' }, table));
  const pag = createPagination({
    page,
    totalPages,
    total,
    pageSize,
    onPageChange: (next) => { state.page = next; renderTable(); },
  });
  if (pag && paginationMount) paginationMount.appendChild(pag);
}

async function boot() {
  initAdminShell({
    activeSection: 'products',
    pageTitle: 'Products',
    headerActions: el('a', { href: 'product-form.html', className: 'btn btn--primary btn--sm' }, icon('plus', { size: 15 }), 'Add Product'),
  });

  const toolbar = document.getElementById('admin-products-toolbar');
  const catRes = await adminService.listCategories();
  const categories = catRes.ok ? catRes.data : [];

  const searchInput = el('input', { id: 'ap-search', type: 'search', className: 'input', placeholder: 'Search name, SKU, or category…' });
  const catSelect = el(
    'select',
    { id: 'ap-cat', className: 'select' },
    el('option', { value: '' }, 'All Categories'),
    categories.map((c) => el('option', { value: c.id }, c.name))
  );
  const statusSelect = el(
    'select',
    { id: 'ap-status', className: 'select' },
    el('option', { value: '' }, 'All Statuses'),
    el('option', { value: 'active' }, 'Active'),
    el('option', { value: 'draft' }, 'Draft'),
    el('option', { value: 'archived' }, 'Archived')
  );
  const stockSelect = el(
    'select',
    { id: 'ap-stock', className: 'select' },
    el('option', { value: '' }, 'All Stock Levels'),
    el('option', { value: 'in_stock' }, 'Healthy Stock'),
    el('option', { value: 'low_stock' }, 'Low Stock'),
    el('option', { value: 'out_of_stock' }, 'Out of Stock')
  );

  searchInput.addEventListener('input', debounce(() => { state.search = searchInput.value; state.page = 1; renderTable(); }, 200));
  catSelect.addEventListener('change', () => { state.categoryId = catSelect.value; state.page = 1; renderTable(); });
  statusSelect.addEventListener('change', () => { state.status = statusSelect.value; state.page = 1; renderTable(); });
  stockSelect.addEventListener('change', () => { state.stock = stockSelect.value; state.page = 1; renderTable(); });

  replaceContent(
    toolbar,
    el('div', { className: 'field field--search' }, el('label', { for: 'ap-search', className: 'field__label' }, 'Search'), searchInput),
    el('div', { className: 'field' }, el('label', { for: 'ap-cat', className: 'field__label' }, 'Category'), catSelect),
    el('div', { className: 'field' }, el('label', { for: 'ap-status', className: 'field__label' }, 'Status'), statusSelect),
    el('div', { className: 'field' }, el('label', { for: 'ap-stock', className: 'field__label' }, 'Stock'), stockSelect)
  );

  await renderTable();
}

boot();
