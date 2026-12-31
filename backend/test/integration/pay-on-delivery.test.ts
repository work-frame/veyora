import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { sql } from 'kysely';
import { adminOrderPage, adminOrderResponse, type AdminOrderResponse } from '../../src/modules/orders/admin-orders.schemas.ts';
import { expireOverdueOrders } from '../../src/modules/orders/orders.service.ts';
import { silentLogger } from '../helpers.ts';
import { unique } from './catalog-fixtures.ts';
import { setUpShop, TEST_METHODS } from './checkout-fixtures.ts';
import { createHarness, type Reply } from './harness.ts';
import { assertStockConsistent, stock } from './order-fixtures.ts';

/** With the shop's own list of payment methods, exactly as in production. */
const h = await createHarness('pay_on_delivery');
after(async () => {
  await assertStockConsistent(h.db);
  await h.close();
});
const { admin, variant, customer, contact, buy, quote, fill, request, send } = await setUpShop(h);
beforeEach(() => h.resetLimits());
const item = await variant(500);
const COD = { paymentMethodId: 'pay_on_delivery' };

const see = async (id: string): Promise<AdminOrderResponse> => adminOrderResponse.parse((await admin.get(`/admin/orders/${id}`)).body.data);
const act = async (id: string, path: string, body: object): Promise<Reply> => admin.post(`/admin/orders/${id}/${path}`, { version: (await see(id)).version, ...body });
const ok = async (reply: Promise<Reply>) => {
  const res = await reply;
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return adminOrderResponse.parse(res.body.data);
};
const received = (amountKobo: number, extra: object = {}) => ({ amountKobo, note: 'Courier transfer, reference 77', confirm: true, ...extra });
const guestOrder = async () => {
  const email = `${unique('guest')}@example.test`;
  const browser = h.client();
  return { email, browser, order: await buy(browser, { [item.id]: 2 }, { ...COD, contact: { ...contact, email } }) };
};
async function deliver(id: string) {
  await ok(act(id, 'status', { status: 'confirmed' }));
  await ok(act(id, 'status', { status: 'processing' }));
  await ok(act(id, 'dispatch-details', { carrierName: 'Test Courier', trackingNumber: 'TRK-1' }));
  await ok(act(id, 'status', { status: 'shipped' }));
  return ok(act(id, 'status', { status: 'delivered' }));
}
const mails = async (to: string) => {
  await h.background.idle();
  return h.outbox.filter((m) => m.to === to);
};

test('the shop offers pay on delivery and nothing else', async () => {
  const client = h.client();
  await fill(client, { [item.id]: 1 });
  const { paymentMethods, quoteId } = await quote(client);
  assert.deepEqual(paymentMethods, [{ id: 'pay_on_delivery', name: 'Pay on delivery', payOnDelivery: true }]);
  for (const paymentMethodId of ['test_order', 'paystack', 'card', TEST_METHODS[0]?.id]) {
    const res = await send(client, request(quoteId, { paymentMethodId }));
    assert.deepEqual([res.status, Object.keys(res.body.error.fieldErrors)], [400, ['paymentMethodId']]);
  }
});

test('from order to recorded payment: due on delivery, and paid only when an administrator says so', async () => {
  const { client, email } = await customer();
  const before = await stock(h.db, item.id);
  const order = await buy(client, { [item.id]: 2 }, { ...COD, contact });
  assert.deepEqual([order.status, order.paymentStatus, order.payOnDelivery, order.isTestOrder, order.expiresAt, order.paymentMethod], ['pending', 'unpaid', true, false, null, 'Pay on delivery']);
  assert.equal(await stock(h.db, item.id), '500/2/498', `reserved, from ${before}`);
  const [mail] = await mails(email);
  assert.match(mail?.text ?? '', /Nothing has been paid yet\. You pay ₦[\d,]+(\.\d\d)? on delivery, once we have accepted your order\./);
  assert.doesNotMatch(mail?.subject ?? '', /TEST/);

  const listed = adminOrderPage.parse((await admin.get(`/admin/orders?paymentStatus=unpaid&search=${order.orderNumber}`)).body.data).items[0];
  assert.deepEqual([listed?.payOnDelivery, listed?.isTestOrder, listed?.paymentStatus], [true, false, 'unpaid']);

  const delivered = await deliver(order.id);
  assert.deepEqual([delivered.status, delivered.paymentStatus, delivered.canRecordPayment], ['delivered', 'unpaid', true], 'delivered is not paid');
  assert.match((await mails(email)).find((m) => /on its way/.test(m.subject))?.text ?? '', /Please have ₦[\d,]+(\.\d\d)? ready: you pay when your parcel arrives/);
  const left = await stock(h.db, item.id);
  assert.equal(left, '498/0/498');

  const paid = await ok(act(order.id, 'payment', received(order.totalKobo)));
  assert.deepEqual([paid.status, paid.paymentStatus, paid.canRecordPayment], ['delivered', 'paid', false]);
  const event = paid.history.at(-1);
  assert.deepEqual([event?.kind, event?.from, event?.to, event?.actor.kind, event?.actor.fullName], ['payment', 'unpaid', 'paid', 'administrator', 'Test Person']);
  assert.match(event?.note ?? '', /^₦[\d,]+(\.\d\d)? received on delivery\. Courier transfer, reference 77$/);
  assert.deepEqual(await stock(h.db, item.id), left, 'stock is not touched again');

  // A double click, with the old version, changes nothing more.
  assert.equal((await ok(admin.post(`/admin/orders/${order.id}/payment`, received(order.totalKobo, { version: delivered.version })))).history.length, paid.history.length);
  const seen = (await client.get(`/orders/${order.id}`)).body.data;
  assert.equal(seen.paymentStatus, 'paid');
  assert.ok(!JSON.stringify(seen).includes('reference 77'), 'the note is for administrators');
});

