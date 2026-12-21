/**
 * Accessible Toast Notification System
 * Uses aria-live="polite" region anchored bottom-right (desktop) / top-center (mobile).
 */

import { el } from '../core/dom.js';
import { icon } from './icons.js';

let region = null;

function ensureRegion() {
  if (region && document.body.contains(region)) return region;
  region = el('div', {
    className: 'toast-region',
    role: 'region',
    'aria-label': 'Notifications',
    'aria-live': 'polite',
    'aria-atomic': 'false',
  });
  document.body.appendChild(region);
  return region;
}

const ICON_BY_TYPE = {
  success: 'checkCircle',
  error: 'alertTriangle',
  warning: 'alertTriangle',
  info: 'info',
};

/**
 * Show a dismissible toast message.
 * @param {string} message
 * @param {'success'|'error'|'warning'|'info'} [type='info']
 * @param {object} [options]
 * @param {number} [options.durationMs=3800]
 */
export function showToast(message, type = 'info', { durationMs = 3800 } = {}) {
  const container = ensureRegion();
  const safeType = ICON_BY_TYPE[type] ? type : 'info';

  const closeToast = () => {
    toastEl.remove();
  };

  const toastEl = el(
    'div',
    { className: `toast toast--${safeType}`, role: safeType === 'error' ? 'alert' : 'status' },
    icon(ICON_BY_TYPE[safeType], { size: 18 }),
    el('div', { className: 'toast__content' }, message),
    el(
      'button',
      {
        type: 'button',
        className: 'toast__close',
        'aria-label': 'Dismiss notification',
        onClick: closeToast,
      },
      icon('close', { size: 16 })
    )
  );

  container.appendChild(toastEl);

  if (durationMs > 0) {
    let timer = window.setTimeout(closeToast, durationMs);
    toastEl.addEventListener('mouseenter', () => window.clearTimeout(timer));
    toastEl.addEventListener('mouseleave', () => {
      timer = window.setTimeout(closeToast, 1800);
    });
  }

  return closeToast;
}
