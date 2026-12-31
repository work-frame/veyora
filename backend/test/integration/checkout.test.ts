import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { sql } from 'kysely';
import { orderResponse } from '../../src/modules/orders/orders.schemas.ts';
import { createOrderNumber } from '../../src/modules/checkout/checkout.service.ts';
import { NEW_ORDER_LIMIT } from '../../src/modules/checkout/checkout.routes.ts';
import { setUpShop, TEST_METHODS } from './checkout-fixtures.ts';
import { tshirt } from './catalog-fixtures.ts';
import { createHarness, type Client, type Reply } from './harness.ts';
import { assertStockConsistent, bypassingTriggers, stock } from './order-fixtures.ts';

const h = await createHarness('checkout', { paymentMethods: TEST_METHODS });
after(async () => {
  await assertStockConsistent(h.db);
  await h.close();
});
const shop = await setUpShop(h);
const { admin, delivery, area, method, variant, customer, fill, quote, request, send, contact, buy } = shop;
beforeEach(async () => {
  await h.resetLimits();
  // Guests in these tests share an email address, which has its own limits.
  await bypassingTriggers(h.db, (tx) => sql`UPDATE orders SET customer_email = 'old-' || id || '@example.test' WHERE user_id IS NULL`.execute(tx));
});

const orderCount = async () => (await sql<{ n: number }>`SELECT count(*) AS n FROM orders`.execute(h.db)).rows[0]?.n;
const cartSize = async (client: Client) => (await client.get('/cart')).body.data.itemCount;
/** The request is refused, and nothing at all has happened. */
async function refused(client: Client, items: string[], run: () => Promise<Reply>, status: number, code: string, field?: string): Promise<Reply> {
  const state = async () => [await orderCount(), await cartSize(client), await Promise.all(items.map((id) => stock(h.db, id)))];
  const before = await state();
  const res = await run();
  assert.deepEqual([res.status, res.body.error?.code], [status, code], JSON.stringify(res.body));
  if (field) assert.ok(res.body.error.fieldErrors?.[field], `${field}: ${JSON.stringify(res.body.error)}`);
  assert.deepEqual(await state(), before);
  return res;
}

test('a quote shows the exact cost and changes nothing', async () => {
  const guest = h.client();
  const [a, b] = [await variant(10, { priceKobo: 150_050 }), await variant(10, { priceKobo: 99 })];
  await fill(guest, { [a.id]: 3, [b.id]: 1 });
  const before = await h.db.selectFrom('product_variants').selectAll().orderBy('id').execute();

  const first = await quote(guest, {});
  assert.deepEqual([first.subtotalKobo, first.deliveryOptions, first.delivery, first.totalKobo, first.quoteId, first.problems], [450_249, [], null, null, null, []]);
  const options = await quote(guest, { areaId: area.id });
  assert.deepEqual(options.deliveryOptions.map((o) => [o.methodId, o.feeKobo, o.minDays, o.maxDays]), [[method.id, 123_400, 2, 5]]);
  assert.equal(options.totalKobo, null);

  const full = await quote(guest);
  assert.deepEqual([full.subtotalKobo, full.delivery?.feeKobo, full.totalKobo], [450_249, 123_400, 573_649]);
  assert.deepEqual([full.delivery?.state, full.delivery?.areaName, full.delivery?.name], ['Lagos', area.name, method.name]);
  assert.deepEqual(full.paymentMethods, TEST_METHODS.map(({ id, name, payOnDelivery }) => ({ id, name, payOnDelivery })));
  assert.match(full.quoteId ?? '', /^[0-9a-f]{64}$/);
  assert.equal((await quote(guest)).quoteId, full.quoteId, 'the same as long as nothing changes');
  assert.deepEqual(await h.db.selectFrom('product_variants').selectAll().orderBy('id').execute(), before);
});

