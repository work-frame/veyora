/**
 * Customer Order Service (Mock Adapter using mock-store)
 */

import { getMockDb, getMockSession } from '../mock/mock-store.js';
import { ok, fail } from '../mock/mock-client.js';

export const orderService = {
  async listMyOrders({ status = '', page = 1, pageSize = 10 } = {}) {
    const db = getMockDb();
    const session = getMockSession();

    // When signed in as demo/registered user, show their orders; otherwise show empty list
    let list = session
      ? db.orders.filter((o) => o.userId === session.userId || o.customerEmail.toLowerCase() === session.user.email.toLowerCase())
      : [];

    if (status) {
      list = list.filter((o) => o.status === status);
    }
    list = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const start = (safePage - 1) * pageSize;

    return ok({
      items: list.slice(start, start + pageSize),
      total,
      page: safePage,
      pageSize,
      totalPages,
    });
  },

  async getMyOrderById(id) {
    const db = getMockDb();
    const order = db.orders.find((o) => o.id === id || o.orderNumber === id);
    if (!order) return fail('NOT_FOUND', 'Order not found.');
    return ok(order);
  },
};
