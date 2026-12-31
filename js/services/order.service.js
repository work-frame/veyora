/**
 * Orders of signed-in customers, and of guests by emailed link.
 * Tokens travel only in request bodies, so they reach no log.
 */

import { apiRequest } from '../core/api-client.js';
import { buildUrl } from '../core/url.js';

const pathOf = (id) => `/orders/${encodeURIComponent(id)}`;

export const orderService = {
  async listMyOrders({ status = '', page = 1, pageSize = 10 } = {}) {
    return apiRequest('GET', buildUrl('/orders', { status, page, pageSize }));
  },

  /** Also for a guest whose browser placed the order or opened its link. */
  async getMyOrderById(id) {
    return apiRequest('GET', pathOf(id));
  },

  async cancelMyOrder(id) {
    return apiRequest('POST', `${pathOf(id)}/cancel`, { confirm: true });
  },

  /** Guest: exchanges an emailed link for the order. This browser can then open it for 24 hours. */
  async openByLink(token) {
    return apiRequest('POST', '/orders/access', { token });
  },

  /** Guest: the answer never says whether such an order exists. */
  async requestLink({ orderNumber, email }) {
    return apiRequest('POST', '/orders/access/request', { orderNumber, email });
  },

  /** Guest: only sends an email with a link to confirm. */
  async requestCancellation(id) {
    return apiRequest('POST', `${pathOf(id)}/cancel-request`);
  },

  /** Guest: what a cancellation link is about. Changes nothing. */
  async checkCancellation(token) {
    return apiRequest('POST', '/orders/cancel-check', { token });
  },

  /** Guest: works once. */
  async confirmCancellation(token) {
    return apiRequest('POST', '/orders/cancel-confirm', { token, confirm: true });
  },
};
