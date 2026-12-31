/**
 * Everything administrators do. The API checks the role, every rule and every
 * version again; nothing here grants access.
 */

import { apiRequest } from '../core/api-client.js';
import { buildUrl } from '../core/url.js';

const at = (path, id) => `/admin/${path}/${encodeURIComponent(id)}`;

export const adminService = {
  // Products
  listProducts: (filters) => apiRequest('GET', buildUrl('/admin/products', filters)),
  getProduct: (id) => apiRequest('GET', at('products', id)),
  createProduct: (product) => apiRequest('POST', '/admin/products', product),
  updateProduct: (id, changes) => apiRequest('PATCH', at('products', id), changes),
  /** The whole set of options and variants. A variant left out is deleted, or switched off if it has stock history. */
  replaceVariants: (id, body) => apiRequest('PUT', `${at('products', id)}/variants`, body),
  /** `outcome` says whether it was deleted or only archived. */
  deleteProduct: (id) => apiRequest('DELETE', at('products', id)),
  uploadImage: (file) => apiRequest('POST', '/admin/images', file),

  // Categories
  listCategories: () => apiRequest('GET', '/admin/categories'),
  createCategory: (category) => apiRequest('POST', '/admin/categories', category),
  updateCategory: (id, changes) => apiRequest('PATCH', at('categories', id), changes),
  deleteCategory: (id) => apiRequest('DELETE', at('categories', id)),

  // Inventory
  listInventory: (filters) => apiRequest('GET', buildUrl('/admin/inventory', filters)),
  listMovements: (filters) => apiRequest('GET', buildUrl('/admin/inventory/movements', filters)),
  adjustStock: (variantId, adjustment) => apiRequest('POST', `${at('variants', variantId)}/stock-adjustments`, adjustment),

  // Orders
  listOrders: (filters) => apiRequest('GET', buildUrl('/admin/orders', filters)),
  getOrder: (id) => apiRequest('GET', at('orders', id)),
  /** `action` is the last part of the address, such as 'status' or 'notes'. Answers with the whole order. */
  changeOrder: (id, action, body) => apiRequest('POST', `${at('orders', id)}/${action}`, body),

  // Delivery
  getDelivery: () => apiRequest('GET', '/admin/delivery'),
  saveDeliveryStates: (states) => apiRequest('PUT', '/admin/delivery/states', { states }),
  createDeliveryArea: (area) => apiRequest('POST', '/admin/delivery/areas', area),
  updateDeliveryArea: (id, changes) => apiRequest('PATCH', at('delivery/areas', id), changes),
  createDeliveryMethod: (method) => apiRequest('POST', '/admin/delivery/methods', method),
  updateDeliveryMethod: (id, changes) => apiRequest('PATCH', at('delivery/methods', id), changes),
  saveDeliveryRates: (rates) => apiRequest('PUT', '/admin/delivery/rates', { rates }),
  listDeliveryChanges: (filters) => apiRequest('GET', buildUrl('/admin/delivery/changes', filters)),
};
