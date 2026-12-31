/**
 * Checkout. The server calculates every price, fee and total from its own data;
 * nothing sent from here can change them.
 */

import { apiRequest } from '../core/api-client.js';

let lastAttempt = { request: null, key: null };

export const checkoutService = {
  /** Where orders can be delivered now, by state. Can be empty. */
  async listDeliveryAreas() {
    return apiRequest('GET', '/delivery-areas');
  },

  /** What the cart costs now. Changes and reserves nothing. */
  async getQuote({ areaId, methodId } = {}) {
    return apiRequest('POST', '/checkout/quote', { ...(areaId ? { areaId } : {}), ...(areaId && methodId ? { methodId } : {}) });
  },

  /**
   * The same order sent again has the same key, so a lost answer or a second
   * click never places it twice.
   */
  async placeOrder(order) {
    const request = JSON.stringify(order);
    if (lastAttempt.request !== request) lastAttempt = { request, key: crypto.randomUUID() };
    const send = () => apiRequest('POST', '/orders', order, { 'Idempotency-Key': lastAttempt.key });
    const res = await send();
    return !res.ok && res.error.code === 'NETWORK_ERROR' ? send() : res;
  },
};
