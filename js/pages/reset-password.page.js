/**
 * Sets a new password from the emailed link.
 */

import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { initPasswordToggle } from '../components/password-toggle.js';
import { showToast } from '../components/toast.js';
import { initTokenForm } from '../components/token-form.js';
import { authService } from '../services/auth.service.js';

initTokenForm({
  prefix: 'reset',
  fields: ['password', 'confirmPassword'],
  submit: (values) => authService.resetPassword(values),
  onSuccess: (data) => {
    showToast(data.message, 'success');
    window.setTimeout(() => { window.location.href = './login.html'; }, 1200);
  },
});
initPasswordToggle('reset-password', 'reset-toggle-pw');
initPasswordToggle('reset-confirmPassword', 'reset-toggle-confirm');
initHeader({ activePage: 'login' });
initFooter();
