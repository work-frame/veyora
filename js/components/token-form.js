/**
 * Shared behaviour for pages opened from an emailed link (#token=...).
 */

import { replaceContent } from '../core/dom.js';

/** Reads the token, then removes it from the address bar and history. */
export function takeToken() {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token') || '';
  if (token) window.history.replaceState(null, '', window.location.pathname);
  return token;
}

/**
 * @param {object} opts
 * @param {string} opts.prefix Element ID prefix used by the page
 * @param {string[]} opts.fields
 * @param {(values: Record<string, string>) => Promise<any>} opts.submit
 * @param {(data: any) => void} opts.onSuccess
 */
export function initTokenForm({ prefix, fields, submit, onSuccess }) {
  const form = document.getElementById(`${prefix}-form`);
  const alertEl = document.getElementById(`${prefix}-alert`);
  const submitBtn = document.getElementById(`${prefix}-submit-btn`);
  const showAlert = (message) => {
    alertEl.hidden = !message;
    replaceContent(alertEl, message);
  };

  const token = takeToken();
  if (!token) {
    form.hidden = true;
    showAlert('This link is incomplete. Open the full link from your email.');
    return;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    submitBtn.classList.add('is-loading');
    submitBtn.disabled = true;
    const res = await submit({ token, ...Object.fromEntries(fields.map((name) => [name, String(data.get(name) || '')])) });
    submitBtn.classList.remove('is-loading');
    submitBtn.disabled = false;

    const fieldErrors = res.error?.fieldErrors || {};
    for (const name of fields) {
      const input = form.querySelector(`[name="${name}"]`);
      const err = document.getElementById(`${prefix}-err-${name}`);
      input.setAttribute('aria-invalid', fieldErrors[name] ? 'true' : 'false');
      err.textContent = fieldErrors[name] || '';
      err.hidden = !fieldErrors[name];
    }
    showAlert(res.ok ? '' : res.error?.message || 'Something went wrong. Please try again.');
    if (res.ok) onSuccess(res.data);
  });
}