test('a quote with a problem says what it is, and cannot be ordered', async () => {
  const empty = await quote(h.client());
  assert.deepEqual([empty.problems.map((p) => p.reason), empty.quoteId, empty.totalKobo], [['empty_cart'], null, null]);

  const guest = h.client();
  const [gone, short, archived] = [await variant(5), await variant(5), await variant(5)];
  await fill(guest, { [gone.id]: 1, [short.id]: 4, [archived.id]: 1 });
  await buy(h.client(), { [gone.id]: 5, [short.id]: 2 });
  await admin.delete(`/admin/products/${archived.productId}`);
  const res = await quote(guest);
  assert.deepEqual(Object.fromEntries(res.problems.map((p) => [p.variantId, p.reason])), {
    [gone.id]: 'out_of_stock', [short.id]: 'insufficient_stock', [archived.id]: 'unavailable',
  });
  assert.deepEqual([res.quoteId, res.totalKobo, res.subtotalKobo], [null, null, 0]);
  assert.equal(res.items.find((i) => i.variantId === archived.id)?.unitPriceKobo, null, 'prices of withdrawn products stay private');

  const nowhere = '00000000-0000-4000-8000-000000000000';
  assert.deepEqual((await quote(h.client(), { areaId: nowhere })).problems.map((p) => p.reason), ['empty_cart', 'area_not_served']);
  assert.deepEqual((await quote(h.client(), { areaId: area.id, methodId: nowhere })).problems.map((p) => p.reason), ['empty_cart', 'method_not_offered']);
  for (const body of [{ methodId: method.id }, { areaId: 'x' }, { areaId: area.id, feeKobo: 0 }]) {
    assert.equal((await guest.post('/checkout/quote', body)).status, 400, JSON.stringify(body));
  }
});

test('a guest orders: everything is copied, stock is reserved, and the cart is emptied', async () => {
  const guest = h.client();
  const shirt = (await admin.post('/admin/products', { categoryId: shop.category.id, status: 'active', ...tshirt() })).body.data;
  const chosen = shirt.variants[0];
  const plain = await variant(10, { priceKobo: 100_000 });
  await fill(guest, { [chosen.id]: 2, [plain.id]: 1 });
  const shown = await quote(guest);
  const started = Date.now();
  const res = await send(guest, request(shown.quoteId));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const order = orderResponse.parse(res.body.data);

  assert.match(order.orderNumber, /^VYR-\d{4}-[2-9A-HJKMNP-Z]{6}$/);
  assert.deepEqual([order.status, order.paymentStatus, order.canCancel, order.cancelReason], ['pending', 'pending', true, null]);
  assert.deepEqual([order.subtotalKobo, order.deliveryFeeKobo, order.totalKobo, order.itemCount], [2_300_000, 123_400, 2_423_400, 3]);
  assert.equal(order.totalKobo, shown.totalKobo, 'exactly what was shown');
  assert.deepEqual(order.shippingAddressSnapshot, { recipientName: 'Ada Obi', phone: '0803 123 4567', street: '12 Allen Avenue', landmark: 'Near the bank', city: 'Ikeja', state: 'Lagos' });
  assert.deepEqual([order.customerEmail, order.customerNote, order.paymentMethod, order.deliveryMethod], ['ada@example.test', 'Call first', 'Test online payment', method.name]);
  assert.deepEqual(order.delivery, { areaName: area.name, areaCovers: 'Allen, Opebi', description: '', minDays: 2, maxDays: 5 });
  const copied = order.items.find((i) => i.variantId === chosen.id);
  assert.deepEqual([copied?.nameSnapshot, copied?.sku, copied?.options, copied?.unitPriceKobo, copied?.lineTotalKobo], [shirt.name, chosen.sku, chosen.options, 1_100_000, 2_200_000]);
  const minutes = (new Date(order.expiresAt ?? 0).getTime() - started) / 60_000;
  assert.ok(minutes > 59.9 && minutes < 60.2, `expires after ${minutes} minutes`);

  assert.deepEqual([await stock(h.db, chosen.id), await stock(h.db, plain.id)], ['5/2/3', '10/1/9']);
  assert.equal(await cartSize(guest), 0);
  const events = await h.db.selectFrom('order_events').select(['kind', 'from_value', 'to_value', 'actor_kind', 'actor_user_id']).where('order_id', '=', order.id).execute();
  assert.deepEqual(events, [{ kind: 'placed', from_value: null, to_value: null, actor_kind: 'guest', actor_user_id: null }]);
  const row = await h.db.selectFrom('orders').selectAll().where('id', '=', order.id).executeTakeFirstOrThrow();
  assert.deepEqual([row.user_id, row.delivery_area_terms, row.delivery_method_terms, row.delivery_rate_terms], [null, 1, 1, 1]);
  assert.ok(!JSON.stringify(res.body).includes(row.guest_token_hash?.toString('hex') ?? 'missing'));
});