test('a payment is refused too early, with a wrong amount, without confirmation, or from an outdated page', async () => {
  const { order } = await guestOrder();
  const total = order.totalKobo;
  const refused = async (body: object, status: number, field?: string) => {
    await h.background.idle();
    const before = await see(order.id);
    const res = await act(order.id, 'payment', body);
    assert.equal(res.status, status, JSON.stringify(res.body));
    if (field) assert.ok(res.body.error.fieldErrors[field], JSON.stringify(res.body.error));
    assert.deepEqual(await see(order.id), before);
  };
  await refused(received(total), 409); // Pending.
  await ok(act(order.id, 'status', { status: 'confirmed' }));
  await ok(act(order.id, 'status', { status: 'processing' }));
  await ok(act(order.id, 'dispatch-details', { carrierName: 'Test Courier', trackingNumber: 'TRK-2' }));
  await ok(act(order.id, 'status', { status: 'shipped' }));
  await refused(received(total), 409); // On its way.
  const delivered = await ok(act(order.id, 'status', { status: 'delivered' }));
  for (const amount of [total - 1, total + 1, 1]) await refused(received(amount), 409, 'amountKobo');
  await refused(received(0), 400, 'amountKobo');
  await refused(received(total, { confirm: false }), 400, 'confirm');
  await refused(received(total, { note: '' }), 400, 'note');
  await refused(received(total, { paymentStatus: 'paid' }), 400);
  await refused(received(total, { version: delivered.version - 1 }), 409, 'version');
  await refused({ status: 'cancelled', reason: 'x', confirm: true }, 400);
});

test('only an administrator can record a payment, and two at once record it once', async () => {
  const { order, browser } = await guestOrder();
  const { client } = await customer();
  const { version } = await deliver(order.id);
  for (const [who, status] of [[h.client(), 401], [browser, 401], [client, 403]] as const) {
    assert.equal((await who.post(`/admin/orders/${order.id}/payment`, received(order.totalKobo, { version }))).status, status);
  }
  assert.equal((await see(order.id)).paymentStatus, 'unpaid');
  const both = await Promise.all([1, 2].map(() => admin.post(`/admin/orders/${order.id}/payment`, received(order.totalKobo, { version }))));
  assert.deepEqual(both.map((r) => r.status), [200, 200]);
  assert.equal((await see(order.id)).history.filter((e) => e.kind === 'payment').length, 1);
});

test('it never expires by itself, a repeated request places it once, and cancelling returns the stock', async () => {
  const before = await stock(h.db, item.id);
  const { client } = await customer();
  await fill(client, { [item.id]: 3 });
  const body = request((await quote(client)).quoteId, { ...COD, contact });
  const key = unique('key');
  const [first, again] = [await send(client, body, key), await send(client, body, key)];
  assert.deepEqual([first.status, again.body.data.id], [201, first.body.data.id]);
  const id = first.body.data.id;
  await expireOverdueOrders(h.db, silentLogger);
  assert.equal((await see(id)).status, 'pending');
  const cancelled = await client.post(`/orders/${id}/cancel`, { confirm: true });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.deepEqual([cancelled.body.data.status, cancelled.body.data.paymentStatus], ['cancelled', 'unpaid']);
  assert.deepEqual(await stock(h.db, item.id), before);
  assert.equal((await act(id, 'payment', received(first.body.data.totalKobo))).status, 409);

  // Once accepted, only an administrator can cancel.
  const accepted = await guestOrder();
  await ok(act(accepted.order.id, 'status', { status: 'confirmed' }));
  await ok(act(accepted.order.id, 'status', { status: 'cancelled', reason: 'Customer called', confirm: true }));
  assert.deepEqual(await stock(h.db, item.id), before);
});

test('the database itself keeps an online order from being called unpaid on delivery', async () => {
  const { order } = await guestOrder();
  await assert.rejects(sql`UPDATE orders SET pay_on_delivery = false WHERE id = ${order.id}`.execute(h.db), /How an order is paid cannot change|terms of an order/);
  await assert.rejects(sql`UPDATE orders SET payment_status = 'refunded' WHERE id = ${order.id}`.execute(h.db), /payment cannot go from/);
});
