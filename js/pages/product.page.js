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
import { el, replaceContent, formatNaira, formatOptions, resolveAssetUrl, responsiveImageSrcSet, imageErrorHandler, imageOrFallback } from '../core/dom.js';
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
  const images = product.images || [];
  if (images.length === 0) {
    const element = el('div', { className: 'pdp-gallery' }, el('div', { className: 'pdp-gallery__main' }, imageOrFallback('', product.name)));
    return { element, showImage: () => {} };
  }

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
    // Both, because a browser prefers the srcset and would keep showing the first image.
    mainImg.srcset = responsiveImageSrcSet(images[activeIdx].url, [640, 1000, 1400]);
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

  const element = el(
    'div',
    { className: 'pdp-gallery' },
    el('div', { className: 'pdp-gallery__main' }, mainImg),
    thumbsRow
  );
  const showImage = (id) => {
    const index = images.findIndex((image) => image.id === id);
    if (index >= 0) selectImage(index);
  };
  return { element, showImage };
}

/** Buttons for each size, colour and so on. Calls `onChange` with the chosen values. */
function createOptionPicker(product, onChange) {
  const chosen = {};
  const buttons = [];
  /** Whether any variant has this value together with what is chosen for the other options. */
  const isOffered = (name, value) =>
    product.variants.some((v) => v.options[name] === value && Object.entries(chosen).every(([n, c]) => n === name || v.options[n] === c));

  const sync = () => {
    for (const { button, name, value } of buttons) {
      button.setAttribute('aria-pressed', String(chosen[name] === value));
      button.disabled = !isOffered(name, value);
    }
  };

  const picker = product.options.map((option) =>
    el(
      'div',
      { className: 'pdp-option', role: 'group', 'aria-label': option.name },
      el('span', { className: 'field__label' }, option.name),
      el(
        'div',
        { className: 'pdp-option__values' },
        option.values.map((value) => {
          const button = el(
            'button',
            {
              type: 'button',
              className: 'pdp-option__value',
              onClick: () => {
                // A second click takes the choice back, which makes other combinations available again.
                if (chosen[option.name] === value) delete chosen[option.name];
                else chosen[option.name] = value;
                sync();
                onChange({ ...chosen });
              },
            },
            value
          );
          buttons.push({ button, name: option.name, value });
          return button;
        })
      )
    )
  );
  sync();
  return picker;
}

