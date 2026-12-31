/**
 * Forms and lists shared by the admin pages, so that every action handles
 * errors, double clicks and outdated pages in the same way.
 */

import { openModal } from './modal.js';
import { createErrorState } from './states.js';
import { el, replaceContent } from '../core/dom.js';

let sequence = 0;

/** A labelled control with room for its error. */
export function createField(label, control, { hint = '' } = {}) {
  sequence += 1;
  control.id ||= `af-${sequence}`;
  const error = el('p', { id: `${control.id}-err`, className: 'field__error', hidden: true });
  control.setAttribute('aria-describedby', error.id);
  const setError = (message) => {
    control.setAttribute('aria-invalid', message ? 'true' : 'false');
    error.textContent = message || '';
    error.hidden = !message;
  };
  control.addEventListener('input', () => setError(''));
  const wrap = el('div', { className: 'field' }, el('label', { for: control.id, className: 'field__label' }, label), control, hint ? el('p', { className: 'field__hint' }, hint) : null, error);
  return { control, wrap, setError };
}

export const textInput = (attrs = {}) => el('input', { type: 'text', className: 'input', ...attrs });
export const textArea = (value = '', attrs = {}) => el('textarea', { className: 'textarea', style: { minHeight: '84px' }, ...attrs }, value);
export const selectInput = (choices, selected = '') => {
  const select = el('select', { className: 'select' }, choices.map(([value, label]) => el('option', { value }, label)));
  select.value = selected;
  return select;
};
export function createCheckbox(label, checked = false) {
  const control = el('input', { type: 'checkbox', checked });
  return { control, wrap: el('label', { className: 'checkbox' }, control, el('span', {}, label)) };
}

/** Puts each of the API's errors at its field. Returns the message for errors that have no field here. */
export function showFieldErrors(fields, error) {
  const errors = error?.fieldErrors || {};
  let shown = 0;
  for (const [name, field] of Object.entries(fields)) {
    field.setError(errors[name] || '');
    if (errors[name]) shown += 1;
  }
  if (!error) return '';
  const others = Object.entries(errors).filter(([name]) => !(name in fields)).map(([, message]) => message);
  return shown > 0 && others.length === 0 ? 'Please fix the highlighted fields.' : others[0] || error.message;
}

/** Someone else, or another tab, changed what this page shows. */
export const isOutdated = (error) => error?.code === 'CONFLICT' && Object.keys(error.fieldErrors || {}).some((name) => /(^|\.)version$/.test(name));

/**
 * A form in a dialog.
 * @param {object} opts
 * @param {Record<string, {setError: Function}>} [opts.fields] By the API's names, such as 'customer.answer'
 * @param {() => Promise<object>|object|null} opts.submit Sends the form. Null means: not yet, the form has said why.
 * @param {(data: any) => void} opts.onDone
 * @param {(message: string) => void} [opts.onOutdated] The dialog has closed: show the current values.
 */
export function openFormModal({ title, body, fields = {}, submitLabel = 'Save', isDanger = false, submit, onDone, onOutdated }) {
  const alertBox = el('div', { className: 'alert alert--danger text-sm', role: 'alert', hidden: true });
  const showAlert = (message) => {
    alertBox.hidden = !message;
    replaceContent(alertBox, message);
  };
  const button = el('button', { type: 'button', className: `btn ${isDanger ? 'btn--danger' : 'btn--primary'}`, onClick: () => form.requestSubmit() }, submitLabel);
  let isSending = false;
  const form = el(
    'form',
    {
      className: 'stack',
      novalidate: true,
      onSubmit: async (event) => {
        event.preventDefault();
        if (isSending) return;
        showAlert('');
        isSending = true;
        button.disabled = true;
        const res = await submit({ showAlert });
        isSending = false;
        button.disabled = false;
        if (!res) return;
        if (res.ok) {
          modal.close();
          onDone(res.data);
        } else if (isOutdated(res.error) && onOutdated) {
          modal.close();
          onOutdated(res.error.message);
        } else {
          showAlert(showFieldErrors(fields, res.error));
        }
      },
    },
    body,
    alertBox
  );
  const modal = openModal({
    title,
    body: form,
    footer: [el('button', { type: 'button', className: 'btn btn--secondary', onClick: () => modal.close() }, 'Cancel'), button],
  });
  return modal;
}

/**
 * Loads into `mount`, and shows a failure as a failure instead of an empty list.
 * Only the answer to the newest request counts.
 */
export function createLoader(mount, request, render) {
  let latest = 0;
  return async function load() {
    const current = (latest += 1);
    mount.setAttribute('aria-busy', 'true');
    const res = await request();
    if (current !== latest) return;
    mount.removeAttribute('aria-busy');
    if (res.ok) render(res.data);
    else replaceContent(mount, el('div', { className: 'admin-panel__body' }, createErrorState({ message: res.error.message, onRetry: load })));
  };
}

/** Says what really happened: a product with stock history is kept and archived. */
export function describeDeletion(name, outcome) {
  return outcome === 'archived'
    ? `"${name}" has stock history, so it was archived instead of deleted. Customers no longer see it.`
    : `"${name}" was deleted.`;
}
