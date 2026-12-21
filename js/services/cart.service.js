/**
 * Cart Service (Local Guest Cart Mock Adapter reading live stock from mock-store)
 *
 * IMPORTANT: Displayed prices and subtotals are UI previews only; authoritative pricing
 * and stock checks MUST occur server-side during checkout (Claude Code).
 */

import { CONFIG } from '../config.js';
import { readStorage, writeStorage, removeStorage } from '../core/storage.js';
import { emit } from '../core/events.js';
import { getMockDb } from '../mock/mock-store.js';
import { ok, fail } from '../mock/mock-client.js';

function loadRawItems() {
  const stored = readStorage(CONFIG.storageKeys.cart, []);
  return Array.isArray(stored) ? stored : [];
}

function hydrateCart(rawItems) {
  const db = getMockDb();
  const items = [];
  let itemCount = 0;
  let subtotalKobo = 0;

  for (const entry of rawItems) {
    const product = db.products.find((p) => p.id === entry.productId && p.status === 'active');
    if (!product) continue;

    const quantity = Math.max(1, Number(entry.quantity) || 1);
    const primaryImage = product.images?.[0] || { url: 'https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=1000&q=82', alt: product.name };
    const lineTotalKobo = product.priceKobo * quantity;

    items.push({
      id: entry.productId,
      productId: product.id,
      slug: product.slug,
      name: product.name,
      categoryName: product.categoryName,
      imageUrl: primaryImage.url,
      imageAlt: primaryImage.alt,
      unitPriceKobo: product.priceKobo,
      quantity,
      stockQty: product.stockQty,
      lineTotalKobo,
      isAvailable: product.stockQty >= quantity,
      priceChanged: false,
    });

    itemCount += quantity;
    subtotalKobo += lineTotalKobo;
  }

  return { items, itemCount, subtotalKobo };
}

function commit(rawItems) {
  writeStorage(CONFIG.storageKeys.cart, rawItems);
  const cart = hydrateCart(rawItems);
  emit('cart:updated', cart);
  return cart;
}

export const cartService = {
  async getCart() {
    return ok(hydrateCart(loadRawItems()));
  },

  async addItem(productId, quantity = 1) {
    const db = getMockDb();
    const product = db.products.find((p) => p.id === productId && p.status === 'active');
    if (!product) return fail('NOT_FOUND', 'This product is no longer available.');
    if (product.stockQty <= 0) return fail('OUT_OF_STOCK', 'This product is currently out of stock.');

    const raw = loadRawItems();
    const existing = raw.find((item) => item.productId === productId);
    const addQty = Math.max(1, Number(quantity) || 1);

    if (existing) {
      const nextQty = existing.quantity + addQty;
      if (nextQty > product.stockQty) {
        return fail('OUT_OF_STOCK', `Only ${product.stockQty} available in stock.`);
      }
      existing.quantity = nextQty;
    } else {
      if (addQty > product.stockQty) {
        return fail('OUT_OF_STOCK', `Only ${product.stockQty} available in stock.`);
      }
      raw.push({ productId, quantity: addQty });
    }

    return ok(commit(raw));
  },

  async updateQuantity(productId, quantity) {
    const db = getMockDb();
    const product = db.products.find((p) => p.id === productId);
    const raw = loadRawItems();
    const target = raw.find((item) => item.productId === productId);
    if (!target) return fail('NOT_FOUND', 'Item not found in cart.');

    const nextQty = Number(quantity);
    if (!Number.isFinite(nextQty) || nextQty <= 0) {
      return ok(commit(raw.filter((item) => item.productId !== productId)));
    }
    if (product && nextQty > product.stockQty) {
      return fail('OUT_OF_STOCK', `Only ${product.stockQty} available in stock.`);
    }

    target.quantity = Math.floor(nextQty);
    return ok(commit(raw));
  },

  async removeItem(productId) {
    const raw = loadRawItems().filter((item) => item.productId !== productId);
    return ok(commit(raw));
  },

  async clearCart() {
    removeStorage(CONFIG.storageKeys.cart);
    const empty = { items: [], itemCount: 0, subtotalKobo: 0 };
    emit('cart:updated', empty);
    return ok(empty);
  },

  async syncGuestCartOnLogin() {
    return ok(hydrateCart(loadRawItems()));
  },
};