test('a signed-in customer orders with the email of the account', async () => {
  const { client, email, userId } = await customer();
  const item = await variant();
  await fill(client, { [item.id]: 1 });
  const { quoteId } = await quote(client);
  await refused(client, [item.id], () => send(client, request(quoteId, { contact: { ...contact, email: 'other@example.test' } })), 400, 'VALIDATION_ERROR', 'contact.email');
  const res = await send(client, request(quoteId, { contact: { ...contact, email: email.toUpperCase() }, paymentMethodId: 'test_on_delivery' }));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.deepEqual([res.body.data.customerEmail, res.body.data.paymentStatus, res.body.data.expiresAt], [email, 'unpaid', null]);
  const row = await h.db.selectFrom('orders').selectAll().where('id', '=', res.body.data.id).executeTakeFirstOrThrow();
  assert.deepEqual([row.user_id, row.guest_token_hash], [userId, null]);
});

test('an order never changes when the shop does', async () => {
  const { client } = await customer();
  const item = await variant(10, { priceKobo: 100_000 });
  const order = await buy(client, { [item.id]: 2 }, { contact });
  const wide = await delivery.addArea('Lagos');
  const extra = await delivery.addMethod();
  const [saved] = await delivery.saveRates(delivery.rate(wide, extra));
  assert.ok(saved);

  const current = (await delivery.config()).rates.find((r) => r.areaId === area.id && r.methodId === method.id);
  await delivery.saveRates(delivery.rate(area, method, { feeKobo: 999_900, minDays: 9, maxDays: 9, version: current?.version }));
  const product = (await admin.get(`/admin/products/${item.productId}`)).body.data;
  const edited = await admin.patch(`/admin/products/${item.productId}`, { name: 'Renamed', priceKobo: 5, version: product.version });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  await admin.delete(`/admin/products/${item.productId}`);
  assert.deepEqual((await client.get(`/orders/${order.id}`)).body.data, order);

  const restored = (await delivery.config()).rates.find((r) => r.areaId === area.id && r.methodId === method.id);
  await delivery.saveRates(delivery.rate(area, method, { version: restored?.version }));
});

test('an outdated quote is refused, whatever changed, and the new one works', async () => {
  const guest = h.client();
  const [item, second] = [await variant(20, { priceKobo: 100_000 }), await variant()];
  await fill(guest, { [item.id]: 2 });
  const rateVersion = async () => (await delivery.config()).rates.find((r) => r.areaId === area.id && r.methodId === method.id)?.version;
  const areaNow = async () => (await delivery.config()).areas.find((a) => a.id === area.id);
  const setPrice = (priceKobo: number) => admin.patch(`/admin/products/${item.productId}`, { priceKobo });
  const changes: [string, () => Promise<unknown>][] = [
    ['a higher price', () => setPrice(100_001)],
    ['a lower price', () => setPrice(99_999)],
    ['the delivery fee', async () => delivery.saveRates(delivery.rate(area, method, { feeKobo: 1, version: await rateVersion() }))],
    ['a lower fee', async () => delivery.saveRates(delivery.rate(area, method, { feeKobo: 0, confirmFree: true, version: await rateVersion() }))],
    ['the delivery days', async () => delivery.saveRates(delivery.rate(area, method, { maxDays: 6, version: await rateVersion() }))],
    ['what the area covers', async () => admin.patch(`/admin/delivery/areas/${area.id}`, { covers: 'Allen only', changesTerms: true, version: (await areaNow())?.version })],
    ['the quantity', () => guest.patch(`/cart/items/${item.id}`, { quantity: 3 })],
    ['another item', () => fill(guest, { [second.id]: 1 })],
  ];
  for (const [what, change] of changes) {
    const { quoteId } = await quote(guest);
    const done = (await change()) as Reply | undefined;
    if (done && 'status' in done) assert.equal(done.status, 200, `${what}: ${JSON.stringify(done.body)}`);
    await refused(guest, [item.id, second.id], () => send(guest, request(quoteId)), 409, 'CONFLICT', 'quoteId');
  }
  // A wording edit does not trouble the customer (D27).
  const { quoteId } = await quote(guest);
  await admin.patch(`/admin/delivery/areas/${area.id}`, { covers: 'Allen, only', changesTerms: false, changeNote: 'Comma', version: (await areaNow())?.version });
  const res = await send(guest, request(quoteId));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.data.delivery.areaCovers, 'Allen, only');
  await delivery.saveRates(delivery.rate(area, method, { version: await rateVersion() }));
});

test('nobody can use another customer\'s quote, or invent one', async () => {
  const item = await variant();
  const [one, other] = [h.client(), await customer()];
  await fill(one, { [item.id]: 1 });
  await fill(other.client, { [item.id]: 1 });
  const { quoteId } = await quote(one);
  await refused(other.client, [item.id], () => send(other.client, request(quoteId, { contact })), 409, 'CONFLICT', 'quoteId');
  await refused(one, [item.id], () => send(one, request('0'.repeat(64))), 409, 'CONFLICT', 'quoteId');
  // A session that ends during checkout does not turn into a guest order.
  const mine = (await quote(other.client)).quoteId;
  await other.client.post('/auth/logout');
  await refused(other.client, [item.id], () => send(other.client, request(mine)), 409, 'CONFLICT');
});

