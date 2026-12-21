/**
 * Catalog Service (Mock Adapter reading from persistent mock-store)
 */

import { CONFIG } from '../config.js';
import { getMockDb } from '../mock/mock-store.js';
import { ok, fail, delay } from '../mock/mock-client.js';

function assertMockMode() {
  if (CONFIG.dataSource !== 'mock') {
    throw new Error('Supabase catalog adapter is not yet connected.');
  }
}

export const catalogService = {
  async listCategories({ includeInactive = false } = {}) {
    assertMockMode();
    await delay();
    const db = getMockDb();
    const counts = new Map();
    for (const p of db.products) {
      if (p.status === 'active') {
        counts.set(p.categoryId, (counts.get(p.categoryId) || 0) + 1);
      }
    }
    const items = db.categories
      .filter((c) => includeInactive || c.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((c) => ({ ...c, productCount: counts.get(c.id) || 0 }));
    return ok(items);
  },

  async listProducts({
    search = '',
    categorySlug = '',
    minPriceKobo = null,
    maxPriceKobo = null,
    inStockOnly = false,
    featured = false,
    sort = 'featured',
    page = 1,
    pageSize = 8,
  } = {}) {
    assertMockMode();
    await delay();
    const db = getMockDb();

    let list = db.products.filter((p) => p.status === 'active');

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.categoryName.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.shortDescription || '').toLowerCase().includes(q)
      );
    }

    if (categorySlug) {
      list = list.filter((p) => p.categorySlug === categorySlug);
    }

    if (typeof minPriceKobo === 'number' && !Number.isNaN(minPriceKobo)) {
      list = list.filter((p) => p.priceKobo >= minPriceKobo);
    }

    if (typeof maxPriceKobo === 'number' && !Number.isNaN(maxPriceKobo)) {
      list = list.filter((p) => p.priceKobo <= maxPriceKobo);
    }

    if (inStockOnly) {
      list = list.filter((p) => p.stockQty > 0);
    }

    if (featured) {
      list = list.filter((p) => p.isFeatured);
    }

    switch (sort) {
      case 'newest':
        list = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        break;
      case 'price_asc':
        list = [...list].sort((a, b) => a.priceKobo - b.priceKobo);
        break;
      case 'price_desc':
        list = [...list].sort((a, b) => b.priceKobo - a.priceKobo);
        break;
      case 'name_asc':
        list = [...list].sort((a, b) => a.name.localeCompare(b.name));
        break;
      default:
        list = [...list].sort((a, b) => Number(b.isFeatured) - Number(a.isFeatured) || b.createdAt.localeCompare(a.createdAt));
    }

    const total = list.length;
    const safePageSize = Math.max(1, Number(pageSize) || 8);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(Math.max(1, Number(page) || 1), totalPages);
    const start = (safePage - 1) * safePageSize;

    return ok({
      items: list.slice(start, start + safePageSize),
      total,
      page: safePage,
      pageSize: safePageSize,
      totalPages,
    });
  },

  async getProductBySlug(slug) {
    assertMockMode();
    await delay();
    const db = getMockDb();
    const product = db.products.find((p) => p.slug === slug && p.status === 'active');
    if (!product) {
      return fail('NOT_FOUND', 'We could not find that product.');
    }
    return ok(product);
  },

  async getRelatedProducts(productId, categoryId, limit = 4) {
    assertMockMode();
    const db = getMockDb();
    const sameCat = db.products.filter((p) => p.status === 'active' && p.id !== productId && p.categoryId === categoryId);
    const others = db.products.filter((p) => p.status === 'active' && p.id !== productId && p.categoryId !== categoryId);
    return ok([...sameCat, ...others].slice(0, limit));
  },
};
