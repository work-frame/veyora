/**
 * Auth backed by the Veyora API. The server enforces everything; checks here are UX only.
 */

import { CONFIG } from '../config.js';
import { apiRequest } from '../core/api-client.js';
import { emit } from '../core/events.js';
import { removeStorage } from '../core/storage.js';

// Earlier versions kept a copy of the customer's details, and messages of the contact form, in the browser.
// Only when the API is used: the offline preview needs them.
if (CONFIG.authSource === 'api' && CONFIG.shopSource === 'api') {
  removeStorage('veyora_mock_session_v1');
  removeStorage('veyora_mock_db_v4');
}

function mismatch() {
  return {
    ok: false,
    data: null,
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Please fix the highlighted fields.',
      fieldErrors: { confirmPassword: 'Passwords do not match.' },
    },
  };
}

export const apiAuthService = {
  async getSession() {
    return this.getCurrentUser();
  },

  async getCurrentUser() {
    const res = await apiRequest('GET', '/auth/session');
    if (!res.ok) return res;
    return { ok: true, data: res.data.user, error: null };
  },

  /** `code` is only for administrators with sign-in codes: the first answer is then SIGN_IN_CODE_REQUIRED. */
  async signIn({ email, password, code }) {
    const res = await apiRequest('POST', '/auth/login', { email, password, ...(code ? { code } : {}) });
    if (res.ok) emit('auth:changed', res.data);
    return res;
  },

  /** Resolves with a message, not a user: the account starts once the email link is opened, or exists already if `accountReady`. */
  async signUp({ fullName, email, phone, password, confirmPassword, acceptTerms }) {
    if (password !== confirmPassword) return mismatch();
    return apiRequest('POST', '/auth/register', { fullName, email, phone, password, acceptTerms });
  },

  async confirmRegistration({ token, password }) {
    const res = await apiRequest('POST', '/auth/register/confirm', { token, password });
    if (res.ok) emit('auth:changed', res.data);
    return res;
  },

  async signOut() {
    const res = await apiRequest('POST', '/auth/logout');
    if (res.ok) emit('auth:changed', null);
    return res;
  },

  async requestPasswordReset(email) {
    return apiRequest('POST', '/auth/password-reset', { email });
  },

  async resetPassword({ token, password, confirmPassword }) {
    if (password !== confirmPassword) return mismatch();
    const res = await apiRequest('POST', '/auth/password-reset/confirm', { token, password });
    if (res.ok) emit('auth:changed', null);
    return res;
  },

  async updateProfile({ fullName, phone }) {
    const res = await apiRequest('PATCH', '/me', { fullName, phone });
    if (res.ok) emit('auth:changed', res.data);
    return res;
  },

  async requireAuth() {
    return apiRequest('GET', '/me');
  },

  async requireAdmin() {
    return apiRequest('GET', '/admin/session');
  },
};
