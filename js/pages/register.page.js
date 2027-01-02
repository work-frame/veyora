/**
 * Registration Page Controller
 */

import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { initPasswordToggle } from '../components/password-toggle.js';
import { showToast } from '../components/toast.js';
import { authService } from '../services/auth.service.js';
import { el, replaceContent } from '../core/dom.js';

async function boot() {
  await Promise.all([initHeader({ activePage: 'register' }), initFooter()]);

  initPasswordToggle('reg-password', 'reg-toggle-pw');
  initPasswordToggle('reg-confirm', 'reg-toggle-confirm');

  const form = document.getElementById('register-form');
  const alertEl = document.getElementById('register-alert');
  const submitBtn = document.getElementById('reg-submit-btn');

  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);

    submitBtn.classList.add('is-loading');
    submitBtn.disabled = true;

    const res = await authService.signUp({
      fullName: String(data.get('fullName') || ''),
      email: String(data.get('email') || ''),
      phone: String(data.get('phone') || ''),
      password: String(data.get('password') || ''),
      confirmPassword: String(data.get('confirmPassword') || ''),
      acceptTerms: Boolean(form.querySelector('[name="acceptTerms"]')?.checked),
    });

    submitBtn.classList.remove('is-loading');
    submitBtn.disabled = false;

    const fieldErrors = res.error?.fieldErrors || {};
    for (const key of ['fullName', 'email', 'phone', 'password', 'confirmPassword', 'acceptTerms']) {
      const inp = form.querySelector(`[name="${key}"]`);
      const err = document.getElementById(`reg-err-${key}`);
      const msg = fieldErrors[key] || '';
      if (inp) inp.setAttribute('aria-invalid', msg ? 'true' : 'false');
      if (err) {
        err.textContent = msg;
        err.hidden = !msg;
      }
    }

    if (!res.ok) {
      alertEl.hidden = false;
      replaceContent(alertEl, res.error?.message || 'Unable to create account.');
      return;
    }

    alertEl.hidden = true;
    // The API confirms the email address first, except in the staging shop under review, where it says that the
    // account is ready. Only the mock signs in straight away.
    if (res.data.message) {
      const successEl = document.getElementById('register-success');
      form.hidden = true;
      successEl.hidden = false;
      replaceContent(successEl, res.data.message, res.data.accountReady ? [' ', el('a', { href: './login.html', className: 'text-link' }, 'Sign in')] : null);
      successEl.focus();
      return;
    }
    showToast(`Welcome, ${res.data.fullName} (preview account created).`, 'success');
    window.location.href = './account.html';
  });
}

boot();
