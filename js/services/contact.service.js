/**
 * Messages to the shop. Whether there is a form is decided by the server, which
 * knows if the shop has an address for them.
 */

import { apiRequest } from '../core/api-client.js';

export const contactService = {
  async isAvailable() {
    const res = await apiRequest('GET', '/contact');
    return res.ok && res.data.available;
  },

  /** Succeeds only once the mail server has accepted the message. */
  sendMessage: (message) => apiRequest('POST', '/contact', message),
};