test('invalid requests are refused, and prices are never accepted', async () => {
  const guest = h.client();
  const item = await variant();
  await fill(guest, { [item.id]: 1 });
  const { quoteId } = await quote(guest);
  const good = request(quoteId);
  const cases: [object, string?][] = [
    [{ totalKobo: 1 }], [{ deliveryFeeKobo: 0 }], [{ items: [] }], [{ userId: 'x' }],
    [{ contact: { ...good.contact, isAdmin: true } }],
    [{ contact: contact }, 'contact.email'],
    [{ contact: { ...good.contact, email: 'nope' } }, 'contact.email'],
    [{ contact: { ...good.contact, phone: '12345' } }, 'contact.phone'],
    [{ contact: { ...good.contact, fullName: 'A' } }, 'contact.fullName'],
    [{ shippingAddress: { ...good.shippingAddress, street: 'x' } }, 'shippingAddress.street'],
    [{ shippingAddress: { ...good.shippingAddress, state: 'Atlantis' } }, 'shippingAddress.state'],
    [{ shippingAddress: { ...good.shippingAddress, state: 'Oyo' } }, 'shippingAddress.state'],
    [{ customerNote: 'x'.repeat(501) }, 'customerNote'],
    [{ paymentMethodId: 'free' }, 'paymentMethodId'],
    [{ quoteId: null }, 'quoteId'], [{ areaId: 'x' }, 'areaId'], [{ methodId: undefined }, 'methodId'],
  ];
  for (const [change, field] of cases) {
    await h.resetLimits();
    await refused(guest, [item.id], () => send(guest, { ...good, ...change }), 400, 'VALIDATION_ERROR', field);
  }
  await refused(guest, [item.id], () => guest.post('/orders', good), 400, 'VALIDATION_ERROR', 'idempotency-key');
  await refused(guest, [item.id], () => guest.request('POST', '/orders', good, { 'idempotency-key': 'k', origin: 'https://evil.example' }), 403, 'FORBIDDEN');
});

test('stock and delivery that disappear after the quote are refused with every reason', async () => {
  const guest = h.client();
  const [gone, short, fine] = [await variant(1), await variant(5), await variant(5)];
  await fill(guest, { [gone.id]: 1, [short.id]: 5, [fine.id]: 1 });
  const { quoteId } = await quote(guest);
  await buy((await customer()).client, { [gone.id]: 1, [short.id]: 1 }, { contact });
  const res = await refused(guest, [gone.id, short.id, fine.id], () => send(guest, request(quoteId)), 409, 'OUT_OF_STOCK', `items.${gone.id}`);
  assert.deepEqual(Object.keys(res.body.error.fieldErrors).sort(), [`items.${gone.id}`, `items.${short.id}`].sort());

  await guest.delete('/cart');
  await fill(guest, { [fine.id]: 1 });
  const again = await quote(guest);
  const rateOff = (await delivery.config()).rates.find((r) => r.areaId === area.id && r.methodId === method.id);
  const other = await delivery.addMethod();
  await delivery.saveRates(delivery.rate(area, other), delivery.rate(area, method, { isActive: false, version: rateOff?.version }));
  await refused(guest, [fine.id], () => send(guest, request(again.quoteId)), 409, 'CONFLICT', 'methodId');
  await delivery.switchState('Lagos', false);
  await refused(guest, [fine.id], () => send(guest, request(again.quoteId)), 409, 'CONFLICT', 'areaId');
  await delivery.switchState('Lagos', true);
  await delivery.saveRates(delivery.rate(area, method, { version: (rateOff?.version ?? 0) + 1 }));
  const res2 = await send(guest, request(again.quoteId));
  assert.equal(res2.status, 201, 'the same terms again, so the quote is valid again');
});

