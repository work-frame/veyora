/**
 * Reusable Category Card Component
 */

import { el, resolveAssetUrl, responsiveImageSrcSet, imageErrorHandler } from '../core/dom.js';

export function createCategoryCard(category, { basePath = './' } = {}) {
  const href = `${basePath}shop.html?category=${encodeURIComponent(category.slug)}`;
  const countLabel = typeof category.productCount === 'number'
    ? `${category.productCount} ${category.productCount === 1 ? 'item' : 'items'}`
    : '';

  return el(
    'a',
    { href, className: 'category-card' },
    el(
      'div',
      { className: 'category-card__media' },
      category.imageUrl
        ? el('img', {
            src: resolveAssetUrl(category.imageUrl, basePath),
            alt: category.name,
            className: 'category-card__img',
            width: 240,
            height: 240,
            loading: 'lazy',
            srcset: responsiveImageSrcSet(category.imageUrl, [320, 640, 1000], basePath),
            sizes: '(max-width: 640px) 42vw, (max-width: 1100px) 22vw, 180px',
            onError: imageErrorHandler(`${category.name} category image unavailable`),
          })
        : null
    ),
    el('div', { className: 'category-card__title' }, category.name),
    countLabel ? el('div', { className: 'category-card__count' }, countLabel) : null
  );
}
