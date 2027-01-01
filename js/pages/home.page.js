/**
 * Homepage Controller
 * Hydrates shared header/footer, categories, featured products, and recently added products.
 */

import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { createProductCard } from '../components/product-card.js';
import { createProductSkeletonGrid, createErrorState, createEmptyState } from '../components/states.js';
import { icon } from '../components/icons.js';
import { createCarousel, initPromises, initReveals } from '../components/home-motion.js';
import { catalogService } from '../services/catalog.service.js';
import { el, replaceContent, formatNaira, resolveAssetUrl, responsiveImageSrcSet } from '../core/dom.js';

function renderIcons() {
  document.querySelectorAll('.lp-arrow').forEach((node) => replaceContent(node, icon('arrowRight', { size: 18 })));
  replaceContent(document.getElementById('home-pay-icon'), icon('package', { size: 24 }));
  replaceContent(document.getElementById('home-badge-icon'), icon('shield', { size: 22 }));
}

/** A number is shown only once it is known, and never as zero. */
function showStat(id, value) {
  const node = document.getElementById(id);
  if (!node || !(value > 0)) return;
  node.querySelector('strong').textContent = String(value);
  node.hidden = false;
}

function createCategoryRow(category, index) {
  const count = category.productCount;
  return el(
    'li',
    { 'data-rise': '', style: { transitionDelay: `${Math.min(index, 5) * 70}ms` } },
    el(
      'a',
      { href: `./shop.html?category=${encodeURIComponent(category.slug)}`, className: 'lp-row' },
      el('span', { className: 'lp-row__n', 'aria-hidden': 'true' }, String(index + 1).padStart(2, '0')),
      category.imageUrl
        ? el('img', {
            src: resolveAssetUrl(category.imageUrl, './'),
            srcset: responsiveImageSrcSet(category.imageUrl, [160, 320]),
            sizes: '64px',
            alt: '',
            className: 'lp-row__img',
            width: 64,
            height: 64,
            loading: 'lazy',
            onError: (event) => event.currentTarget.remove(),
          })
        : null,
      el(
        'span',
        { className: 'lp-row__text' },
        el('span', { className: 'lp-row__name' }, category.name),
        typeof count === 'number' ? el('span', { className: 'lp-row__count' }, `${count} ${count === 1 ? 'item' : 'items'}`) : null
      ),
      el('span', { className: 'lp-row__go', 'aria-hidden': 'true' }, icon('arrowRight', { size: 18 }))
    )
  );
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
  replaceContent(container, el('ul', {}, res.data.map(createCategoryRow)));
  showStat('stat-categories', res.data.length);
  initReveals(container);
}

/** Up to three featured products in the hero. Without any, the hero simply has one card fewer. */
function renderPicks(products) {
  const mount = document.getElementById('home-picks');
  const picks = products.filter((product) => product.images?.[0]?.url).slice(0, 3);
  if (!mount || picks.length === 0) return;

  const slides = picks.map((product) =>
    el(
      'a',
      { href: `./product.html?slug=${encodeURIComponent(product.slug)}`, className: 'lp-pick lp-glass' },
      el('img', {
        src: resolveAssetUrl(product.images[0].url, './'),
        srcset: responsiveImageSrcSet(product.images[0].url, [160, 320]),
        sizes: '64px',
        alt: '',
        width: 64,
        height: 64,
        onError: (event) => event.currentTarget.remove(),
      }),
      el(
        'span',
        { className: 'lp-pick__text' },
        el('span', {}, product.categoryName),
        el('span', { className: 'lp-pick__name' }, product.name),
        el('span', { className: 'lp-pick__price' }, `${product.priceVaries ? 'From ' : ''}${formatNaira(product.priceKobo)}`)
      )
    )
  );
  const carousel = createCarousel(slides, { labels: picks.map((product) => product.name), name: 'featured products', interval: 4500, root: mount });
  replaceContent(
    mount,
    el('div', { className: 'lp-picks__stack' }, slides),
    slides.length > 1
      ? el('div', { className: 'lp-picks__bar' }, el('div', { className: 'lp-dots lp-dots--light' }, carousel.dots), carousel.pauseButton)
      : null
  );
  mount.hidden = false;
}

async function loadProductSection({ containerId, query, emptyTitle, onLoaded }) {
  const container = document.getElementById(containerId);
  if (!container) return;

  replaceContent(container, createProductSkeletonGrid(4));
  const res = await catalogService.listProducts(query);

  if (!res.ok) {
    replaceContent(
      container,
      createErrorState({
        message: res.error?.message,
        onRetry: () => loadProductSection({ containerId, query, emptyTitle, onLoaded }),
      })
    );
    return;
  }

  onLoaded?.(res.data);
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
  renderIcons();
  initPromises(document.getElementById('home-promise'));
  initReveals();
  await Promise.all([
    initHeader({ activePage: 'home' }),
    initFooter(),
    loadCategories(),
    loadProductSection({
      containerId: 'home-featured-grid',
      query: { featured: true, pageSize: 4 },
      emptyTitle: 'No featured products right now',
      onLoaded: (data) => renderPicks(data.items),
    }),
    loadProductSection({
      containerId: 'home-recent-grid',
      query: { sort: 'newest', pageSize: 4 },
      emptyTitle: 'No recent arrivals yet',
      onLoaded: (data) => showStat('stat-products', data.total),
    }),
  ]);
}

boot();
