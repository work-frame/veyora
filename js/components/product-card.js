/**
 * Reusable Storefront Product Card Component
 */

import { el, formatNaira, resolveAssetUrl, responsiveImageSrcSet, imageErrorHandler } from '../core/dom.js';
import { cartService } from '../services/cart.service.js';
import { showToast } from './toast.js';
import { icon } from './icons.js';

/**
 * Create a product card DOM element.
 * @param {object} product
 * @param {object} [opts]
 * @param {string} [opts.basePath='./']
 */
export function createProductCard(product, { basePath = './' } = {}) {
  const primaryImage = product.images?.[0] || { url: '', alt: product.name };
  const productUrl = `${basePath}product.html?slug=${encodeURIComponent(product.slug)}`;
  const isOutOfStock = product.stockQty <= 0;
  const isLowStock = !isOutOfStock && product.stockQty <= product.lowStockThreshold;
  // Someone must choose a size or colour first, so the card leads to the product.
  const mustChoose = (product.options?.length || 0) > 0;
  const variantId = product.variants?.[0]?.id ?? product.id;
  const hasDiscount = !product.priceVaries && typeof product.compareAtPriceKobo === 'number' && product.compareAtPriceKobo > product.priceKobo;

  const badges = [];
  if (isOutOfStock) {
    badges.push(el('span', { className: 'badge badge--neutral' }, 'Out of Stock'));
  } else if (hasDiscount) {
    const pct = Math.round(((product.compareAtPriceKobo - product.priceKobo) / product.compareAtPriceKobo) * 100);
    badges.push(el('span', { className: 'badge badge--accent' }, `-${pct}%`));
  } else if (product.isNew) {
    badges.push(el('span', { className: 'badge badge--brand' }, 'New'));
  }
  if (isLowStock) {
    badges.push(el('span', { className: 'badge badge--warning' }, `Only ${product.stockQty} left`));
  }

  const addBtn = el(
    'button',
    {
      type: 'button',
      className: isOutOfStock ? 'btn btn--secondary btn--sm btn--block' : 'btn btn--primary btn--sm btn--block',
      disabled: isOutOfStock,
      'aria-label': isOutOfStock ? `${product.name} is out of stock` : `Add ${product.name} to cart`,
      onClick: async () => {
        addBtn.classList.add('is-loading');
        addBtn.disabled = true;
        const result = await cartService.addItem(variantId, 1);
        addBtn.classList.remove('is-loading');
        addBtn.disabled = isOutOfStock;
        if (result.ok) {
          showToast(`Added "${product.name}" to your cart.`, 'success');
        } else {
          showToast(result.error?.message || 'Could not add item to cart.', 'error');
        }
      },
    },
    isOutOfStock ? 'Out of Stock' : [icon('cart', { size: 15 }), 'Add to Cart']
  );
  const chooseLink = el(
    'a',
    { href: productUrl, className: 'btn btn--secondary btn--sm btn--block', 'aria-label': `Choose options for ${product.name}` },
    'Choose Options'
  );

  const imgSrc = primaryImage.url ? resolveAssetUrl(primaryImage.url, basePath) : '';

  return el(
    'article',
    { className: 'product-card' },
    el(
      'a',
      { href: productUrl, className: 'product-card__media', 'aria-label': product.name },
      imgSrc
        ? el('img', {
            src: imgSrc,
            alt: primaryImage.alt || product.name,
            className: 'product-card__img',
            width: 360,
            height: 450,
            loading: 'lazy',
            srcset: responsiveImageSrcSet(primaryImage.url, [400, 800, 1200], basePath),
            sizes: '(max-width: 640px) 50vw, (max-width: 1100px) 33vw, 25vw',
            onError: imageErrorHandler(`${product.name} image unavailable`),
            dataset: { fit: product.imageFit || 'cover' },
          })
        : null,
      badges.length > 0 ? el('div', { className: 'product-card__badges' }, badges) : null
    ),
    el(
      'div',
      { className: 'product-card__body' },
      el('div', { className: 'product-card__category' }, product.categoryName),
      el('h3', { className: 'product-card__title' }, el('a', { href: productUrl }, product.name)),
      el(
        'div',
        { className: 'product-card__pricing' },
        el('span', { className: 'product-card__price' }, `${product.priceVaries ? 'From ' : ''}${formatNaira(product.priceKobo)}`),
        hasDiscount
          ? el('span', { className: 'product-card__compare' }, formatNaira(product.compareAtPriceKobo))
          : null
      ),
      el('div', { className: 'product-card__actions' }, mustChoose && !isOutOfStock ? chooseLink : addBtn)
    )
  );
}
