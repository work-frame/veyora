/**
 * Auth backed by the Veyora API. The server enforces everything; checks here are UX only.
 */

import { apiRequest } from '../core/api-client.js';
import { emit } from '../core/events.js';
import { getMockSession, setMockSession } from '../mock/mock-store.js';

/**
 * TEMPORARY: addresses, checkout and orders still use mock data keyed by the mock
 * session, so mirror who is signed in. Holds no credential and grants no access.
 * Remove once those services use the API.
 */
function mirrorToMockSession(user) {
  if (user) setMockSession({ userId: user.id, user, isMockSession: true });
  else if (getMockSession()) setMockSession(null);
}

function userChanged(user) {
  mirrorToMockSession(user);
  emit('auth:changed', user);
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
    mirrorToMockSession(res.data.user);
    return { ok: true, data: res.data.user, error: null };
  },

  async signIn({ email, password }) {
    const res = await apiRequest('POST', '/auth/login', { email, password });
    if (res.ok) userChanged(res.data);
    return res;
  },

  /** Resolves with a message, not a user: the account starts once the email link is opened. */
  async signUp({ fullName, email, phone, password, confirmPassword, acceptTerms }) {
    if (password !== confirmPassword) return mismatch();
    return apiRequest('POST', '/auth/register', { fullName, email, phone, password, acceptTerms });
  },

  async confirmRegistration({ token, password }) {
    const res = await apiRequest('POST', '/auth/register/confirm', { token, password });
    if (res.ok) userChanged(res.data);
    return res;
  },

  async signOut() {
    const res = await apiRequest('POST', '/auth/logout');
    if (res.ok) userChanged(null);
    return res;
  },

  async requestPasswordReset(email) {
    return apiRequest('POST', '/auth/password-reset', { email });
  },

  async resetPassword({ token, password, confirmPassword }) {
    if (password !== confirmPassword) return mismatch();
    const res = await apiRequest('POST', '/auth/password-reset/confirm', { token, password });
    if (res.ok) userChanged(null);
    return res;
  },

  async updateProfile({ fullName, phone }) {
    const res = await apiRequest('PATCH', '/me', { fullName, phone });
    if (res.ok) userChanged(res.data);
    return res;
  },

  async requireAuth() {
    return apiRequest('GET', '/me');
  },

  async requireAdmin() {
    return apiRequest('GET', '/admin/session');
  },
};
