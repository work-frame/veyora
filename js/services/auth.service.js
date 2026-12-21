/**
 * Auth Service (DEMO MOCK PREVIEW ONLY — NOT REAL AUTHENTICATION)
 *
 * Backend Owner: Claude Code (Supabase Auth + profiles RLS).
 * Client-side session here exists strictly so Login, Registration, Account,
 * and Orders UI flows can be exercised before Supabase integration.
 * Do NOT treat this as security.
 */

import { emit } from '../core/events.js';
import { isValidEmail, isValidNigerianPhone, isNonEmpty } from '../core/validators.js';
import { getMockDb, saveMockDb, getMockSession, setMockSession, generateId } from '../mock/mock-store.js';
import { ok, fail } from '../mock/mock-client.js';

export const authService = {
  async getSession() {
    return ok(getMockSession());
  },

  async getCurrentUser() {
    const session = getMockSession();
    if (!session) return ok(null);
    const db = getMockDb();
    const user = db.customers.find((c) => c.id === session.userId) || session.user || null;
    return ok(user);
  },

  async signIn({ email, password }) {
    const fieldErrors = {};
    if (!isValidEmail(email)) fieldErrors.email = 'Enter a valid email address.';
    if (!isNonEmpty(password, 6)) fieldErrors.password = 'Password must be at least 6 characters.';
    if (Object.keys(fieldErrors).length > 0) {
      return fail('VALIDATION_ERROR', 'Please check your sign-in details.', fieldErrors);
    }

    const db = getMockDb();
    const normalized = email.trim().toLowerCase();
    let user = db.customers.find((c) => c.email.toLowerCase() === normalized);
    if (!user) {
      // Friendly preview fallback: allow signing in as demo account
      if (normalized === 'demo@veyora.example') {
        user = db.customers[0];
      } else {
        return fail('UNAUTHENTICATED', 'Account not found in preview fixtures. Try demo@veyora.example or register a preview account.');
      }
    }

    const session = { userId: user.id, user, isMockSession: true, signedInAt: new Date().toISOString() };
    setMockSession(session);
    emit('auth:changed', user);
    return ok(user);
  },

  async signUp({ fullName, email, phone, password, confirmPassword, acceptTerms }) {
    const fieldErrors = {};
    if (!isNonEmpty(fullName, 2)) fieldErrors.fullName = 'Enter your full name.';
    if (!isValidEmail(email)) fieldErrors.email = 'Enter a valid email address.';
    if (phone && !isValidNigerianPhone(phone)) fieldErrors.phone = 'Enter a valid Nigerian phone number.';
    if (!isNonEmpty(password, 8)) fieldErrors.password = 'Use at least 8 characters.';
    if (password !== confirmPassword) fieldErrors.confirmPassword = 'Passwords do not match.';
    if (!acceptTerms) fieldErrors.acceptTerms = 'Please accept the terms to continue.';
    if (Object.keys(fieldErrors).length > 0) {
      return fail('VALIDATION_ERROR', 'Please fix the highlighted fields.', fieldErrors);
    }

    const db = getMockDb();
    const normalized = email.trim().toLowerCase();
    if (db.customers.some((c) => c.email.toLowerCase() === normalized)) {
      return fail('CONFLICT', 'An account with this email already exists in preview data.', {
        email: 'This email is already registered.',
      });
    }

    const user = {
      id: generateId('usr'),
      fullName: fullName.trim(),
      email: normalized,
      phone: (phone || '').trim(),
      role: 'customer',
      createdAt: new Date().toISOString(),
    };
    db.customers.unshift(user);
    saveMockDb(db);

    setMockSession({ userId: user.id, user, isMockSession: true, signedInAt: new Date().toISOString() });
    emit('auth:changed', user);
    return ok(user);
  },

  async signOut() {
    setMockSession(null);
    emit('auth:changed', null);
    return ok(true);
  },

  async requestPasswordReset(email) {
    if (!isValidEmail(email)) {
      return fail('VALIDATION_ERROR', 'Enter a valid email address.', { email: 'Enter a valid email address.' });
    }
    return ok({ sent: true, message: 'Preview mode: no real email was sent. Reset flows connect to Supabase Auth later.' });
  },

  async updateProfile({ fullName, phone }) {
    const session = getMockSession();
    if (!session) return fail('UNAUTHENTICATED', 'Please sign in first.');

    const fieldErrors = {};
    if (!isNonEmpty(fullName, 2)) fieldErrors.fullName = 'Enter your full name.';
    if (phone && !isValidNigerianPhone(phone)) fieldErrors.phone = 'Enter a valid Nigerian phone number.';
    if (Object.keys(fieldErrors).length > 0) {
      return fail('VALIDATION_ERROR', 'Please fix the highlighted fields.', fieldErrors);
    }

    const db = getMockDb();
    const idx = db.customers.findIndex((c) => c.id === session.userId);
    if (idx === -1) return fail('NOT_FOUND', 'Profile not found.');

    db.customers[idx] = { ...db.customers[idx], fullName: fullName.trim(), phone: (phone || '').trim() };
    saveMockDb(db);

    const updated = db.customers[idx];
    setMockSession({ ...session, user: updated });
    emit('auth:changed', updated);
    return ok(updated);
  },

  async requireAuth() {
    const session = getMockSession();
    return ok(session ? session.user : null);
  },

  async requireAdmin() {
    return ok({ isMockPreview: true });
  },
};
