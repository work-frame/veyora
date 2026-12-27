/**
 * Confirms a new account from the emailed link, then signs in.
 */

import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { showToast } from '../components/toast.js';
import { initTokenForm } from '../components/token-form.js';
import { authService } from '../services/auth.service.js';

initTokenForm({
  prefix: 'verify',
  fields: ['password'],
  submit: (values) => authService.confirmRegistration(values),
  onSuccess: (user) => {
    showToast(`Welcome, ${user.fullName}.`, 'success');
    window.location.href = './account.html';
  },
});
initHeader({ activePage: 'login' });
initFooter();
