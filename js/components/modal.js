/**
 * Accessible Modal & Confirm Dialog Component (using native <dialog>)
 */

import { el } from '../core/dom.js';
import { icon } from './icons.js';

/**
 * Open a modal dialog.
 * @param {object} opts
 * @param {string} opts.title
 * @param {Node|string|Array<Node>} opts.body
 * @param {Node|Array<Node>} [opts.footer]
 * @returns {{ close: Function, dialog: HTMLDialogElement }}
 */
export function openModal({ title, body, footer = null }) {
  const titleId = `modal-title-${Date.now()}`;
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const dialog = el('dialog', { className: 'modal', 'aria-labelledby': titleId });

  const close = () => {
    if (dialog.open) dialog.close();
    dialog.remove();
    if (previousFocus && document.body.contains(previousFocus)) {
      previousFocus.focus();
    }
  };

  dialog.append(
    el(
      'div',
      { className: 'modal__header' },
      el('h2', { id: titleId, className: 'h3' }, title),
      el(
        'button',
        {
          type: 'button',
          className: 'icon-btn',
          'aria-label': 'Close dialog',
          onClick: close,
        },
        icon('close', { size: 20 })
      )
    ),
    el('div', { className: 'modal__body' }, body),
    footer ? el('div', { className: 'modal__footer' }, footer) : null
  );

  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });

  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      close();
    }
  });

  document.body.appendChild(dialog);
  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }

  return { close, dialog };
}

/**
 * Convenience confirmation dialog returning Promise<boolean>.
 */
export function confirmDialog({
  title = 'Are you sure?',
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      modal.close();
      resolve(result);
    };

    const modal = openModal({
      title,
      body: el('p', {}, message),
      footer: [
        el('button', { type: 'button', className: 'btn btn--secondary', onClick: () => finish(false) }, cancelLabel),
        el(
          'button',
          {
            type: 'button',
            className: variant === 'danger' ? 'btn btn--danger' : 'btn btn--primary',
            onClick: () => finish(true),
          },
          confirmLabel
        ),
      ],
    });

    modal.dialog.addEventListener('close', () => finish(false));
  });
}
