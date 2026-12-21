/**
 * Customer Address Service (Mock Adapter using mock-store)
 */

import { isNonEmpty, isValidNigerianPhone } from '../core/validators.js';
import { getMockDb, saveMockDb, getMockSession, generateId } from '../mock/mock-store.js';
import { ok, fail } from '../mock/mock-client.js';

function validateAddress(payload) {
  const fieldErrors = {};
  if (!isNonEmpty(payload.label, 2)) fieldErrors.label = 'Add a short label (e.g. Home, Office).';
  if (!isNonEmpty(payload.recipientName, 2)) fieldErrors.recipientName = 'Enter the recipient name.';
  if (!isValidNigerianPhone(payload.phone || '')) fieldErrors.phone = 'Enter a valid Nigerian phone number.';
  if (!isNonEmpty(payload.street, 5)) fieldErrors.street = 'Enter the street address.';
  if (!isNonEmpty(payload.city, 2)) fieldErrors.city = 'Enter city or town.';
  if (!isNonEmpty(payload.state, 2)) fieldErrors.state = 'Select a state.';
  return fieldErrors;
}

export const addressService = {
  async listAddresses() {
    const session = getMockSession();
    if (!session) return ok([]);
    const db = getMockDb();
    const list = db.addresses
      .filter((a) => a.userId === session.userId)
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    return ok(list);
  },

  async createAddress(payload) {
    const session = getMockSession();
    if (!session) return fail('UNAUTHENTICATED', 'Please sign in to save addresses.');
    const fieldErrors = validateAddress(payload);
    if (Object.keys(fieldErrors).length > 0) {
      return fail('VALIDATION_ERROR', 'Please check the address fields.', fieldErrors);
    }

    const db = getMockDb();
    const userAddrs = db.addresses.filter((a) => a.userId === session.userId);
    const makeDefault = Boolean(payload.isDefault) || userAddrs.length === 0;
    if (makeDefault) {
      for (const a of db.addresses) {
        if (a.userId === session.userId) a.isDefault = false;
      }
    }

    const addr = {
      id: generateId('addr'),
      userId: session.userId,
      label: payload.label.trim(),
      recipientName: payload.recipientName.trim(),
      phone: payload.phone.trim(),
      street: payload.street.trim(),
      landmark: (payload.landmark || '').trim(),
      city: payload.city.trim(),
      state: payload.state,
      isDefault: makeDefault,
      createdAt: new Date().toISOString(),
    };
    db.addresses.push(addr);
    saveMockDb(db);
    return ok(addr);
  },

  async updateAddress(id, payload) {
    const session = getMockSession();
    if (!session) return fail('UNAUTHENTICATED', 'Please sign in first.');
    const fieldErrors = validateAddress(payload);
    if (Object.keys(fieldErrors).length > 0) {
      return fail('VALIDATION_ERROR', 'Please check the address fields.', fieldErrors);
    }

    const db = getMockDb();
    const idx = db.addresses.findIndex((a) => a.id === id && a.userId === session.userId);
    if (idx === -1) return fail('NOT_FOUND', 'Address not found.');

    if (payload.isDefault) {
      for (const a of db.addresses) {
        if (a.userId === session.userId) a.isDefault = false;
      }
    }

    db.addresses[idx] = {
      ...db.addresses[idx],
      label: payload.label.trim(),
      recipientName: payload.recipientName.trim(),
      phone: payload.phone.trim(),
      street: payload.street.trim(),
      landmark: (payload.landmark || '').trim(),
      city: payload.city.trim(),
      state: payload.state,
      isDefault: Boolean(payload.isDefault) || db.addresses[idx].isDefault,
    };
    saveMockDb(db);
    return ok(db.addresses[idx]);
  },

  async deleteAddress(id) {
    const session = getMockSession();
    if (!session) return fail('UNAUTHENTICATED', 'Please sign in first.');
    const db = getMockDb();
    db.addresses = db.addresses.filter((a) => !(a.id === id && a.userId === session.userId));
    const remaining = db.addresses.filter((a) => a.userId === session.userId);
    if (remaining.length > 0 && !remaining.some((a) => a.isDefault)) {
      remaining[0].isDefault = true;
    }
    saveMockDb(db);
    return ok(true);
  },

  async setDefaultAddress(id) {
    const session = getMockSession();
    if (!session) return fail('UNAUTHENTICATED', 'Please sign in first.');
    const db = getMockDb();
    let found = null;
    for (const a of db.addresses) {
      if (a.userId === session.userId) {
        a.isDefault = a.id === id;
        if (a.isDefault) found = a;
      }
    }
    if (!found) return fail('NOT_FOUND', 'Address not found.');
    saveMockDb(db);
    return ok(found);
  },
};
