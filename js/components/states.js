/**
 * Shared Loading Skeleton, Empty State, and Error State Renderers
 */

import { el } from '../core/dom.js';
import { icon } from './icons.js';

export function createProductSkeletonGrid(count = 4) {
  const grid = el('div', { className: 'product-grid', 'aria-busy': 'true', 'aria-label': 'Loading products' });
  for (let i = 0; i < count; i += 1) {
    grid.appendChild(
      el(
        'div',
        { className: 'product-card', 'aria-hidden': 'true' },
        el('div', { className: 'product-card__media skeleton' }),
        el(
          'div',
          { className: 'product-card__body' },
          el('div', { className: 'skeleton skeleton-line skeleton-line--short' }),
          el('div', { className: 'skeleton skeleton-line' }),
          el('div', { className: 'skeleton skeleton-line skeleton-line--price' })
        )
      )
    );
  }
  return grid;
}

export function createEmptyState({
  iconName = 'package',
  title = 'Nothing here yet',
  message = 'Try adjusting your filters or browse another category.',
  actionLabel = '',
  actionHref = '',
  onAction = null,
}) {
  let action = null;
  if (actionLabel && actionHref) {
    action = el('a', { href: actionHref, className: 'btn btn--primary' }, actionLabel);
  } else if (actionLabel && typeof onAction === 'function') {
    action = el('button', { type: 'button', className: 'btn btn--primary', onClick: onAction }, actionLabel);
  }

  return el(
    'div',
    { className: 'state-panel' },
    el('div', { className: 'state-panel__icon' }, icon(iconName, { size: 22 })),
    el('h3', { className: 'state-panel__title' }, title),
    el('p', { className: 'state-panel__message' }, message),
    action
  );
}

export function createErrorState({
  title = 'Unable to load content',
  message = 'Something went wrong while fetching data. Please try again.',
  onRetry = null,
}) {
  return el(
    'div',
    { className: 'state-panel state-panel--error', role: 'alert' },
    el('div', { className: 'state-panel__icon' }, icon('alertTriangle', { size: 22 })),
    el('h3', { className: 'state-panel__title' }, title),
    el('p', { className: 'state-panel__message' }, message),
    typeof onRetry === 'function'
      ? el(
          'button',
          { type: 'button', className: 'btn btn--secondary', onClick: onRetry },
          icon('refresh', { size: 16 }),
          'Try Again'
        )
      : null
  );
}
