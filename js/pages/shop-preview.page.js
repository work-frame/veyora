/**
 * Shop Foundation Controller (Phase 1 Basic Preview)
 * Demonstrates URL-synced search, category filter, sort, pagination, and states.
 * Full filter sidebar/drawer & price range filters will be completed in Phase 2.
 */

import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { createProductCard } from '../components/product-card.js';
import { createPagination } from '../components/pagination.js';
import { createProductSkeletonGrid, createEmptyState, createErrorState } from '../components/states.js';
import { catalogService } from '../services/catalog.service.js';
import { el, replaceContent, debounce } from '../core/dom.js';
import { getQueryParam, buildUrl } from '../core/url.js';

const state = {
  search: getQueryParam('q', ''),
  categorySlug: getQueryParam('category', ''),
  sort: getQueryParam('sort', 'featured'),
  page: Math.max(1, Number(getQueryParam('page', '1')) || 1),
  pageSize: 8,
};

function syncUrl() {
  const nextUrl = buildUrl('./shop.html', {
    q: state.search,
    category: state.categorySlug,
    sort: state.sort !== 'featured' ? state.sort : '',
    page: state.page > 1 ? state.page : '',
  });
  window.history.replaceState(null, '', nextUrl);
}

async function renderCatalog() {
  const mount = document.getElementById('shop-results');
  const countEl = document.getElementById('shop-result-count');
  const paginationMount = document.getElementById('shop-pagination');
  if (!mount) return;

  syncUrl();
  replaceContent(mount, createProductSkeletonGrid(4));
  replaceContent(paginationMount);

  const res = await catalogService.listProducts({
    search: state.search,
    categorySlug: state.categorySlug,
    sort: state.sort,
    page: state.page,
    pageSize: state.pageSize,
  });

  if (!res.ok) {
    if (countEl) countEl.textContent = '';
    replaceContent(mount, createErrorState({ message: res.error?.message, onRetry: renderCatalog }));
    return;
  }

  const { items, total, page, totalPages, pageSize } = res.data;
  if (countEl) {
    countEl.textContent = `${total} ${total === 1 ? 'product' : 'products'} (mock preview)`;
  }

  if (items.length === 0) {
    replaceContent(
      mount,
      createEmptyState({
        iconName: 'search',
        title: 'No matching products',
        message: 'Try clearing your search or choosing another category.',
        actionLabel: 'Reset Filters',
        onAction: () => {
          state.search = '';
          state.categorySlug = '';
          state.sort = 'featured';
          state.page = 1;
          syncControls();
          renderCatalog();
        },
      })
    );
    return;
  }

  replaceContent(mount, el('div', { className: 'product-grid' }, items.map((p) => createProductCard(p))));
  const pagination = createPagination({
    page,
    totalPages,
    total,
    pageSize,
    onPageChange: (nextPage) => {
      state.page = nextPage;
      renderCatalog();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
  });
  if (pagination && paginationMount) {
    paginationMount.appendChild(pagination);
  }
}

function syncControls() {
  const searchInput = document.getElementById('shop-filter-search');
  const categorySelect = document.getElementById('shop-filter-category');
  const sortSelect = document.getElementById('shop-filter-sort');
  if (searchInput) searchInput.value = state.search;
  if (categorySelect) categorySelect.value = state.categorySlug;
  if (sortSelect) sortSelect.value = state.sort;
}

async function boot() {
  await Promise.all([initHeader({ activePage: 'shop' }), initFooter()]);

  const catRes = await catalogService.listCategories();
  const categorySelect = document.getElementById('shop-filter-category');
  if (categorySelect && catRes.ok) {
    for (const cat of catRes.data) {
      categorySelect.appendChild(el('option', { value: cat.slug }, cat.name));
    }
  }

  syncControls();

  const searchInput = document.getElementById('shop-filter-search');
  searchInput?.addEventListener(
    'input',
    debounce(() => {
      state.search = searchInput.value.trim();
      state.page = 1;
      renderCatalog();
    }, 250)
  );

  categorySelect?.addEventListener('change', () => {
    state.categorySlug = categorySelect.value;
    state.page = 1;
    renderCatalog();
  });

  const sortSelect = document.getElementById('shop-filter-sort');
  sortSelect?.addEventListener('change', () => {
    state.sort = sortSelect.value;
    state.page = 1;
    renderCatalog();
  });

  await renderCatalog();
}

boot();