test('a repeated request returns the same order, even after everything has changed', async () => {
  const guest = h.client();
  const item = await variant(10, { priceKobo: 100_000 });
  await fill(guest, { [item.id]: 2 });
  const body = request((await quote(guest)).quoteId);
  const first = await send(guest, body, 'same-key');
  await admin.patch(`/admin/products/${item.productId}`, { priceKobo: 1 });
  const before = await orderCount();
  const repeats = await Promise.all(Array.from({ length: 4 }, () => send(guest, body, 'same-key')));
  assert.deepEqual(repeats.map((r) => [r.status, r.body.data.id]), Array(4).fill([201, first.body.data.id]));
  // Even without the cart, which may have expired meanwhile.
  await h.db.deleteFrom('carts').where('guest_token_hash', 'is not', null).execute();
  assert.equal((await send(guest, body, 'same-key')).body.data.id, first.body.data.id);
  assert.equal(await orderCount(), before);
  assert.equal(await stock(h.db, item.id), '10/2/8');

  const changed = await send(guest, { ...body, customerNote: 'Something else' }, 'same-key');
  assert.deepEqual([changed.status, changed.body.error.code], [409, 'CONFLICT']);
  // The key means nothing to anyone else.
  const stranger = h.client();
  const theirs = await variant();
  await fill(stranger, { [theirs.id]: 1 });
  const own = await send(stranger, request((await quote(stranger)).quoteId), 'same-key');
  assert.equal(own.status, 201);
  assert.notEqual(own.body.data.id, first.body.data.id);
});

test('one customer cannot hold much stock with unpaid orders', async () => {
  const item = await variant(100);
  const { client } = await customer();
  const orders = [];
  for (let i = 0; i < 3; i += 1) orders.push(await buy(client, { [item.id]: 1 }, { contact }));
  await fill(client, { [item.id]: 1 });
  const body = async () => request((await quote(client)).quoteId, { contact });
  await refused(client, [item.id], async () => send(client, await body()), 409, 'CONFLICT');
  assert.equal((await client.post(`/orders/${orders[0]?.id}/cancel`, { confirm: true })).status, 200);
  assert.equal((await send(client, await body())).status, 201);
  for (const o of orders.slice(1)) await client.post(`/orders/${o.id}/cancel`, { confirm: true });
  await buy(client, { [item.id]: 1 }, { contact });
  await fill(client, { [item.id]: 1 });
  await refused(client, [item.id], async () => send(client, await body()), 429, 'RATE_LIMITED'); // The sixth in an hour.

  // Guests are recognised by email, across browsers, and are told nothing about it.
  for (let i = 0; i < 3; i += 1) await buy(h.client(), { [item.id]: 1 });
  const fourth = h.client();
  await fill(fourth, { [item.id]: 1 });
  const upper = request((await quote(fourth)).quoteId, { contact: { ...contact, email: 'ADA@example.test' } });
  await refused(fourth, [item.id], () => send(fourth, upper), 429, 'RATE_LIMITED');
  // Which does not affect an account with the same address.
  await h.createUser('ada@example.test');
  await buy(await h.signIn('ada@example.test'), { [item.id]: 1 }, { contact });

  await h.resetLimits();
  const guest = h.client();
  for (let i = 0; i < NEW_ORDER_LIMIT.limit; i += 1) assert.notEqual((await send(guest, request('0'.repeat(64)))).status, 429);
  assert.equal((await send(guest, request('0'.repeat(64)))).status, 429);
});

test('the largest possible order is still exact', async () => {
  const guest = h.client();
  const item = await variant(999, { priceKobo: 99_999_999 });
  const order = await buy(guest, { [item.id]: 999 });
  assert.deepEqual([order.subtotalKobo, order.totalKobo], [99_899_999_001, 99_900_122_401]);
});

test('order numbers use Nigerian time and no look-alikes', () => {
  assert.match(createOrderNumber(new Date('2026-12-31T23:30:00Z')), /^VYR-2701-/);
  const seen = new Set(Array.from({ length: 2000 }, () => createOrderNumber()));
  assert.ok(seen.size > 1990);
  for (const n of seen) assert.match(n.slice(9), /^[2-9A-HJKMNP-Z]{6}$/);
});

test('without an approved payment method, nothing can be ordered', async () => {
  const { withServer, silentLogger, testEnv, testImages } = await import('../helpers.ts');
  const { createApp } = await import('../../src/app.ts');
  const { Client: Browser } = await import('./harness.ts');
  const item = await variant();
  const app = createApp({ env: testEnv, logger: silentLogger, db: h.db, mailer: { send: async () => {} }, background: h.background, images: testImages, paymentMethods: [] });
  await withServer(app, async (url) => {
    const guest = new Browser(url);
    await fill(guest, { [item.id]: 1 });
    const shown = await quote(guest);
    assert.deepEqual(shown.paymentMethods, []);
    for (const paymentMethodId of ['test_online', 'pay_on_delivery', 'online_card_transfer']) {
      await refused(guest, [item.id], () => send(guest, request(shown.quoteId, { paymentMethodId })), 503, 'SERVICE_UNAVAILABLE');
    }
  });
});
