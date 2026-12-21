/**
 * Product Details Page (PDP) Controller
 */

import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { createProductCard } from '../components/product-card.js';
import { createEmptyState, createErrorState } from '../components/states.js';
import { showToast } from '../components/toast.js';
import { icon } from '../components/icons.js';
import { catalogService } from '../services/catalog.service.js';
import { cartService } from '../services/cart.service.js';
import { el, replaceContent, formatNaira, resolveAssetUrl, responsiveImageSrcSet, imageErrorHandler } from '../core/dom.js';
import { getQueryParam } from '../core/url.js';

function renderBreadcrumbs(product) {
  const mount = document.getElementById('pdp-breadcrumbs');
  if (!mount) return;
  replaceContent(
    mount,
    el(
      'nav',
      { className: 'breadcrumbs', 'aria-label': 'Breadcrumb' },
      el(
        'ol',
        {},
        el('li', {}, el('a', { href: './index.html' }, 'Home')),
        el('li', { 'aria-hidden': 'true' }, '/'),
        el('li', {}, el('a', { href: './shop.html' }, 'Shop')),
        el('li', { 'aria-hidden': 'true' }, '/'),
        el('li', {}, el('a', { href: `./shop.html?category=${encodeURIComponent(product.categorySlug)}` }, product.categoryName)),
        el('li', { 'aria-hidden': 'true' }, '/'),
        el('li', { 'aria-current': 'page' }, product.name)
      )
    )
  );
}

function renderGallery(product) {
  const images = product.images?.length
    ? product.images
    : [{ id: 'fallback', url: 'https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=1000&q=82', alt: product.name }];

  let activeIdx = 0;

  const mainImg = el('img', {
    src: resolveAssetUrl(images[0].url),
    alt: images[0].alt || product.name,
    width: 560,
    height: 700,
    fetchpriority: 'high',
    srcset: responsiveImageSrcSet(images[0].url, [640, 1000, 1400]),
    sizes: '(max-width: 720px) 100vw, 55vw',
    onError: imageErrorHandler(`${product.name} image unavailable`),
  });

  const thumbButtons = [];
  const selectImage = (idx) => {
    activeIdx = (idx + images.length) % images.length;
    mainImg.src = resolveAssetUrl(images[activeIdx].url);
    mainImg.alt = images[activeIdx].alt || product.name;
    thumbButtons.forEach((btn, i) => btn.setAttribute('aria-pressed', i === activeIdx ? 'true' : 'false'));
  };

  const thumbsRow =
    images.length > 1
      ? el(
          'div',
          {
            className: 'pdp-thumbs',
            role: 'group',
            'aria-label': 'Product image gallery thumbnails',
            onKeydown: (event) => {
              if (event.key === 'ArrowRight') {
                selectImage(activeIdx + 1);
                thumbButtons[activeIdx].focus();
              } else if (event.key === 'ArrowLeft') {
                selectImage(activeIdx - 1);
                thumbButtons[activeIdx].focus();
              }
            },
          },
          images.map((img, i) => {
            const btn = el(
              'button',
              {
                type: 'button',
                className: 'pdp-thumb',
                'aria-pressed': i === 0 ? 'true' : 'false',
                'aria-label': `View image ${i + 1}`,
                onClick: () => selectImage(i),
              },
              el('img', {
                src: resolveAssetUrl(img.url),
                alt: '',
                width: 72,
                height: 90,
                srcset: responsiveImageSrcSet(img.url, [160, 320]),
                sizes: '72px',
                onError: imageErrorHandler(`${product.name} thumbnail unavailable`),
              })
            );
            thumbButtons.push(btn);
            return btn;
          })
        )
      : null;

  return el(
    'div',
    { className: 'pdp-gallery' },
    el('div', { className: 'pdp-gallery__main' }, mainImg),
    thumbsRow
  );
}

