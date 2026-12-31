import assert from 'node:assert/strict';
import test from 'node:test';

const calls = [];
let answers = [];
globalThis.fetch = async (url, { method, headers, body }) => {
  calls.push({ url, method, key: headers['Idempotency-Key'], body: body && JSON.parse(body) });
  const answer = answers.shift();
  if (answer === 'offline') throw new TypeError('offline');
  return { status: answer.ok ? 200 : 409, json: async () => answer };
};
const ok = (data) => ({ ok: true, data, error: null });
const refused = (code) => ({ ok: false, data: null, error: { code, message: code } });
const { checkoutService } = await import('../js/services/checkout.service.js');
const { orderService } = await import('../js/services/order.service.js');
const expect = (...list) => { calls.length = 0; answers = list; };

test('an order is never sent with a second key while its answer is unknown', async () => {
  const order = { quoteId: 'a', customerNote: '' };
  expect('offline', 'offline', refused('SERVICE_UNAVAILABLE'), ok({ id: 1 }));
  assert.equal((await checkoutService.placeOrder(order)).error.code, 'NETWORK_ERROR');
  await checkoutService.placeOrder({ ...order });
  await checkoutService.placeOrder({ ...order });
  assert.equal(calls.length, 4);
  assert.equal(new Set(calls.map((c) => c.key)).size, 1);
  assert.match(calls[0].key, /^[\w-]{36}$/);
});

test('a changed order gets its own key, and a refusal is not repeated by itself', async () => {
  expect(refused('CONFLICT'), ok({}));
  await checkoutService.placeOrder({ quoteId: 'b' });
  assert.equal(calls.length, 1);
  await checkoutService.placeOrder({ quoteId: 'c' });
  assert.notEqual(calls[0].key, calls[1].key);
});

test('a quote never asks for a method without an area', async () => {
  expect(ok({}), ok({}), ok({}), ok({}));
  await checkoutService.getQuote();
  await checkoutService.getQuote({ areaId: '', methodId: 'm' });
  await checkoutService.getQuote({ areaId: 'a', methodId: '' });
  await checkoutService.getQuote({ areaId: 'a', methodId: 'm' });
  assert.deepEqual(calls.map((c) => c.body), [{}, {}, { areaId: 'a' }, { areaId: 'a', methodId: 'm' }]);
});

test('tokens are sent in the body, never in an address', async () => {
  expect(ok({}), ok({}), ok({}));
  await orderService.openByLink('SECRET');
  await orderService.checkCancellation('SECRET');
  await orderService.confirmCancellation('SECRET');
  assert.ok(calls.every((c) => !c.url.includes('SECRET') && c.body.token === 'SECRET'));
  assert.equal(calls[2].body.confirm, true);
});
