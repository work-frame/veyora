/**
 * Accessible Slide-Over Drawer Controller
 * Supports Esc close, backdrop click, body scroll lock, focus move & restoration.
 */

import { el } from '../core/dom.js';
import { icon } from './icons.js';

let activeDrawer = null;

/**
 * Open a slide-over drawer.
 * @param {object} opts
 * @param {string} opts.title
 * @param {Node|Array<Node>} opts.content
 * @param {Node|Array<Node>} [opts.footer]
 * @param {'left'|'right'} [opts.side='left']
 * @returns {{ close: Function, element: HTMLElement }}
 */
export function openDrawer({ title, content, footer = null, side = 'left' }) {
  if (activeDrawer) {
    activeDrawer.close();
  }

  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const titleId = `drawer-title-${Date.now()}`;

  const closeBtn = el(
    'button',
    {
      type: 'button',
      className: 'icon-btn',
      'aria-label': `Close ${title}`,
      onClick: () => close(),
    },
    icon('close', { size: 20 })
  );

  const panel = el(
    'div',
    {
      className: 'drawer',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': titleId,
    },
    el(
      'div',
      { className: 'drawer__header' },
      el('h2', { id: titleId, className: 'drawer__title' }, title),
      closeBtn
    ),
    el('div', { className: 'drawer__body' }, content),
    footer ? el('div', { className: 'drawer__footer' }, footer) : null
  );

  const backdrop = el(
    'div',
    {
      className: side === 'right' ? 'drawer-backdrop drawer-backdrop--right' : 'drawer-backdrop',
      onClick: (event) => {
        if (event.target === backdrop) close();
      },
    },
    panel
  );

  const handleKeydown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Tab') {
      const focusable = panel.querySelectorAll(
        'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  function close() {
    document.removeEventListener('keydown', handleKeydown);
    document.body.classList.remove('is-scroll-locked');
    backdrop.remove();
    activeDrawer = null;
    if (previousFocus && document.body.contains(previousFocus)) {
      previousFocus.focus();
    }
  }

  document.body.appendChild(backdrop);
  document.body.classList.add('is-scroll-locked');
  document.addEventListener('keydown', handleKeydown);
  closeBtn.focus();

  activeDrawer = { close, element: panel };
  return activeDrawer;
}
