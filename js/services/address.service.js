/**
 * A signed-in customer's saved addresses. The API checks every field.
 */

import { apiRequest } from '../core/api-client.js';

const pathOf = (id) => `/addresses/${encodeURIComponent(id)}`;

export const addressService = {
  /** The default first. */
  async listAddresses() {
    return apiRequest('GET', '/addresses');
  },

  async createAddress(address) {
    return apiRequest('POST', '/addresses', address);
  },

  async updateAddress(id, changes) {
    return apiRequest('PATCH', pathOf(id), changes);
  },

  async deleteAddress(id) {
    return apiRequest('DELETE', pathOf(id));
  },

  async setDefaultAddress(id) {
    return apiRequest('PATCH', pathOf(id), { isDefault: true });
  },
};
