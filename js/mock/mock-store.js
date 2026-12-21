/**
 * Client-Side Mock Database Store (DEVELOPMENT PREVIEW ONLY)
 *
 * Persists mock CRUD edits (products, categories, inventory, orders, addresses,
 * and demo session) in localStorage so the entire frontend can be tested end-to-end
 * before Claude Code connects Supabase.
 *
 * Replace completely with js/adapters/supabase/ in integration phase.
 */

import { readStorage, writeStorage, removeStorage } from '../core/storage.js';
import { MOCK_CATEGORIES } from './categories.mock.js';
import { MOCK_PRODUCTS } from './products.mock.js';
import { MOCK_ORDERS, MOCK_CUSTOMERS, MOCK_ADDRESSES } from './orders.mock.js';

// Bumped after the catalog imagery migration so stale preview fixtures cannot
// keep serving the retired SVG artwork from localStorage.
const MOCK_DB_KEY = 'veyora_mock_db_v4';
const MOCK_SESSION_KEY = 'veyora_mock_session_v1';

function clone(val) {
  return JSON.parse(JSON.stringify(val));
}

function seed() {
  return {
    categories: clone(MOCK_CATEGORIES),
    products: clone(MOCK_PRODUCTS),
    orders: clone(MOCK_ORDERS),
    customers: clone(MOCK_CUSTOMERS),
    addresses: clone(MOCK_ADDRESSES),
    contactMessages: [],
    inventoryLog: [],
    nextOrderSeq: 5,
  };
}

export function getMockDb() {
  const stored = readStorage(MOCK_DB_KEY, null);
  if (stored && Array.isArray(stored.products) && Array.isArray(stored.categories)) {
    return stored;
  }
  const initial = seed();
  writeStorage(MOCK_DB_KEY, initial);
  return initial;
}

export function saveMockDb(db) {
  writeStorage(MOCK_DB_KEY, db);
  return db;
}

export function resetMockDb() {
  removeStorage(MOCK_DB_KEY);
  return getMockDb();
}

export function getMockSession() {
  return readStorage(MOCK_SESSION_KEY, null);
}

export function setMockSession(session) {
  if (!session) {
    removeStorage(MOCK_SESSION_KEY);
  } else {
    writeStorage(MOCK_SESSION_KEY, session);
  }
  return session;
}

export function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

export function generateId(prefix = 'id') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}