function renderInfo(product) {
  const isOut = product.stockQty <= 0;
  const isLow = !isOut && product.stockQty <= product.lowStockThreshold;
  const hasDiscount = typeof product.compareAtPriceKobo === 'number' && product.compareAtPriceKobo > product.priceKobo;

  const stockBadge = isOut
    ? el('span', { className: 'badge badge--danger' }, 'Out of Stock')
    : isLow
      ? el('span', { className: 'badge badge--warning' }, `Low Stock — Only ${product.stockQty} left`)
      : el('span', { className: 'badge badge--success' }, `In Stock (${product.stockQty} available)`);

  let qty = 1;
  const maxQty = Math.max(1, product.stockQty);
  const qtyVal = el('span', { className: 'qty-stepper__value', 'aria-live': 'polite' }, '1');
  const decBtn = el('button', { type: 'button', className: 'qty-stepper__btn', 'aria-label': 'Decrease quantity', disabled: true }, '−');
  const incBtn = el('button', { type: 'button', className: 'qty-stepper__btn', 'aria-label': 'Increase quantity', disabled: isOut || maxQty <= 1 }, '+');

  const syncStepper = () => {
    qtyVal.textContent = String(qty);
    decBtn.disabled = isOut || qty <= 1;
    incBtn.disabled = isOut || qty >= maxQty;
  };
  decBtn.addEventListener('click', () => { qty = Math.max(1, qty - 1); syncStepper(); });
  incBtn.addEventListener('click', () => { qty = Math.min(maxQty, qty + 1); syncStepper(); });

  const addBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn--primary btn--lg',
      disabled: isOut,
      onClick: async () => {
        addBtn.classList.add('is-loading');
        addBtn.disabled = true;
        const res = await cartService.addItem(product.id, qty);
        addBtn.classList.remove('is-loading');
        addBtn.disabled = isOut;
        if (res.ok) {
          showToast(`Added ${qty} × "${product.name}" to your cart.`, 'success');
        } else {
          showToast(res.error?.message || 'Could not add item.', 'error');
        }
      },
    },
    isOut ? 'Out of Stock' : [icon('cart', { size: 18 }), 'Add to Cart']
  );

  return el(
    'div',
    { className: 'pdp-info' },
    el(
      'div',
      { className: 'stack', style: { '--stack-gap': '0.5rem' } },
      el('a', { href: `./shop.html?category=${encodeURIComponent(product.categorySlug)}`, className: 'eyebrow' }, product.categoryName),
      el('h1', {}, product.name),
      el('span', { className: 'text-xs text-muted font-mono' }, `SKU: ${product.sku}`)
    ),
    el(
      'div',
      { className: 'pdp-pricing' },
      el('span', { className: 'pdp-price' }, formatNaira(product.priceKobo)),
      hasDiscount ? el('span', { className: 'pdp-compare' }, formatNaira(product.compareAtPriceKobo)) : null,
      hasDiscount
        ? el(
            'span',
            { className: 'badge badge--accent' },
            `Save ${Math.round(((product.compareAtPriceKobo - product.priceKobo) / product.compareAtPriceKobo) * 100)}%`
          )
        : null
    ),
    el('div', {}, stockBadge),
    el('p', { className: 'text-secondary' }, product.shortDescription),
    el(
      'div',
      { className: 'pdp-buy-row' },
      el('div', { className: 'qty-stepper', 'aria-label': 'Quantity selector' }, decBtn, qtyVal, incBtn),
      addBtn
    ),
    el(
      'div',
      { className: 'pdp-promises' },
      el('div', { className: 'pdp-promise-item' }, icon('truck', { size: 18 }), el('span', {}, 'Estimated delivery fee calculated by Nigerian state at checkout (final rates TBD).')),
      el('div', { className: 'pdp-promise-item' }, icon('shield', { size: 18 }), el('span', {}, 'Prices, inventory, and totals verified server-side once Supabase backend is connected.')),
      el('div', { className: 'pdp-promise-item' }, icon('checkCircle', { size: 18 }), el('span', {}, 'Questions about this item? ', el('a', { href: './contact.html', className: 'text-link' }, 'Contact support')))
    )
  );
}

async function boot() {
  await Promise.all([initHeader({ activePage: 'shop' }), initFooter()]);
  const slug = getQueryParam('slug', '');
  const main = document.getElementById('pdp-main');
  const detailsSection = document.getElementById('pdp-details-section');
  const relatedSection = document.getElementById('pdp-related-section');
  const relatedGrid = document.getElementById('pdp-related-grid');

  if (!slug) {
    replaceContent(
      main,
      createEmptyState({
        iconName: 'package',
        title: 'Product not specified',
        message: 'Choose a product from the catalog to view full details.',
        actionLabel: 'Browse Shop',
        actionHref: './shop.html',
      })
    );
    return;
  }

  const res = await catalogService.getProductBySlug(slug);
  if (!res.ok) {
    replaceContent(
      main,
      createErrorState({
        title: 'Product not found',
        message: 'This product may have been removed or the link may be incorrect.',
        onRetry: () => { window.location.href = './shop.html'; },
      })
    );
    return;
  }

  const product = res.data;
  document.title = `${product.name} — Veyora`;
  renderBreadcrumbs(product);
  replaceContent(main, el('div', { className: 'pdp-grid' }, renderGallery(product), renderInfo(product)));

  // Description & specs
  detailsSection.hidden = false;
  replaceContent(
    detailsSection,
    el(
      'div',
      { className: 'card pdp-specs' },
      el(
        'div',
        { className: 'stack', style: { '--stack-gap': '0.75rem' } },
        el('h2', { className: 'h3' }, 'Product Description'),
        el('p', { className: 'text-secondary' }, product.description || product.shortDescription)
      ),
      product.specs?.length
        ? el(
            'div',
            { className: 'stack', style: { '--stack-gap': '0.75rem' } },
            el('h2', { className: 'h3' }, 'Specifications'),
            el(
              'dl',
              { className: 'spec-list' },
              product.specs.map((spec) =>
                el('div', { className: 'spec-list__row' }, el('dt', {}, spec.label), el('dd', {}, spec.value))
              )
            )
          )
        : null
    )
  );

  // Related products
  const relRes = await catalogService.getRelatedProducts(product.id, product.categoryId, 4);
  if (relRes.ok && relRes.data.length > 0) {
    relatedSection.hidden = false;
    replaceContent(relatedGrid, el('div', { className: 'product-grid' }, relRes.data.map((p) => createProductCard(p))));
  }
}

boot();
