/**
 * Cart backed by the Veyora API, for guests and customers alike. The server finds
 * the cart by an HttpOnly cookie, decides every price and checks the stock.
 */

import { CONFIG } from '../config.js';
import { apiRequest } from '../core/api-client.js';
import { emit } from '../core/events.js';
import { removeStorage } from '../core/storage.js';

// The mock's cart. Its product IDs do not exist in the database. The offline preview still needs it.
if (CONFIG.shopSource === 'api') removeStorage(CONFIG.storageKeys.cart);

let merging = null;

/** Several parts of a page can ask at once, but the merge and its messages happen once. */
function mergeGuestCart() {
  merging ??= apiRequest('POST', '/cart/merge').finally(() => { merging = null; });
  return merging;
}

async function change(request) {
  const res = await request;
  if (res.ok) emit('cart:updated', res.data);
  return res;
}

const itemPath = (id) => `/cart/items/${encodeURIComponent(id)}`;

export const apiCartService = {
  /** After signing in, this also moves the guest cart into the account. */
  async getCart() {
    const res = await apiRequest('GET', '/cart');
    if (!res.ok || !res.data.canMergeGuestCart) return res;

    const isFirst = merging === null;
    const merged = await mergeGuestCart();
    if (!merged.ok) return res; // The account's own cart. The guest cart is kept, so the next page tries again.
    if (isFirst) {
      emit('cart:updated', merged.data.cart);
      if (merged.data.adjustments.length > 0) emit('cart:merged', merged.data.adjustments);
    }
    return { ok: true, data: merged.data.cart, error: null };
  },

  async addItem(variantId, quantity = 1) {
    // The same key again, so a lost answer never adds the item twice.
    const headers = { 'Idempotency-Key': crypto.randomUUID() };
    const send = () => apiRequest('POST', '/cart/items', { variantId, quantity }, headers);
    let res = await send();
    if (!res.ok && res.error.code === 'NETWORK_ERROR') res = await send();
    return change(res);
  },

  async updateQuantity(id, quantity) {
    if (!(quantity >= 1)) return this.removeItem(id);
    return change(apiRequest('PATCH', itemPath(id), { quantity }));
  },

  async removeItem(id) {
    return change(apiRequest('DELETE', itemPath(id)));
  },

  async clearCart() {
    return change(apiRequest('DELETE', '/cart'));
  },
};
