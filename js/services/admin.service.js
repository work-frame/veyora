/**
 * Admin Service (Persistent Mock Preview Adapter)
 *
 * All mutations update mock-store so Admin CRUD reflects across the Storefront.
 * Replace with RLS-protected Supabase adapters via Claude Code in integration phase.
 */

import { getMockDb, saveMockDb, slugify, generateId } from '../mock/mock-store.js';
import { ok, fail, delay } from '../mock/mock-client.js';

export const adminService = {
  async getDashboardSummary() {
    await delay();
    const db = getMockDb();
    const paidOrders = db.orders.filter((o) => o.paymentStatus === 'paid');
    const totalSalesKobo = paidOrders.reduce((sum, o) => sum + o.totalKobo, 0);
    const inventoryAlerts = db.products.filter((p) => p.stockQty <= p.lowStockThreshold);

    return ok({
      isMockPreview: true,
      totalOrders: db.orders.length,
      totalProducts: db.products.length,
      totalCustomers: db.customers.length,
      totalSalesKobo,
      lowStockCount: inventoryAlerts.filter((p) => p.stockQty > 0).length,
      outOfStockCount: inventoryAlerts.filter((p) => p.stockQty === 0).length,
      recentOrders: [...db.orders].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6),
      inventoryAlerts: [...inventoryAlerts].sort((a, b) => a.stockQty - b.stockQty),
    });
  },

  // Products
  async listProducts({ search = '', categoryId = '', status = '', stock = '', page = 1, pageSize = 20 } = {}) {
    await delay();
    const db = getMockDb();
    let list = [...db.products];

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || p.categoryName.toLowerCase().includes(q)
      );
    }
    if (categoryId) list = list.filter((p) => p.categoryId === categoryId);
    if (status) list = list.filter((p) => p.status === status);
    if (stock === 'in_stock') list = list.filter((p) => p.stockQty > p.lowStockThreshold);
    if (stock === 'low_stock') list = list.filter((p) => p.stockQty > 0 && p.stockQty <= p.lowStockThreshold);
    if (stock === 'out_of_stock') list = list.filter((p) => p.stockQty === 0);

    list.sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));

    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const start = (safePage - 1) * pageSize;

    return ok({ items: list.slice(start, start + pageSize), total, page: safePage, pageSize, totalPages });
  },

  async getProductById(id) {
    const db = getMockDb();
    const prod = db.products.find((p) => p.id === id);
    return prod ? ok(prod) : fail('NOT_FOUND', 'Product not found.');
  },

  async createProduct(payload) {
    const db = getMockDb();
    const cat = db.categories.find((c) => c.id === payload.categoryId);
    if (!cat) return fail('VALIDATION_ERROR', 'Select a valid category.', { categoryId: 'Select a category.' });

    const now = new Date().toISOString();
    const product = {
      id: generateId('prod'),
      sku: (payload.sku || `VYR-${Date.now().toString().slice(-4)}`).trim().toUpperCase(),
      name: payload.name.trim(),
      slug: slugify(payload.slug || payload.name),
      shortDescription: (payload.shortDescription || '').trim(),
      description: (payload.description || '').trim(),
      categoryId: cat.id,
      categoryName: cat.name,
      categorySlug: cat.slug,
      priceKobo: Math.round(Number(payload.priceKobo) || 0),
      compareAtPriceKobo: payload.compareAtPriceKobo ? Math.round(Number(payload.compareAtPriceKobo)) : null,
      stockQty: Math.max(0, Math.floor(Number(payload.stockQty) || 0)),
      lowStockThreshold: Math.max(0, Math.floor(Number(payload.lowStockThreshold) || 5)),
      status: payload.status || 'draft',
      isFeatured: Boolean(payload.isFeatured),
      isNew: Boolean(payload.isNew),
      imageFit: 'cover',
      images: payload.images?.length
        ? payload.images
        : [{ id: generateId('img'), url: 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=1000&q=82', alt: payload.name.trim(), isPrimary: true, sortOrder: 1 }],
      specs: Array.isArray(payload.specs) ? payload.specs : [],
      createdAt: now,
      updatedAt: now,
    };

    db.products.unshift(product);
    saveMockDb(db);
    return ok(product);
  },

  async updateProduct(id, payload) {
    const db = getMockDb();
    const idx = db.products.findIndex((p) => p.id === id);
    if (idx === -1) return fail('NOT_FOUND', 'Product not found.');

    const existing = db.products[idx];
    const cat = payload.categoryId ? db.categories.find((c) => c.id === payload.categoryId) : null;

    const updated = {
      ...existing,
      ...payload,
      categoryId: cat ? cat.id : existing.categoryId,
      categoryName: cat ? cat.name : existing.categoryName,
      categorySlug: cat ? cat.slug : existing.categorySlug,
      slug: payload.slug ? slugify(payload.slug) : existing.slug,
      updatedAt: new Date().toISOString(),
    };
    db.products[idx] = updated;
    saveMockDb(db);
    return ok(updated);
  },

  async deleteProduct(id) {
    const db = getMockDb();
    db.products = db.products.filter((p) => p.id !== id);
    saveMockDb(db);
    return ok(true);
  },

  // Categories
  async listCategories() {
    await delay();
    const db = getMockDb();
    const counts = new Map();
    for (const p of db.products) {
      counts.set(p.categoryId, (counts.get(p.categoryId) || 0) + 1);
    }
    const items = [...db.categories]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((c) => ({ ...c, productCount: counts.get(c.id) || 0 }));
    return ok(items);
  },

  async createCategory(payload) {
    const db = getMockDb();
    const name = (payload.name || '').trim();
    if (name.length < 2) return fail('VALIDATION_ERROR', 'Enter a category name.');
    const cat = {
      id: generateId('cat'),
      name,
      slug: slugify(payload.slug || name),
      description: (payload.description || '').trim(),
      imageUrl: payload.imageUrl || 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=1000&q=82',
      sortOrder: Math.max(1, Number(payload.sortOrder) || db.categories.length + 1),
      isActive: payload.isActive !== false,
    };
    db.categories.push(cat);
    saveMockDb(db);
    return ok(cat);
  },

  async updateCategory(id, payload) {
    const db = getMockDb();
    const idx = db.categories.findIndex((c) => c.id === id);
    if (idx === -1) return fail('NOT_FOUND', 'Category not found.');
    const updated = {
      ...db.categories[idx],
      name: (payload.name ?? db.categories[idx].name).trim(),
      slug: slugify(payload.slug || payload.name || db.categories[idx].slug),
      description: (payload.description ?? db.categories[idx].description).trim(),
      sortOrder: Math.max(1, Number(payload.sortOrder ?? db.categories[idx].sortOrder)),
      isActive: payload.isActive ?? db.categories[idx].isActive,
    };
    db.categories[idx] = updated;
    // Sync category labels on products
    for (const p of db.products) {
      if (p.categoryId === id) {
        p.categoryName = updated.name;
        p.categorySlug = updated.slug;
      }
    }
    saveMockDb(db);
    return ok(updated);
  },

  async deleteCategory(id) {
    const db = getMockDb();
    const usedCount = db.products.filter((p) => p.categoryId === id).length;
    if (usedCount > 0) {
      return fail('CONFLICT', `Cannot delete: ${usedCount} product(s) still belong to this category.`);
    }
    db.categories = db.categories.filter((c) => c.id !== id);
    saveMockDb(db);
    return ok(true);
  },

  // Inventory
  async listInventory({ search = '', filter = 'all' } = {}) {
    await delay();
    const db = getMockDb();
    let list = [...db.products];
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter((p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q));
    }
    if (filter === 'low') list = list.filter((p) => p.stockQty > 0 && p.stockQty <= p.lowStockThreshold);
    if (filter === 'out') list = list.filter((p) => p.stockQty === 0);
    if (filter === 'ok') list = list.filter((p) => p.stockQty > p.lowStockThreshold);
    list.sort((a, b) => a.stockQty - b.stockQty);
    return ok(list);
  },

  async adjustInventory(productId, { mode, amount, reason = '' }) {
    const db = getMockDb();
    const idx = db.products.findIndex((p) => p.id === productId);
    if (idx === -1) return fail('NOT_FOUND', 'Product not found.');

    const qty = Math.max(0, Math.floor(Number(amount) || 0));
    const current = db.products[idx].stockQty;
    let next = current;
    if (mode === 'set') next = qty;
    else if (mode === 'add') next = current + qty;
    else if (mode === 'subtract') next = Math.max(0, current - qty);

    db.products[idx].stockQty = next;
    db.products[idx].updatedAt = new Date().toISOString();
    db.inventoryLog = db.inventoryLog || [];
    db.inventoryLog.unshift({ id: generateId('inv'), productId, previousQty: current, nextQty: next, mode, amount: qty, reason, createdAt: new Date().toISOString() });
    saveMockDb(db);
    return ok(db.products[idx]);
  },

  // Orders
  async listOrders({ search = '', status = '', sort = 'newest' } = {}) {
    await delay();
    const db = getMockDb();
    let list = [...db.orders];
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (o) =>
          o.orderNumber.toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q) ||
          o.customerEmail.toLowerCase().includes(q)
      );
    }
    if (status) list = list.filter((o) => o.status === status);
    list.sort((a, b) => (sort === 'oldest' ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt)));
    return ok(list);
  },

  async getOrderById(id) {
    const db = getMockDb();
    const order = db.orders.find((o) => o.id === id);
    return order ? ok(order) : fail('NOT_FOUND', 'Order not found.');
  },

  async updateOrderStatus(id, { status, paymentStatus, note = '' }) {
    const db = getMockDb();
    const idx = db.orders.findIndex((o) => o.id === id);
    if (idx === -1) return fail('NOT_FOUND', 'Order not found.');
    db.orders[idx] = {
      ...db.orders[idx],
      status: status || db.orders[idx].status,
      paymentStatus: paymentStatus || db.orders[idx].paymentStatus,
      internalNote: note || db.orders[idx].internalNote || '',
      updatedAt: new Date().toISOString(),
    };
    saveMockDb(db);
    return ok(db.orders[idx]);
  },

  // Customers
  async listCustomers({ search = '' } = {}) {
    await delay();
    const db = getMockDb();
    let list = db.customers.map((c) => {
      const orders = db.orders.filter(
        (o) => o.userId === c.id || o.customerEmail.toLowerCase() === c.email.toLowerCase()
      );
      const totalSpentKobo = orders.filter((o) => o.paymentStatus === 'paid').reduce((sum, o) => sum + o.totalKobo, 0);
      return { ...c, orderCount: orders.length, totalSpentKobo, recentOrders: orders.slice(0, 5) };
    });
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (c) =>
          c.fullName.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q) ||
          (c.phone || '').toLowerCase().includes(q)
      );
    }
    return ok(list);
  },
};
