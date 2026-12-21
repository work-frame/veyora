/**
 * Login Page Controller (Mock Preview Auth)
 */

import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { openModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import { authService } from '../services/auth.service.js';
import { el, replaceContent } from '../core/dom.js';
import { getQueryParam, sanitizeRedirect } from '../core/url.js';

async function boot() {
  await Promise.all([initHeader({ activePage: 'login' }), initFooter()]);

  const pwInput = document.getElementById('login-password');
  const toggleBtn = document.getElementById('login-toggle-pw');
  toggleBtn?.addEventListener('click', () => {
    const isHidden = pwInput.type === 'password';
    pwInput.type = isHidden ? 'text' : 'password';
    toggleBtn.textContent = isHidden ? 'Hide' : 'Show';
    toggleBtn.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
  });

  document.getElementById('forgot-password-btn')?.addEventListener('click', () => {
    const emailField = el('input', { type: 'email', className: 'input', placeholder: 'you@example.com' });
    const modal = openModal({
      title: 'Reset Password (Preview)',
      body: el(
        'div',
        { className: 'stack', style: { '--stack-gap': '0.75rem' } },
        el('p', {}, 'Enter your account email. In production, Supabase Auth will send a reset link.'),
        emailField
      ),
      footer: [
        el('button', { type: 'button', className: 'btn btn--secondary', onClick: () => modal.close() }, 'Cancel'),
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn--primary',
            onClick: async () => {
              const res = await authService.requestPasswordReset(emailField.value);
              if (!res.ok) {
                showToast(res.error?.message || 'Enter a valid email.', 'error');
                return;
              }
              modal.close();
              showToast(res.data.message, 'info');
            },
          },
          'Request Reset'
        ),
      ],
    });
  });

  const form = document.getElementById('login-form');
  const alertEl = document.getElementById('login-alert');
  const submitBtn = document.getElementById('login-submit-btn');

  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    submitBtn.classList.add('is-loading');
    submitBtn.disabled = true;

    const res = await authService.signIn({
      email: String(data.get('email') || ''),
      password: String(data.get('password') || ''),
    });

    submitBtn.classList.remove('is-loading');
    submitBtn.disabled = false;

    const fieldErrors = res.error?.fieldErrors || {};
    for (const key of ['email', 'password']) {
      const inp = form.querySelector(`[name="${key}"]`);
      const err = document.getElementById(`login-err-${key}`);
      const msg = fieldErrors[key] || '';
      if (inp) inp.setAttribute('aria-invalid', msg ? 'true' : 'false');
      if (err) {
        err.textContent = msg;
        err.hidden = !msg;
      }
    }

    if (!res.ok) {
      alertEl.hidden = false;
      replaceContent(alertEl, res.error?.message || 'Unable to sign in.');
      return;
    }

    alertEl.hidden = true;
    showToast(`Signed in as ${res.data.fullName} (preview).`, 'success');
    const next = sanitizeRedirect(getQueryParam('next', ''), './account.html');
    window.location.href = next;
  });
}

boot();