function renderInfo(product, { showImage }) {
  const options = product.options || [];
  // The mock has no variants: there the product itself is what is bought.
  const variants = product.variants || [{ ...product, options: {} }];
  let variant = options.length === 0 ? variants[0] : null;
  let missing = options.map((o) => o.name);
  let qty = 1;
  let isSending = false;

  const skuEl = el('span', { className: 'text-xs text-muted font-mono' });
  const pricingEl = el('div', { className: 'pdp-pricing', 'aria-live': 'polite' });
  const stockEl = el('div', { 'aria-live': 'polite' });
  const qtyVal = el('span', { className: 'qty-stepper__value', 'aria-live': 'polite' }, '1');
  const decBtn = el('button', { type: 'button', className: 'qty-stepper__btn', 'aria-label': 'Decrease quantity' }, '−');
  const incBtn = el('button', { type: 'button', className: 'qty-stepper__btn', 'aria-label': 'Increase quantity' }, '+');
  const addBtn = el('button', { type: 'button', className: 'btn btn--primary btn--lg' });

  const sync = () => {
    const shown = variant || product;
    const stock = shown.stockQty;
    const isOut = stock <= 0;
    // A cart holds at most 999 of one item.
    const maxQty = variant ? Math.min(999, stock) : 1;
    qty = Math.max(1, Math.min(qty, maxQty));

    skuEl.textContent = variant ? `SKU: ${variant.sku}` : '';
    const isRange = !variant && product.priceVaries;
    const hasDiscount = !isRange && typeof shown.compareAtPriceKobo === 'number' && shown.compareAtPriceKobo > shown.priceKobo;
    replaceContent(
      pricingEl,
      el('span', { className: 'pdp-price' }, `${isRange ? 'From ' : ''}${formatNaira(shown.priceKobo)}`),
      hasDiscount ? el('span', { className: 'pdp-compare' }, formatNaira(shown.compareAtPriceKobo)) : null,
      hasDiscount
        ? el('span', { className: 'badge badge--accent' }, `Save ${Math.round(((shown.compareAtPriceKobo - shown.priceKobo) / shown.compareAtPriceKobo) * 100)}%`)
        : null
    );

    let badge;
    if (isOut) badge = el('span', { className: 'badge badge--danger' }, 'Out of Stock');
    else if (!variant) badge = el('span', { className: 'badge badge--success' }, 'In Stock');
    else if (stock <= variant.lowStockThreshold) badge = el('span', { className: 'badge badge--warning' }, `Low Stock — Only ${stock} left`);
    else badge = el('span', { className: 'badge badge--success' }, `In Stock (${stock} available)`);
    replaceContent(stockEl, badge);

    qtyVal.textContent = String(qty);
    decBtn.disabled = !variant || isOut || qty <= 1;
    incBtn.disabled = !variant || isOut || qty >= maxQty;
    addBtn.disabled = !variant || isOut || isSending;
    if (isOut) replaceContent(addBtn, 'Out of Stock');
    else if (!variant) replaceContent(addBtn, `Choose ${missing.join(' and ')}`);
    else replaceContent(addBtn, icon('cart', { size: 18 }), 'Add to Cart');
  };

  decBtn.addEventListener('click', () => { qty -= 1; sync(); });
  incBtn.addEventListener('click', () => { qty += 1; sync(); });
  addBtn.addEventListener('click', async () => {
    const [bought, quantity] = [variant, qty];
    isSending = true;
    addBtn.classList.add('is-loading');
    sync();
    const res = await cartService.addItem(bought.id, quantity);
    isSending = false;
    addBtn.classList.remove('is-loading');
    sync();
    const name = [product.name, formatOptions(bought.options)].filter(Boolean).join(', ');
    if (res.ok) showToast(`Added ${quantity} × "${name}" to your cart.`, 'success');
    else showToast(res.error?.message || 'Could not add item.', 'error');
  });

  const picker = options.length === 0 ? null : createOptionPicker(product, (chosen) => {
    missing = options.map((o) => o.name).filter((name) => !(name in chosen));
    variant = missing.length === 0 ? variants.find((v) => options.every((o) => v.options[o.name] === chosen[o.name])) || null : null;
    if (variant?.imageId) showImage(variant.imageId);
    sync();
  });
  sync();

  return el(
    'div',
    { className: 'pdp-info' },
    el(
      'div',
      { className: 'stack', style: { '--stack-gap': '0.5rem' } },
      el('a', { href: `./shop.html?category=${encodeURIComponent(product.categorySlug)}`, className: 'eyebrow' }, product.categoryName),
      el('h1', {}, product.name),
      skuEl
    ),
    pricingEl,
    stockEl,
    product.shortDescription ? el('p', { className: 'text-secondary' }, product.shortDescription) : null,
    picker,
    el(
      'div',
      { className: 'pdp-buy-row' },
      el('div', { className: 'qty-stepper', role: 'group', 'aria-label': 'Quantity selector' }, decBtn, qtyVal, incBtn),
      addBtn
    ),
    el(
      'div',
      { className: 'pdp-promises' },
      el('div', { className: 'pdp-promise-item' }, icon('truck', { size: 18 }), el('span', {}, 'The delivery fee depends on your area and is shown at checkout.')),
      el('div', { className: 'pdp-promise-item' }, icon('shield', { size: 18 }), el('span', {}, 'Product prices include VAT. Price and stock are checked again when you order.')),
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
      res.error?.code === 'NOT_FOUND'
        ? createEmptyState({
            iconName: 'package',
            title: 'Product not found',
            message: 'This product may have been removed or the link may be incorrect.',
            actionLabel: 'Browse Shop',
            actionHref: './shop.html',
          })
        : createErrorState({ message: res.error?.message, onRetry: () => window.location.reload() })
    );
    return;
  }

  const product = res.data;
  document.title = `${product.name} — Veyora`;
  renderBreadcrumbs(product);
  const gallery = renderGallery(product);
  replaceContent(main, el('div', { className: 'pdp-grid' }, gallery.element, renderInfo(product, gallery)));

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
