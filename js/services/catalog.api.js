/**
 * Catalogue backed by the Veyora API. Contract: docs/api-contract.md.
 */

import { apiRequest } from '../core/api-client.js';
import { buildUrl } from '../core/url.js';

/** The header, the footer and most pages need the categories, so one page asks once. */
let categoriesRequest = null;

export const apiCatalogService = {
  async listCategories() {
    categoriesRequest ??= apiRequest('GET', '/categories');
    const res = await categoriesRequest;
    if (!res.ok) categoriesRequest = null; // So that "Try Again" does.
    return res;
  },

  /** Filters that are not set are left out: the API refuses empty numbers. */
  async listProducts({ inStockOnly = false, featured = false, ...filters } = {}) {
    return apiRequest('GET', buildUrl('/products', { ...filters, inStockOnly: inStockOnly || null, featured: featured || null }));
  },

  async getProductBySlug(slug) {
    return apiRequest('GET', `/products/${encodeURIComponent(slug)}`);
  },

  /** The API knows the category; the parameter is there for the mock. */
  async getRelatedProducts(productId, _categoryId, limit = 4) {
    return apiRequest('GET', buildUrl(`/products/${encodeURIComponent(productId)}/related`, { limit }));
  },
};
