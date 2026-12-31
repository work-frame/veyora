import assert from 'node:assert/strict';
import test from 'node:test';

const calls = [];
let answers = [];
globalThis.fetch = async (url, { method, headers, body }) => {
  calls.push({ url, method, headers, body: body && JSON.parse(body) });
  const answer = answers.shift();
  if (answer === 'offline') throw new TypeError('offline');
  await new Promise((resolve) => setTimeout(resolve, 5));
  return { status: answer.ok ? 200 : 409, json: async () => answer };
};
const ok = (data) => ({ ok: true, data, error: null });
const { on } = await import('../js/core/events.js');
const { apiCatalogService: catalog } = await import('../js/services/catalog.api.js');
const { apiCartService: cart } = await import('../js/services/cart.api.js');
const expect = (...list) => { calls.length = 0; answers = list; };

test('filters that are not set are left out of the request', async () => {
  expect(ok({}), ok({}));
  await catalog.listProducts({ search: '', categorySlug: '', minPriceKobo: null, maxPriceKobo: null, inStockOnly: false, sort: 'featured', page: 1, pageSize: 8 });
  assert.equal(calls[0].url, '/api/v1/products?sort=featured&page=1&pageSize=8');
  await catalog.listProducts({ search: 'a & b', minPriceKobo: 0, maxPriceKobo: 5000, inStockOnly: true, featured: true });
  assert.equal(calls[1].url, '/api/v1/products?search=a+%26+b&minPriceKobo=0&maxPriceKobo=5000&inStockOnly=true&featured=true');
});

test('one page asks for the categories once, but again after a failure', async () => {
  expect('offline', ok([1]));
  assert.equal((await catalog.listCategories()).ok, false);
  const results = await Promise.all([catalog.listCategories(), catalog.listCategories()]);
  assert.deepEqual(results.map((r) => r.data), [[1], [1]]);
  assert.equal(calls.length, 2);
});

test('adding is tried again with the same key when no answer arrives, and only then', async () => {
  expect('offline', ok({ itemCount: 2 }));
  let updated = null;
  on('cart:updated', (c) => { updated = c; });
  assert.ok((await cart.addItem('v1', 2)).ok);
  assert.equal(calls.length, 2);
  assert.match(calls[0].headers['Idempotency-Key'], /^[\w-]{36}$/);
  assert.equal(calls[0].headers['Idempotency-Key'], calls[1].headers['Idempotency-Key']);
  assert.deepEqual(calls[1].body, { variantId: 'v1', quantity: 2 });
  assert.deepEqual(updated, { itemCount: 2 });

  updated = null;
  const first = calls[0].headers['Idempotency-Key'];
  expect({ ok: false, data: null, error: { code: 'OUT_OF_STOCK', message: 'Only 1 left.' } });
  assert.equal((await cart.addItem('v1', 2)).error.code, 'OUT_OF_STOCK');
  assert.equal(calls.length, 1);
  assert.notEqual(calls[0].headers['Idempotency-Key'], first);
  assert.equal(updated, null);
});

test('a guest cart is merged once, and what could not be kept is announced once', async () => {
  const announced = [];
  on('cart:merged', (a) => announced.push(a));
  const guest = ok({ itemCount: 0, canMergeGuestCart: true });
  const adjustments = [{ name: 'Mug', quantity: 1, requestedQuantity: 3 }];
  expect(guest, guest, ok({ cart: { itemCount: 1 }, adjustments }));
  const both = await Promise.all([cart.getCart(), cart.getCart()]);
  assert.deepEqual(both.map((r) => r.data.itemCount), [1, 1]);
  assert.deepEqual(calls.map((c) => `${c.method} ${c.url}`), ['GET /api/v1/cart', 'GET /api/v1/cart', 'POST /api/v1/cart/merge']);
  assert.deepEqual(announced, [adjustments]);
});

test('a failed merge still shows the account\'s own cart', async () => {
  expect(ok({ itemCount: 4, canMergeGuestCart: true }), { ok: false, data: null, error: { code: 'CONFLICT', message: 'x' } });
  assert.equal((await cart.getCart()).data.itemCount, 4);
});
