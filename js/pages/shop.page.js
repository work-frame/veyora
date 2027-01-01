/**
 * Full Shop Catalogue Controller
 * URL-synced search, category list, price range (₦), in-stock filter, sort,
 * pagination, active chips, desktop sidebar & responsive mobile filter drawer.
 */

import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { createProductCard } from '../components/product-card.js';
import { createPagination } from '../components/pagination.js';
import { createProductSkeletonGrid, createEmptyState, createErrorState } from '../components/states.js';
import { openDrawer } from '../components/drawer.js';
import { icon } from '../components/icons.js';
import { catalogService } from '../services/catalog.service.js';
import { el, replaceContent, formatNaira, debounce } from '../core/dom.js';
import { emit } from '../core/events.js';
import { getQueryParam, buildUrl } from '../core/url.js';

const state = {
  search: getQueryParam('q', ''),
  categorySlug: getQueryParam('category', ''),
  minNaira: getQueryParam('min', ''),
  maxNaira: getQueryParam('max', ''),
  inStockOnly: getQueryParam('inStock', '') === '1',
  sort: getQueryParam('sort', 'featured'),
  page: Math.max(1, Number(getQueryParam('page', '1')) || 1),
  pageSize: 8,
};

let categories = [];
let activeDrawer = null;
let latestRequest = 0;

