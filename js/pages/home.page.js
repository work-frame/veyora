/**
 * Homepage Controller (Phase 1 Foundation)
 * Hydrates shared header/footer, categories, featured products, and recently added products.
 */

import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { createCategoryCard } from '../components/category-card.js';
import { createProductCard } from '../components/product-card.js';
import { createProductSkeletonGrid, createErrorState, createEmptyState } from '../components/states.js';
import { icon } from '../components/icons.js';
import { catalogService } from '../services/catalog.service.js';
import { el, replaceContent } from '../core/dom.js';

function renderTrustStripIcons() {
  const map = [
    ['trust-icon-delivery', 'truck'],
    ['trust-icon-security', 'shield'],
    ['trust-icon-quality', 'checkCircle'],
    ['trust-icon-support', 'headphones'],
  ];
  for (const [id, name] of map) {
    const node = document.getElementById(id);
    if (node) replaceContent(node, icon(name, { size: 20 }));
  }
}

async function loadCategories() {
  const container = document.getElementById('home-categories-grid');
  if (!container) return;

  const res = await catalogService.listCategories();
  if (!res.ok) {
    replaceContent(container, createErrorState({ message: res.error?.message, onRetry: loadCategories }));
    return;
  }
  if (res.data.length === 0) {
    replaceContent(container, createEmptyState({ title: 'No categories available yet' }));
    return;
  }
  replaceContent(
    container,
    el('div', { className: 'category-grid' }, res.data.map((cat) => createCategoryCard(cat)))
  );
}

async function loadProductSection({ containerId, query, emptyTitle }) {
  const container = document.getElementById(containerId);
  if (!container) return;

  replaceContent(container, createProductSkeletonGrid(4));
  const res = await catalogService.listProducts(query);

  if (!res.ok) {
    replaceContent(
      container,
      createErrorState({
        message: res.error?.message,
        onRetry: () => loadProductSection({ containerId, query, emptyTitle }),
      })
    );
    return;
  }

  if (res.data.items.length === 0) {
    replaceContent(container, createEmptyState({ title: emptyTitle }));
    return;
  }

  replaceContent(
    container,
    el('div', { className: 'product-grid' }, res.data.items.map((p) => createProductCard(p)))
  );
}

async function boot() {
  renderTrustStripIcons();
  await Promise.all([
    initHeader({ activePage: 'home' }),
    initFooter(),
    loadCategories(),
    loadProductSection({
      containerId: 'home-featured-grid',
      query: { featured: true, pageSize: 4 },
      emptyTitle: 'No featured products right now',
    }),
    loadProductSection({
      containerId: 'home-recent-grid',
      query: { sort: 'newest', pageSize: 4 },
      emptyTitle: 'No recent arrivals yet',
    }),
  ]);
}

boot();
