/**
 * Accessible Pagination Component
 */

import { el } from '../core/dom.js';
import { icon } from './icons.js';

export function createPagination({ page = 1, totalPages = 1, total = 0, pageSize = 12, onPageChange }) {
  if (totalPages <= 0 || total === 0) return null;

  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);

  const buttons = [];
  buttons.push(
    el(
      'button',
      {
        type: 'button',
        className: 'pagination__btn',
        disabled: page <= 1,
        'aria-label': 'Previous page',
        onClick: () => onPageChange?.(page - 1),
      },
      icon('chevronLeft', { size: 16 })
    )
  );

  for (let p = 1; p <= totalPages; p += 1) {
    buttons.push(
      el(
        'button',
        {
          type: 'button',
          className: 'pagination__btn',
          'aria-current': p === page ? 'page' : null,
          'aria-label': `Page ${p}`,
          onClick: () => {
            if (p !== page) onPageChange?.(p);
          },
        },
        String(p)
      )
    );
  }

  buttons.push(
    el(
      'button',
      {
        type: 'button',
        className: 'pagination__btn',
        disabled: page >= totalPages,
        'aria-label': 'Next page',
        onClick: () => onPageChange?.(page + 1),
      },
      icon('chevronRight', { size: 16 })
    )
  );

  return el(
    'nav',
    { className: 'pagination', 'aria-label': 'Pagination' },
    el('span', { className: 'pagination__meta' }, `Showing ${start}–${end} of ${total} products`),
    el('div', { className: 'pagination__controls' }, buttons)
  );
}