function parseNairaToKobo(raw) {
  if (raw === '' || raw === null || raw === undefined) return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

function syncUrl() {
  const nextUrl = buildUrl('./shop.html', {
    q: state.search,
    category: state.categorySlug,
    min: state.minNaira,
    max: state.maxNaira,
    inStock: state.inStockOnly ? '1' : '',
    sort: state.sort !== 'featured' ? state.sort : '',
    page: state.page > 1 ? state.page : '',
  });
  window.history.replaceState(null, '', nextUrl);
  emit('shop:filtered'); // The header marks the category or the new arrivals.
}

function buildFilterContent({ isDrawer = false } = {}) {
  const searchInput = el('input', {
    type: 'search',
    className: 'input',
    placeholder: 'Search products…',
    value: state.search,
    'aria-label': 'Filter by keyword',
  });

  const applySearch = debounce(() => {
    state.search = searchInput.value.trim();
    state.page = 1;
    renderAll();
  }, 250);

  if (!isDrawer) {
    searchInput.addEventListener('input', applySearch);
  }

  const totalProducts = categories.reduce((sum, c) => sum + (c.productCount || 0), 0);

  const catList = el(
    'div',
    { className: 'filter-cat-list' },
    el(
      'button',
      {
        type: 'button',
        className: 'filter-cat-btn',
        'aria-pressed': state.categorySlug === '' ? 'true' : 'false',
        onClick: () => {
          state.categorySlug = '';
          state.page = 1;
          activeDrawer?.close();
          renderAll();
        },
      },
      el('span', {}, 'All Categories'),
      el('span', { className: 'filter-cat-btn__count' }, String(totalProducts))
    ),
    categories.map((cat) =>
      el(
        'button',
        {
          type: 'button',
          className: 'filter-cat-btn',
          'aria-pressed': state.categorySlug === cat.slug ? 'true' : 'false',
          onClick: () => {
            state.categorySlug = cat.slug;
            state.page = 1;
            activeDrawer?.close();
            renderAll();
          },
        },
        el('span', {}, cat.name),
        el('span', { className: 'filter-cat-btn__count' }, String(cat.productCount || 0))
      )
    )
  );

  const minInput = el('input', {
    type: 'number',
    min: '0',
    step: '500',
    className: 'input',
    placeholder: 'Min ₦',
    value: state.minNaira,
    'aria-label': 'Minimum price in Naira',
  });

  const maxInput = el('input', {
    type: 'number',
    min: '0',
    step: '500',
    className: 'input',
    placeholder: 'Max ₦',
    value: state.maxNaira,
    'aria-label': 'Maximum price in Naira',
  });

  const stockCheckbox = el('input', {
    type: 'checkbox',
    checked: state.inStockOnly,
    onChange: () => {
      if (!isDrawer) {
        state.inStockOnly = stockCheckbox.checked;
        state.page = 1;
        renderAll();
      }
    },
  });

  const applyFilters = () => {
    state.search = searchInput.value.trim();
    state.minNaira = minInput.value.trim();
    state.maxNaira = maxInput.value.trim();
    state.inStockOnly = stockCheckbox.checked;
    state.page = 1;
    activeDrawer?.close();
    renderAll();
  };

  const resetFilters = () => {
    state.search = '';
    state.categorySlug = '';
    state.minNaira = '';
    state.maxNaira = '';
    state.inStockOnly = false;
    state.sort = 'featured';
    state.page = 1;
    activeDrawer?.close();
    renderAll();
  };

  return el(
    'div',
    {},
    el('div', { className: 'filter-group' }, el('div', { className: 'filter-group__title' }, 'Keyword'), searchInput),
    el('div', { className: 'filter-group' }, el('div', { className: 'filter-group__title' }, 'Categories'), catList),
    el(
      'div',
      { className: 'filter-group' },
      el('div', { className: 'filter-group__title' }, 'Price Range (₦)'),
      el('div', { className: 'price-range-row' }, minInput, maxInput),
      el(
        'button',
        { type: 'button', className: 'btn btn--soft btn--sm btn--block', onClick: applyFilters },
        isDrawer ? 'Apply Filters' : 'Apply Price'
      )
    ),
    el(
      'div',
      { className: 'filter-group' },
      el('div', { className: 'filter-group__title' }, 'Availability'),
      el('label', { className: 'checkbox' }, stockCheckbox, el('span', {}, 'In stock only'))
    ),
    el('button', { type: 'button', className: 'btn btn--ghost btn--sm btn--block', onClick: resetFilters }, 'Clear All Filters')
  );
}

function renderActiveChips() {
  const chipsEl = document.getElementById('shop-filter-chips');
  if (!chipsEl) return;

  const chips = [];
  const makeChip = (label, onRemove) =>
    el(
      'span',
      { className: 'filter-chip' },
      el('span', {}, label),
      el(
        'button',
        {
          type: 'button',
          className: 'filter-chip__remove',
          'aria-label': `Remove filter ${label}`,
          onClick: () => {
            onRemove();
            state.page = 1;
            renderAll();
          },
        },
        icon('close', { size: 12 })
      )
    );

  if (state.search) chips.push(makeChip(`"${state.search}"`, () => { state.search = ''; }));
  if (state.categorySlug) {
    const cat = categories.find((c) => c.slug === state.categorySlug);
    chips.push(makeChip(cat ? cat.name : state.categorySlug, () => { state.categorySlug = ''; }));
  }
  if (state.minNaira) chips.push(makeChip(`Min ${formatNaira(parseNairaToKobo(state.minNaira))}`, () => { state.minNaira = ''; }));
  if (state.maxNaira) chips.push(makeChip(`Max ${formatNaira(parseNairaToKobo(state.maxNaira))}`, () => { state.maxNaira = ''; }));
  if (state.inStockOnly) chips.push(makeChip('In stock only', () => { state.inStockOnly = false; }));

  if (chips.length === 0) {
    chipsEl.hidden = true;
    replaceContent(chipsEl);
    return;
  }

  chipsEl.hidden = false;
  replaceContent(
    chipsEl,
    chips,
    el(
      'button',
      {
        type: 'button',
        className: 'text-link text-xs',
        onClick: () => {
          state.search = '';
          state.categorySlug = '';
          state.minNaira = '';
          state.maxNaira = '';
          state.inStockOnly = false;
          state.page = 1;
          renderAll();
        },
      },
      'Clear all'
    )
  );
}

async function renderResults() {
  const resultsEl = document.getElementById('shop-results');
  const countEl = document.getElementById('shop-result-count');
  const toolbarStatus = document.getElementById('shop-toolbar-status');
  const paginationEl = document.getElementById('shop-pagination');
  const titleEl = document.getElementById('shop-page-title');
  const crumbEl = document.getElementById('shop-breadcrumb-current');
  const sortSelect = document.getElementById('shop-sort-select');
  if (!resultsEl) return;

  if (sortSelect) sortSelect.value = state.sort;
  syncUrl();

  const activeCat = categories.find((c) => c.slug === state.categorySlug);
  if (titleEl) titleEl.textContent = activeCat ? activeCat.name : 'Shop All Products';
  if (crumbEl) crumbEl.textContent = activeCat ? activeCat.name : 'Shop';

  replaceContent(resultsEl, createProductSkeletonGrid(4));
  replaceContent(paginationEl);

  const request = (latestRequest += 1);
  const res = await catalogService.listProducts({
    search: state.search,
    categorySlug: state.categorySlug,
    minPriceKobo: parseNairaToKobo(state.minNaira),
    maxPriceKobo: parseNairaToKobo(state.maxNaira),
    inStockOnly: state.inStockOnly,
    sort: state.sort,
    page: state.page,
    pageSize: state.pageSize,
  });
  if (request !== latestRequest) return; // An answer to an earlier filter must not replace a newer one.

  if (!res.ok) {
    replaceContent(resultsEl, createErrorState({ message: res.error?.message, onRetry: renderResults }));
    return;
  }

  const { items, total, page, totalPages, pageSize } = res.data;
  const label = `${total} ${total === 1 ? 'product' : 'products'} found`;
  if (countEl) countEl.textContent = activeCat?.description ? `${activeCat.description} · ${label}` : label;
  if (toolbarStatus) toolbarStatus.textContent = label;

  if (items.length === 0) {
    replaceContent(
      resultsEl,
      createEmptyState({
        iconName: 'search',
        title: 'No matching products',
        message: 'Try broadening your price range, clearing the search term, or choosing another category.',
        actionLabel: 'Reset All Filters',
        onAction: () => {
          state.search = '';
          state.categorySlug = '';
          state.minNaira = '';
          state.maxNaira = '';
          state.inStockOnly = false;
          state.sort = 'featured';
          state.page = 1;
          renderAll();
        },
      })
    );
    return;
  }

  replaceContent(resultsEl, el('div', { className: 'product-grid' }, items.map((p) => createProductCard(p))));
  const pagination = createPagination({
    page,
    totalPages,
    total,
    pageSize,
    onPageChange: (nextPage) => {
      state.page = nextPage;
      renderResults();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
  });
  if (pagination && paginationEl) paginationEl.appendChild(pagination);
}

function renderAll() {
  const sidebar = document.getElementById('shop-sidebar');
  if (sidebar) replaceContent(sidebar, buildFilterContent({ isDrawer: false }));
  renderActiveChips();
  renderResults();
}

async function boot() {
  await Promise.all([initHeader({ activePage: 'shop' }), initFooter()]);
  const catRes = await catalogService.listCategories();
  categories = catRes.ok ? catRes.data : [];

  const filterBtn = document.getElementById('shop-open-filters-btn');
  if (filterBtn) {
    replaceContent(filterBtn, icon('grid', { size: 15 }), 'Filters');
    filterBtn.addEventListener('click', () => {
      activeDrawer = openDrawer({
        title: 'Filter Products',
        side: 'left',
        content: buildFilterContent({ isDrawer: true }),
      });
    });
  }

  document.getElementById('shop-sort-select')?.addEventListener('change', (event) => {
    state.sort = event.target.value;
    state.page = 1;
    renderResults();
  });

  renderAll();
}

boot();
