import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { after, beforeEach, test } from 'node:test';
import { sql } from 'kysely';
import { pino } from 'pino';
import { createApp } from '../../src/app.ts';
import { createDatabase, type Database } from '../../src/db/pool.ts';
import { Background } from '../../src/lib/background.ts';
import { adminOrderPage, adminOrderResponse, type AdminOrderResponse } from '../../src/modules/orders/admin-orders.schemas.ts';
import { createOrderEmailSender, RETRY_AFTER } from '../../src/modules/orders/order-email-sender.ts';
import type { OrderResponse } from '../../src/modules/orders/orders.schemas.ts';
import { expireOverdueOrders } from '../../src/modules/orders/orders.service.ts';
import { silentLogger, testEnv, testImages, withServer } from '../helpers.ts';
import { unique } from './catalog-fixtures.ts';
import { setUpShop, TEST_METHODS } from './checkout-fixtures.ts';
import { Client, createHarness, type Reply } from './harness.ts';
import { apply, assertStockConsistent, bypassingTriggers, makeOverdue, stock } from './order-fixtures.ts';

const h = await createHarness('admin_orders', { paymentMethods: TEST_METHODS });
after(async () => {
  await assertStockConsistent(h.db);
  await h.close();
});
const { admin, area, method, variant, customer, contact, buy, delivery } = await setUpShop(h);
const me = (await admin.get('/me')).body.data as { id: string; fullName: string };
beforeEach(() => h.resetLimits());
const item = await variant(900);
const ON_DELIVERY = { paymentMethodId: 'test_on_delivery' };

const see = async (id: string): Promise<AdminOrderResponse> => {
  const res = await admin.get(`/admin/orders/${id}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return adminOrderResponse.parse(res.body.data);
};
/** Sends what a page would: the version it shows, unless the test says otherwise. */
const act = async (id: string, path: string, body: object, as: Client = admin): Promise<Reply> =>
  as.post(`/admin/orders/${id}/${path}`, ['notes', 'revoke-access', 'emails'].includes(path) ? body : { version: (await see(id)).version, ...body });
const done = async (reply: Promise<Reply>): Promise<AdminOrderResponse> => {
  const res = await reply;
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return adminOrderResponse.parse(res.body.data);
};
/** Refused, and the order, its history, emails and stock are exactly as before. */
async function refused(id: string, run: () => Promise<Reply>, status: number, field?: string): Promise<Reply> {
  await h.background.idle();
  const state = async () => (await sql<{ all: string }>`SELECT concat((SELECT to_jsonb(o) FROM orders o WHERE id = ${id}), (SELECT json_agg(e ORDER BY id) FROM order_events e WHERE order_id = ${id}),
    (SELECT json_agg(m ORDER BY id) FROM order_emails m WHERE order_id = ${id}), (SELECT json_agg(a ORDER BY id) FROM order_access a WHERE order_id = ${id}), ${await stock(h.db, item.id)}::text) AS all`.execute(h.db)).rows[0]?.all;
  const before = await state();
  const res = await run();
  assert.equal(res.status, status, JSON.stringify(res.body));
  if (field) assert.ok(res.body.error.fieldErrors?.[field], `${field}: ${JSON.stringify(res.body.error)}`);
  assert.equal(await state(), before);
  return res;
}
const guestOrder = async (extra: object = {}) => {
  await h.resetLimits();
  const email = `${unique('guest')}@example.test`;
  const browser = h.client();
  return { email, browser, order: await buy(browser, { [item.id]: 2 }, { contact: { ...contact, email }, ...extra }) };
};
const DISPATCH = { carrierName: 'Test Courier', trackingNumber: 'TRK-1' };
/** Takes a pay-on-delivery order as far as asked, through the API. */
async function orderAt(status: 'pending' | 'confirmed' | 'processing' | 'shipped' | 'delivered') {
  const guest = await guestOrder(ON_DELIVERY);
  const steps = ['confirmed', 'processing', 'shipped', 'delivered'];
  for (const next of steps.slice(0, steps.indexOf(status) + 1)) {
    if (next === 'shipped') await done(act(guest.order.id, 'dispatch-details', DISPATCH));
    await done(act(guest.order.id, 'status', { status: next }));
  }
  return guest;
}
const lastMail = async (to: string) => {
  await h.background.idle();
  return h.outbox.findLast((m) => m.to === to);
};
const historyOf = (o: AdminOrderResponse) => o.history.map((e) => [e.kind, e.from, e.to, e.actor.kind]);

test('only administrators reach any of it', async () => {
  const { order, browser } = await guestOrder();
  const { client } = await customer();
  const paths = ['status', 'dispatch-details', 'address-correction', 'contact-email', 'delivery-arrangements', 'notes', 'revoke-access', 'emails'];
  for (const [who, expected] of [[h.client(), 401], [browser, 401], [client, 403]] as const) {
    assert.equal((await who.get('/admin/orders')).status, expected);
    assert.equal((await who.get(`/admin/orders/${order.id}`)).status, expected);
    for (const path of paths) await refused(order.id, () => who.post(`/admin/orders/${order.id}/${path}`, { status: 'cancelled', confirm: true, reason: 'Hacked', note: 'Hacked', version: 1 }), expected);
  }
  await refused(order.id, () => admin.request('POST', `/admin/orders/${order.id}/notes`, { note: 'From elsewhere' }, { origin: 'https://evil.example' }), 403);
  for (const id of ['00000000-0000-4000-8000-000000000000', 'nonsense']) {
    assert.equal((await admin.get(`/admin/orders/${id}`)).status, 404);
    for (const path of paths) assert.ok([400, 404].includes((await admin.post(`/admin/orders/${id}/${path}`, { note: 'Nothing here' })).status));
    assert.equal((await admin.post(`/admin/orders/${id}/notes`, { note: 'Nothing here' })).status, 404);
  }
  // The role is read again for every request.
  const id = await h.createUser('former@example.test', 'admin');
  const former = await h.signIn('former@example.test');
  assert.equal((await former.get('/admin/orders')).status, 200);
  await h.db.updateTable('users').set({ role: 'customer' }).where('id', '=', id).execute();
  await refused(order.id, () => former.post(`/admin/orders/${order.id}/notes`, { note: 'Still here' }), 403);
});

test('the list can be searched, filtered, sorted and paged', async () => {
  const { client, email } = await customer();
  const [first, second] = [await buy(client, { [item.id]: 1 }, { contact: { ...contact, fullName: 'Zainab 100%_Test' } }), await buy(client, { [item.id]: 3 }, { contact })];
  await done(act(first.id, 'status', { status: 'cancelled', confirm: true, reason: 'Test' }));
  const list = async (query: string) => {
    const res = await admin.get(`/admin/orders?${query}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return adminOrderPage.parse(res.body.data);
  };
  const ids = async (query: string) => (await list(query)).items.map((o) => o.id);
  const mine = encodeURIComponent(email.toUpperCase());
  assert.deepEqual(await ids(`search=${mine}`), [second.id, first.id]);
  assert.deepEqual(await ids(`search=${mine}&sort=oldest`), [first.id, second.id]);
  assert.deepEqual(await ids(`search=${mine}&pageSize=1&page=2`), [first.id]);
  assert.equal((await list(`search=${mine}&pageSize=1`)).totalPages, 2);
  assert.deepEqual(await ids(`search=${second.orderNumber.toLowerCase()}`), [second.id]);
  assert.deepEqual(await ids(`search=${encodeURIComponent('100%_t')}`), [first.id], '% and _ are ordinary characters');
  assert.deepEqual(await ids(`search=${encodeURIComponent('Zainab%Test')}`), []);
  assert.deepEqual(await ids(`search=${mine}&status=cancelled`), [first.id]);
  assert.deepEqual(await ids(`search=${mine}&paymentStatus=paid`), []);
  assert.deepEqual(await ids(`search=${mine}&emailFailed=true`), []);
  const [row] = (await list(`search=${second.orderNumber}`)).items;
  assert.deepEqual([row?.itemCount, row?.totalKobo, row?.customerName, row?.customerEmail, row?.isGuest, row?.hasFailedEmail], [3, second.totalKobo, 'Ada Obi', email, false, false]);
  const guest = await guestOrder();
  assert.equal((await list(`search=${guest.order.orderNumber}`)).items[0]?.isGuest, true);
  for (const query of ['status=lost', 'page=0', 'pageSize=101', 'sort=price', 'emailFailed=yes', 'userId=1']) assert.equal((await admin.get(`/admin/orders?${query}`)).status, 400, query);
});

test('the details show everything an administrator needs, and no token', async () => {
  const { order, email } = await guestOrder();
  await h.background.idle();
  const o = await see(order.id);
  assert.deepEqual([o.customerEmail, o.customerPhone, o.shippingAddressSnapshot.street], [email, '08031234567', '12 Allen Avenue'], 'not hidden from administrators');
  assert.deepEqual([o.version, o.userId, o.payOnDelivery, o.nextStatuses, o.guestAccess], [1, null, false, ['cancelled'], { links: 1, browsers: 1 }]);
  assert.deepEqual(historyOf(o), [['placed', null, null, 'guest']]);
  assert.deepEqual(o.emails.map((e) => [e.kind, e.status, e.attempts, e.canResend]), [['order_received', 'sent', 1, false]]);
  assert.ok(!/token|hash/i.test(JSON.stringify(o)));
  const { client, userId } = await customer();
  const own = await see((await buy(client, { [item.id]: 1 }, { contact })).id);
  assert.deepEqual([own.userId, own.guestAccess], [userId, null]);
});

test('an order goes from acceptance to delivery, and stock and emails follow', async () => {
  const before = (await stock(h.db, item.id)).split('/').map(Number);
  const { order, email, browser } = await guestOrder(ON_DELIVERY);
  const quantities = async () => (await stock(h.db, item.id)).split('/').map((n, i) => Number(n) - (before[i] ?? 0));
  assert.deepEqual(await quantities(), [0, 2, -2]);
  let o = await done(act(order.id, 'status', { status: 'confirmed' }));
  assert.deepEqual([o.status, o.nextStatuses, await quantities()], ['confirmed', ['processing', 'cancelled'], [0, 2, -2]]);
  o = await done(act(order.id, 'status', { status: 'processing' }));
  assert.deepEqual([o.status, o.nextStatuses, await quantities()], ['processing', ['shipped', 'cancelled'], [0, 2, -2]]);

  // Dispatch needs both details, together or one after the other.
  const missing = await refused(order.id, () => act(order.id, 'status', { status: 'shipped' }), 409, 'carrierName');
  assert.ok(missing.body.error.fieldErrors.trackingNumber);
  await done(act(order.id, 'dispatch-details', { carrierName: 'Test Courier', trackingNumber: null }));
  await refused(order.id, () => act(order.id, 'status', { status: 'shipped' }), 409, 'trackingNumber');
  await done(act(order.id, 'dispatch-details', DISPATCH));
  await h.background.idle();
  const count = h.outbox.length;
  o = await done(act(order.id, 'status', { status: 'shipped' }));
  assert.deepEqual([o.status, o.nextStatuses, await quantities()], ['shipped', ['delivered', 'returned'], [-2, 0, -2]]);
  const mail = await lastMail(email);
  assert.equal(h.outbox.length, count + 1);
  assert.equal(mail?.subject, `Your order ${order.orderNumber} is on its way`);
  for (const fact of ['Carrier: Test Courier', 'Tracking number: TRK-1', '#token=']) assert.ok(mail?.text.includes(fact), fact);
  for (const secret of ['Allen Avenue', 'Ikeja', 'Ada', '0803', area.name ?? '']) assert.ok(!mail?.text.includes(secret), secret);
  assert.deepEqual([(await browser.get(`/orders/${order.id}`)).body.data.carrierName, (await browser.get(`/orders/${order.id}`)).body.data.trackingNumber], ['Test Courier', 'TRK-1']);

  o = await done(act(order.id, 'status', { status: 'delivered' }));
  assert.deepEqual([o.status, o.paymentStatus, o.nextStatuses, await quantities()], ['delivered', 'unpaid', [], [-2, 0, -2]]);
  assert.deepEqual(historyOf(o), [
    ['placed', null, null, 'guest'], ['status', 'pending', 'confirmed', 'administrator'], ['status', 'confirmed', 'processing', 'administrator'],
    ['dispatch_details', null, null, 'administrator'], ['dispatch_details', null, null, 'administrator'],
    ['status', 'processing', 'shipped', 'administrator'], ['status', 'shipped', 'delivered', 'administrator'],
  ]);
  for (const e of o.history.slice(1)) assert.deepEqual([e.actor.id, e.actor.fullName], [me.id, me.fullName]);
  const [sale] = (await admin.get(`/admin/inventory/movements?variantId=${item.id}&pageSize=1`)).body.data.items;
  assert.deepEqual([sale.kind, sale.actor.id], ['sale', me.id]);
});

test('every other change of status is refused, whatever the state', async () => {
  const all = ['confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'returned'] as const;
  const allowed: Record<string, string[]> = { pending: ['confirmed', 'cancelled'], confirmed: ['processing', 'cancelled'], processing: ['shipped', 'cancelled'], shipped: ['delivered', 'returned'], delivered: [], cancelled: [] };
  for (const from of ['pending', 'confirmed', 'processing', 'shipped', 'delivered'] as const) {
    const { order } = await orderAt(from);
    if (from === 'confirmed' || from === 'processing') await done(act(order.id, 'dispatch-details', DISPATCH));
    for (const to of all.filter((s) => s !== from && !allowed[from]?.includes(s))) {
      const res = await refused(order.id, () => act(order.id, 'status', { status: to, ...(to === 'cancelled' || to === 'returned' ? { confirm: true, reason: 'Test' } : {}) }), 409, 'status');
      if (to === 'cancelled') assert.match(res.body.error.message, /dispatched order cannot be cancelled/);
    }
  }
  // Prepaid orders are confirmed by a verified payment, never by hand.
  const { order } = await guestOrder();
  const res = await refused(order.id, () => act(order.id, 'status', { status: 'confirmed' }), 409, 'status');
  assert.match(res.body.error.message, /payment has been verified/);
  const bad: object[] = [{}, { status: 'pending' }, { status: 'paid' }, { status: 'cancelled' }, { status: 'cancelled', reason: 'Test' }, { status: 'cancelled', confirm: true }, { status: 'cancelled', confirm: true, reason: 'x' },
    { status: 'confirmed', paymentStatus: 'paid' }, { status: 'confirmed', reason: 'Why not' }, { status: 'confirmed', totalKobo: 1 }, { status: 'confirmed', version: '1' }];
  for (const body of bad) await refused(order.id, () => act(order.id, 'status', body), 400);
  assert.equal((await admin.post(`/admin/orders/${order.id}/status`, { status: 'confirmed' })).status, 400, 'without a version');
});

test('cancelling: at once if unpaid, a refund due if paid, and the reason is kept', async () => {
  for (const at of ['pending', 'confirmed', 'processing'] as const) {
    const { order, email } = await orderAt(at);
    const held = await stock(h.db, item.id);
    const o = await done(act(order.id, 'status', { status: 'cancelled', confirm: true, reason: 'Address not reachable' }));
    assert.deepEqual([o.status, o.cancelReason, o.paymentStatus], ['cancelled', 'administrator', 'unpaid'], at);
    assert.notEqual(await stock(h.db, item.id), held, 'released');
    assert.deepEqual(o.history.at(-1)?.note, 'Address not reachable');
    const mail = await lastMail(email);
    assert.match(mail?.text ?? '', /cancelled by our team/);
    assert.ok(!mail?.text.includes('not reachable'), 'the reason is internal');
    // Again: the order as it is, and nothing more happens.
    const count = h.outbox.length;
    const again = await done(act(order.id, 'status', { status: 'cancelled', confirm: true, reason: 'Again' }));
    await h.background.idle();
    assert.deepEqual([again.history.length, h.outbox.length], [o.history.length, count]);
  }
  const { order } = await guestOrder();
  await apply(h.db, order.id, 'paid');
  const held = await stock(h.db, item.id);
  const o = await done(act(order.id, 'status', { status: 'cancelled', confirm: true, reason: 'Out of stock' }));
  assert.deepEqual([o.status, o.paymentStatus, o.nextStatuses], ['cancelled', 'refund_due', []]);
  assert.equal(await stock(h.db, item.id), held, 'kept until the refund is confirmed');
  assert.deepEqual((await admin.get('/admin/orders?paymentStatus=refund_due')).body.data.items.map((i: { id: string }) => i.id), [order.id]);
});

test('dispatch details can be corrected, never lost, and each change is recorded', async () => {
  const { order } = await orderAt('pending');
  await done(act(order.id, 'dispatch-details', { carrierName: 'Early Courier', trackingNumber: null }));
  let o = await done(act(order.id, 'dispatch-details', { carrierName: null, trackingNumber: null }));
  assert.equal(o.carrierName, null, 'optional until dispatch');
  const same = await done(act(order.id, 'dispatch-details', { carrierName: null, trackingNumber: null }));
  assert.deepEqual([same.version, same.history.length], [o.version, o.history.length], 'no change, no record');
  const sent = await orderAt('shipped');
  await refused(sent.order.id, () => act(sent.order.id, 'dispatch-details', { carrierName: 'Test Courier', trackingNumber: null }), 409);
  for (const body of [{ carrierName: 'X' }, { carrierName: 'x', trackingNumber: 'TRK' }, { ...DISPATCH, feeKobo: 0 }]) await refused(sent.order.id, () => act(sent.order.id, 'dispatch-details', body), 400);
  o = await done(act(sent.order.id, 'dispatch-details', { ...DISPATCH, trackingNumber: 'TRK-2' }));
  assert.deepEqual(o.history.at(-1)?.details, { from: DISPATCH, to: { ...DISPATCH, trackingNumber: 'TRK-2' } });
  assert.equal(o.trackingNumber, 'TRK-2');
  await done(act(order.id, 'status', { status: 'cancelled', confirm: true, reason: 'Test' }));
  await refused(order.id, () => act(order.id, 'dispatch-details', DISPATCH), 409);
});

const CORRECTION = { street: '14 Allen Avenue', requestedByCustomer: true, withinDeliveryArea: true, reason: 'Customer called: wrong house number' };
test('an address is corrected before dispatch, at the customer\'s request, inside the area (D28)', async () => {
  for (const at of ['pending', 'confirmed', 'processing'] as const) {
    const { order, browser } = await orderAt(at);
    const before = await see(order.id);
    const o = await done(act(order.id, 'address-correction', { ...CORRECTION, phone: '0809 000 0000', landmark: '' }));
    assert.deepEqual(o.shippingAddressSnapshot, { recipientName: 'Ada Obi', phone: '0809 000 0000', street: '14 Allen Avenue', landmark: '', city: 'Ikeja', state: 'Lagos' });
    const entry = o.history.at(-1);
    assert.deepEqual([entry?.kind, entry?.note, entry?.actor.id], ['address_corrected', CORRECTION.reason, me.id]);
    assert.deepEqual(entry?.details, {
      from: { street: '12 Allen Avenue', landmark: 'Near the bank', city: 'Ikeja', phone: '08031234567' },
      to: { street: '14 Allen Avenue', landmark: '', city: 'Ikeja', phone: '0809 000 0000' },
    });
    const kept = ({ totalKobo, subtotalKobo, deliveryFeeKobo, delivery, deliveryMethod, status, items }: OrderResponse) => ({ totalKobo, subtotalKobo, deliveryFeeKobo, delivery, deliveryMethod, status, items });
    assert.deepEqual(kept(o), kept(before), 'fee, area, terms and items are untouched');
    assert.equal((await browser.get(`/orders/${order.id}`)).body.data.shippingAddressSnapshot.street, '14 Allen Avenue');
  }
});

test('an address correction is refused after dispatch, outside the area, or without the customer', async () => {
  for (const at of ['shipped', 'delivered'] as const) {
    const { order } = await orderAt(at);
    const res = await refused(order.id, () => act(order.id, 'address-correction', CORRECTION), 409);
    assert.match(res.body.error.message, /revised arrangement/);
  }
  const { order } = await orderAt('confirmed');
  const bad: [object, string?][] = [
    [{ ...CORRECTION, withinDeliveryArea: false }, 'withinDeliveryArea'], [{ ...CORRECTION, withinDeliveryArea: undefined }, 'withinDeliveryArea'],
    [{ ...CORRECTION, requestedByCustomer: false }, 'requestedByCustomer'], [{ ...CORRECTION, reason: '' }, 'reason'], [{ ...CORRECTION, street: undefined }, 'street'],
    [{ ...CORRECTION, street: 'x' }, 'street'], [{ ...CORRECTION, phone: '123' }, 'phone'],
    // There is no way to name another state, area, person or price.
    [{ ...CORRECTION, state: 'Oyo' }], [{ ...CORRECTION, areaId: area.id }], [{ ...CORRECTION, deliveryFeeKobo: 0 }], [{ ...CORRECTION, customerName: 'Someone' }],
  ];
  for (const [body, field] of bad) await refused(order.id, () => act(order.id, 'address-correction', body), 400, field);
  await refused(order.id, () => act(order.id, 'address-correction', { ...CORRECTION, street: '12 Allen Avenue' }), 409);
  await done(act(order.id, 'status', { status: 'cancelled', confirm: true, reason: 'Test' }));
  await refused(order.id, () => act(order.id, 'address-correction', CORRECTION), 409);
});

test('correcting a guest\'s email ends all access and sends a link to the right address', async () => {
  const { order, email, browser } = await guestOrder();
  const oldLink = await h.tokenFor(email);
  await browser.post(`/orders/${order.id}/cancel-request`);
  const oldCancel = await h.tokenFor(email);
  const corrected = `${unique('right')}@example.test`;
  const o = await done(act(order.id, 'contact-email', { email: corrected.toUpperCase(), reason: 'Mistyped' }));
  assert.equal(o.customerEmail, corrected);
  assert.deepEqual(o.history.at(-1)?.details, { from: { email }, to: { email: corrected } });
  assert.equal((await browser.get(`/orders/${order.id}`)).status, 401);
  assert.equal((await h.client().post('/orders/access', { token: oldLink })).status, 400);
  assert.equal((await h.client().post('/orders/cancel-confirm', { token: oldCancel, confirm: true })).status, 400);
  const link = await h.tokenFor(corrected);
  assert.equal((await h.client().post('/orders/access', { token: link })).status, 200);
  await refused(order.id, () => act(order.id, 'contact-email', { email: corrected, reason: 'Same' }), 409);
  for (const body of [{ email: 'nope', reason: 'Test' }, { email: 'x@example.test' }]) await refused(order.id, () => act(order.id, 'contact-email', body), 400);
  const { client } = await customer();
  const own = await buy(client, { [item.id]: 1 }, { contact });
  await refused(own.id, () => act(own.id, 'contact-email', { email: 'other@example.test', reason: 'Test' }), 409);
});

const answer = (extra: object = {}) => ({ answer: 'agreed', contactedAt: new Date().toISOString(), contactedBy: 'phone', summary: 'Customer agreed to the new address', ...extra });
const REDIRECT = (extra: object = {}) => ({
  type: 'redirection', reason: 'Customer moved', newAddress: { street: '5 Bodija Road', city: 'Ibadan', state: 'Oyo' }, revisedEstimate: { minDays: 4, maxDays: 8 },
  courierConfirmation: 'Mr Bello, 27 December', customer: answer(), ...extra,
});
test('a parcel is redirected with agreement, beside the original terms and at the same fee (D22)', async () => {
  const { order, email, browser } = await orderAt('shipped');
  const o = await done(act(order.id, 'delivery-arrangements', REDIRECT()));
  assert.deepEqual([o.status, o.deliveryFeeKobo, o.totalKobo, o.shippingAddressSnapshot, o.delivery], ['shipped', order.deliveryFeeKobo, order.totalKobo, { ...order.shippingAddressSnapshot }, order.delivery]);
  const entry = o.history.at(-1);
  assert.deepEqual([entry?.kind, entry?.note, entry?.actor.id], ['arrangement', 'Customer moved', me.id]);
  const { communication, ...details } = entry?.details as { communication: Record<string, string> };
  assert.deepEqual(details, {
    type: 'redirection', decision: 'applied', answer: 'agreed', newAddress: { street: '5 Bodija Road', landmark: '', city: 'Ibadan', state: 'Oyo' },
    originalEstimate: { minDays: 2, maxDays: 5 }, revisedEstimate: { minDays: 4, maxDays: 8 }, courierConfirmation: 'Mr Bello, 27 December',
    deliveryFeeKobo: order.deliveryFeeKobo, extraCostPaidBy: 'shop',
  });
  assert.deepEqual([communication.contactedBy, communication.summary], ['phone', 'Customer agreed to the new address']);

  const mail = await lastMail(email);
  assert.match(mail?.subject ?? '', /has changed/);
  for (const fact of ['4 to 8 working days', '(before: 2 to 5 working days)', 'Your delivery fee has not changed']) assert.ok(mail?.text.includes(fact), fact);
  for (const secret of ['Bodija', 'Ibadan', 'Oyo', 'Bello', 'Customer moved']) assert.ok(!mail?.text.includes(secret), secret);
  // The customer sees both, but not what staff wrote down.
  const seen = (await browser.get(`/orders/${order.id}`)).body.data;
  assert.deepEqual(seen.deliveryArrangements.map(({ createdAt: _, ...a }: Record<string, unknown>) => a), [{ type: 'redirection', newAddress: { street: '5 Bodija Road', landmark: '', city: 'Ibadan', state: 'Oyo' }, minDays: 4, maxDays: 8 }]);
  assert.equal(seen.shippingAddressSnapshot.street, '12 Allen Avenue');
  for (const internal of ['Bello', 'Customer moved', 'Customer agreed']) assert.ok(!JSON.stringify(seen).includes(internal), internal);
});

test('a customer who declines or does not answer changes nothing but the record', async () => {
  for (const reply of ['declined', 'no_answer'] as const) {
    const { order, email, browser } = await orderAt('shipped');
    await h.background.idle();
    const count = h.outbox.length;
    const before = await see(order.id);
    const o = await done(act(order.id, 'delivery-arrangements', REDIRECT({ customer: answer({ answer: reply, summary: 'Called twice' }) })));
    await h.background.idle();
    const details = o.history.at(-1)?.details;
    assert.deepEqual([details?.decision, details?.answer], ['not_applied', reply]);
    assert.deepEqual([o.status, o.deliveryArrangements, o.emails.length, h.outbox.length], ['shipped', [], before.emails.length, count], reply);
    assert.deepEqual((await browser.get(`/orders/${order.id}`)).body.data.deliveryArrangements, []);
    assert.ok(email);
  }
});

test('an arrangement cannot be saved with a required part missing, or in the wrong state', async () => {
  const { order } = await orderAt('shipped');
  const bad: [object, string?][] = [
    [REDIRECT({ newAddress: undefined }), 'newAddress'], [REDIRECT({ courierConfirmation: undefined }), 'courierConfirmation'], [REDIRECT({ reason: undefined }), 'reason'],
    [REDIRECT({ revisedEstimate: undefined }), 'revisedEstimate'], [REDIRECT({ revisedEstimate: { minDays: 5, maxDays: 4 } }), 'revisedEstimate.maxDays'],
    [REDIRECT({ customer: undefined }), 'customer'], [REDIRECT({ customer: answer({ answer: 'informed' }) }), 'customer.answer'], [REDIRECT({ customer: answer({ answer: undefined }) }), 'customer.answer'],
    [REDIRECT({ customer: answer({ contactedAt: 'yesterday' }) }), 'customer.contactedAt'], [REDIRECT({ customer: answer({ contactedAt: '2020-01-01T00:00:00Z' }) }), 'customer.contactedAt'],
    [REDIRECT({ customer: answer({ contactedAt: new Date(Date.now() + 86_400_000).toISOString() }) }), 'customer.contactedAt'], [REDIRECT({ customer: answer({ summary: '' }) }), 'customer.summary'],
    [REDIRECT({ type: 'new_attempt' }), 'newAddress'],
    // No request can carry a fee, or decide who pays.
    [REDIRECT({ deliveryFeeKobo: 0 })], [REDIRECT({ extraCostPaidBy: 'customer' })], [REDIRECT({ decision: 'applied' })],
  ];
  for (const [body, field] of bad) await refused(order.id, () => act(order.id, 'delivery-arrangements', body), 400, field);
  const simple = (type: string, extra: object = {}) => ({ type, reason: 'Nobody was home', revisedEstimate: { minDays: 3, maxDays: 6 }, customer: answer({ answer: 'informed' }), ...extra });
  await refused(order.id, () => act(order.id, 'delivery-arrangements', simple('outside_area')), 409, 'type');
  // The same address: telling the customer is enough.
  const o = await done(act(order.id, 'delivery-arrangements', simple('new_attempt')));
  assert.equal(o.deliveryArrangements.length, 1);
  assert.equal((await done(act(order.id, 'delivery-arrangements', simple('estimate')))).deliveryArrangements.length, 2);

  const early = await orderAt('confirmed');
  for (const body of [REDIRECT(), simple('new_attempt')]) await refused(early.order.id, () => act(early.order.id, 'delivery-arrangements', body), 409, 'type');
  const outside = await done(act(early.order.id, 'delivery-arrangements', simple('outside_area', { newAddress: { street: '9 Far Road', city: 'Epe', state: 'Lagos' }, customer: answer() })));
  assert.deepEqual([outside.deliveryFeeKobo, outside.deliveryArrangements.length], [early.order.deliveryFeeKobo, 1]);
  for (const at of ['pending', 'delivered'] as const) {
    const other = await orderAt(at);
    await refused(other.order.id, () => act(other.order.id, 'delivery-arrangements', simple('estimate')), 409);
  }
});

test('internal notes, reasons and other administrators\' names never reach the customer', async () => {
  const { client } = await customer();
  const order = await buy(client, { [item.id]: 1 }, { contact, ...ON_DELIVERY });
  const o = await done(act(order.id, 'notes', { note: 'Secret note about this customer' }));
  assert.deepEqual([o.history.at(-1)?.kind, o.history.at(-1)?.note, o.version], ['note', 'Secret note about this customer', 1]);
  await done(act(order.id, 'address-correction', { ...CORRECTION, reason: 'Secret reason' }));
  for (const res of [await client.get(`/orders/${order.id}`), await client.get('/orders')]) {
    for (const secret of ['Secret', me.id, me.fullName, 'history']) assert.ok(!JSON.stringify(res.body).includes(secret), secret);
  }
  for (const body of [{}, { note: '' }, { note: 'x'.repeat(501) }, { note: 'Fine', visible: true }]) await refused(order.id, () => act(order.id, 'notes', body), 400);
});

test('ending guest access stops every link and browser until a new link is asked for', async () => {
  const { order, email, browser } = await guestOrder();
  const link = await h.tokenFor(email);
  await browser.post(`/orders/${order.id}/cancel-request`);
  const cancel = await h.tokenFor(email);
  await refused(order.id, () => act(order.id, 'revoke-access', {}), 400, 'reason');
  const o = await done(act(order.id, 'revoke-access', { reason: 'Link was forwarded' }));
  assert.deepEqual([o.guestAccess, o.history.at(-1)?.kind, o.history.at(-1)?.note], [{ links: 0, browsers: 0 }, 'access_ended', 'Link was forwarded']);
  assert.deepEqual([(await browser.get(`/orders/${order.id}`)).status, (await h.client().post('/orders/access', { token: link })).status, (await h.client().post('/orders/cancel-check', { token: cancel })).status], [401, 400, 400]);
  const again = await done(act(order.id, 'revoke-access', { reason: 'Again' }));
  assert.equal(again.history.length, o.history.length, 'nothing left to end');
  await h.client().post('/orders/access/request', { orderNumber: order.orderNumber, email });
  assert.equal((await h.client().post('/orders/access', { token: await h.tokenFor(email) })).status, 200);
  // Another order of the same guest is not affected, and accounts have no links.
  const { client } = await customer();
  const own = await buy(client, { [item.id]: 1 }, { contact });
  await refused(own.id, () => act(own.id, 'revoke-access', { reason: 'Test' }), 409);
});

test('a failed email is sent again once, by whoever is first', async () => {
  const { order, email } = await guestOrder();
  await h.background.idle();
  const emailId = (await see(order.id)).emails[0]?.id;
  await refused(order.id, () => act(order.id, 'emails', { emailId }), 409);
  const fail = (attempts: number) => sql`UPDATE order_emails SET status = 'failed', attempts = ${attempts}, attempts_before = 0, last_error = 'EENVELOPE 550', finished_at = now() WHERE id = ${emailId}`.execute(h.db);
  await fail(RETRY_AFTER.length + 1);
  assert.deepEqual((await admin.get(`/admin/orders?emailFailed=true`)).body.data.items.map((o: { id: string }) => o.id), [order.id]);
  assert.equal((await see(order.id)).emails[0]?.canResend, true);

  const other = await guestOrder();
  await refused(other.order.id, () => act(other.order.id, 'emails', { emailId }), 404);
  await h.background.idle();
  const count = h.outbox.length;
  const replies = await Promise.all(Array.from({ length: 5 }, () => act(order.id, 'emails', { emailId })));
  await h.background.idle();
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409, 409, 409, 409]);
  assert.equal(h.outbox.length, count + 1);
  assert.equal(h.outbox.at(-1)?.to, email);
  const o = await see(order.id);
  assert.deepEqual([o.emails[0]?.status, o.emails[0]?.attempts], ['sent', RETRY_AFTER.length + 2]);
  assert.deepEqual([o.history.at(-1)?.kind, o.history.at(-1)?.details], ['email_resent', { emailId, kind: 'order_received', lastError: 'EENVELOPE 550' }]);

  // A second click at any moment must not hide the email from the sender.
  for (let i = 0; i < 25; i += 1) {
    await fail(1);
    const before = h.outbox.length;
    await Promise.all(Array.from({ length: 5 }, () => admin.post(`/admin/orders/${order.id}/emails`, { emailId })));
    await h.background.idle();
    assert.equal(h.outbox.length, before + 1, `round ${i}: sent at once, and once`);
  }

  // It gets all its attempts again, and a delayed worker from before cannot speak for it.
  await fail(3);
  await h.db.transaction().execute(async (tx) => {
    await sql`UPDATE order_emails SET status = 'due', finished_at = NULL, attempts_before = 3, next_attempt_at = now() WHERE id = ${emailId}`.execute(tx);
  });
  const background = new Background(silentLogger);
  const failing = createOrderEmailSender({ db: h.db, mailer: { send: async () => { throw Object.assign(new Error(), { code: 'ECONNECTION' }); } }, background, publicOrigin: testEnv.PUBLIC_ORIGIN, logger: silentLogger, reviewMode: false });
  for (let i = 1; i <= RETRY_AFTER.length + 1; i += 1) {
    assert.equal(await failing.sendDue(), 1);
    const row = await h.db.selectFrom('order_emails').selectAll().where('id', '=', emailId ?? '').executeTakeFirstOrThrow();
    assert.deepEqual([row.attempts, row.status], [3 + i, i <= RETRY_AFTER.length ? 'due' : 'failed']);
    await sql`UPDATE order_emails SET next_attempt_at = now() WHERE id = ${emailId}`.execute(h.db);
  }
  await sql`UPDATE order_emails SET status = 'skipped' WHERE id = ${emailId}`.execute(h.db);

  // A cancellation link is only ever asked for by the guest.
  await other.browser.post(`/orders/${other.order.id}/cancel-request`);
  await h.background.idle();
  const cancelId = (await see(other.order.id)).emails.find((e) => e.kind === 'cancel_link')?.id;
  await sql`UPDATE order_emails SET status = 'failed' WHERE id = ${cancelId}`.execute(h.db);
  await refused(other.order.id, () => act(other.order.id, 'emails', { emailId: cancelId }), 409);
});

test('of two arrangements waiting to be announced, only the last is sent', async () => {
  const { order } = await orderAt('shipped');
  await h.background.idle();
  const sent: string[] = [];
  const background = new Background(silentLogger);
  const worker = createOrderEmailSender({ db: h.db, mailer: { send: async (m) => void sent.push(m.text) }, background, publicOrigin: testEnv.PUBLIC_ORIGIN, logger: silentLogger, reviewMode: false });
  const { createAdminOrderService } = await import('../../src/modules/orders/admin-orders.service.ts');
  const { arrangementBody } = await import('../../src/modules/orders/admin-orders.schemas.ts');
  const service = createAdminOrderService(h.db);
  for (const maxDays of [7, 9]) {
    const { version } = await see(order.id);
    await service.recordArrangement(order.id, me.id, arrangementBody.parse(REDIRECT({ revisedEstimate: { minDays: 4, maxDays }, version })));
  }
  await worker.sendDue();
  assert.equal(sent.length, 1);
  assert.match(sent[0] ?? '', /4 to 9 working days/);
});

test('an administrator never acts on an order that has changed meanwhile', async () => {
  const { order, email } = await orderAt('processing');
  await done(act(order.id, 'dispatch-details', DISPATCH));
  const { version } = await see(order.id);
  // A colleague corrects the address. The label on the parcel is now wrong.
  await done(act(order.id, 'address-correction', CORRECTION));
  const stale: [string, object][] = [
    ['status', { status: 'shipped' }], ['status', { status: 'cancelled', confirm: true, reason: 'Test' }], ['dispatch-details', { ...DISPATCH, trackingNumber: 'TRK-9' }],
    ['address-correction', { ...CORRECTION, street: '16 Allen Avenue' }], ['contact-email', { email: 'new@example.test', reason: 'Test' }],
    ['delivery-arrangements', { type: 'estimate', reason: 'Test', revisedEstimate: { minDays: 1, maxDays: 2 }, customer: answer() }],
  ];
  for (const [path, body] of stale) await refused(order.id, () => admin.post(`/admin/orders/${order.id}/${path}`, { ...body, version }), 409, 'version');
  assert.ok(email);
});

test('administrators and customers at the same moment: one outcome, one record, one stock change', async () => {
  const outcomes = new Set<string>();
  for (let i = 0; i < 8; i += 1) {
    await h.resetLimits();
    const { client } = await customer();
    const order = await buy(client, { [item.id]: 1 }, { contact, ...ON_DELIVERY });
    const { version } = await see(order.id);
    const accept = () => admin.post(`/admin/orders/${order.id}/status`, { status: 'confirmed', version });
    const cancel = () => client.post(`/orders/${order.id}/cancel`, { confirm: true });
    const correct = () => admin.post(`/admin/orders/${order.id}/address-correction`, { ...CORRECTION, version });
    const replies = await Promise.all(i % 2 ? [accept(), cancel(), correct(), accept()] : [cancel(), correct(), accept(), accept()]);
    for (const r of replies) assert.ok([200, 409].includes(r.status), JSON.stringify(r.body));
    const o = await see(order.id);
    outcomes.add(o.status);
    const changes = o.history.filter((e) => e.kind === 'status');
    // Accepted, cancelled, or corrected first and then cancelled. Never both accepted and cancelled by the customer.
    assert.equal(changes.length <= 1, true, JSON.stringify(historyOf(o)));
    assert.equal(o.version, o.history.length, 'every change of the order is in its history');
  }
  assert.ok(outcomes.size > 0);

  // Dispatch against cancellation, by two administrators.
  for (let i = 0; i < 6; i += 1) {
    const { order } = await orderAt('processing');
    await done(act(order.id, 'dispatch-details', DISPATCH));
    const { version } = await see(order.id);
    const ship = () => admin.post(`/admin/orders/${order.id}/status`, { status: 'shipped', version });
    const cancel = () => admin.post(`/admin/orders/${order.id}/status`, { status: 'cancelled', confirm: true, reason: 'Test', version });
    const replies = await Promise.all(i % 2 ? [ship(), cancel()] : [cancel(), ship()]);
    assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409]);
    await h.background.idle();
    const o = await see(order.id);
    assert.deepEqual(o.emails.filter((e) => e.kind !== 'order_received').map((e) => [e.kind, e.status]), [[o.status === 'shipped' ? 'order_shipped' : 'order_cancelled', 'sent']]);
  }
  // Accepting while the deadline passes, and correcting while expiring.
  for (let i = 0; i < 5; i += 1) {
    const { order } = await guestOrder();
    await makeOverdue(h.db, order.id);
    const { version } = await see(order.id);
    const [cancelled] = await Promise.all([admin.post(`/admin/orders/${order.id}/status`, { status: 'cancelled', confirm: true, reason: 'Test', version }), expireOverdueOrders(h.db, silentLogger)]);
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal((await see(order.id)).history.filter((e) => e.kind === 'status').length, 1);
  }
});

test('a double click does everything once', async () => {
  const { order } = await orderAt('processing');
  await done(act(order.id, 'dispatch-details', DISPATCH));
  const { version } = await see(order.id);
  const before = await stock(h.db, item.id);
  const replies = await Promise.all(Array.from({ length: 5 }, () => admin.post(`/admin/orders/${order.id}/status`, { status: 'shipped', version })));
  assert.deepEqual(replies.map((r) => r.status), Array(5).fill(200), 'repeats return the order as it is');
  await h.background.idle();
  const o = await see(order.id);
  assert.deepEqual([o.history.filter((e) => e.to === 'shipped').length, o.emails.filter((e) => e.kind === 'order_shipped').length], [1, 1]);
  assert.notEqual(await stock(h.db, item.id), before);
  const again = await Promise.all(Array.from({ length: 4 }, () => admin.post(`/admin/orders/${order.id}/delivery-arrangements`, { ...REDIRECT(), version: o.version })));
  assert.deepEqual(again.map((r) => r.status).sort(), [200, 409, 409, 409]);
});

test('managing orders never waits for delivery settings, and never locks them (D31)', async () => {
  const { order } = await orderAt('processing');
  await done(act(order.id, 'dispatch-details', DISPATCH));
  await h.db.transaction().execute(async (tx) => {
    // As if an administrator were just saving delivery settings.
    for (const table of ['delivery_states', 'delivery_areas', 'delivery_methods', 'delivery_rates']) await sql`SELECT 1 FROM ${sql.table(table)} FOR UPDATE`.execute(tx);
    await done(act(order.id, 'address-correction', CORRECTION));
    await done(act(order.id, 'status', { status: 'shipped' }));
    await done(act(order.id, 'delivery-arrangements', REDIRECT()));
  });
  // And a change of terms (D27) leaves managed orders as they are.
  await h.background.idle();
  const before = await see(order.id);
  const { version } = (await delivery.config()).areas.find((a) => a.id === area.id) ?? {};
  assert.equal((await admin.patch(`/admin/delivery/areas/${area.id}`, { covers: 'Elsewhere', version })).status, 400, 'changesTerms has no default');
  assert.equal((await admin.patch(`/admin/delivery/areas/${area.id}`, { covers: 'Elsewhere', changesTerms: false, version })).status, 400, 'wording only needs a reason');
  assert.equal((await admin.patch(`/admin/delivery/areas/${area.id}`, { covers: 'Elsewhere', changesTerms: true, version })).status, 200);
  assert.deepEqual(await see(order.id), before);
  assert.ok(method);
});

test('managing, ordering, cancelling and expiring together: no deadlock', async () => {
  const deadlocks = async () => (await sql<{ n: number }>`SELECT deadlocks AS n FROM pg_stat_database WHERE datname = current_database()`.execute(h.db)).rows[0]?.n;
  await new Promise((resolve) => setTimeout(resolve, 300));
  const before = await deadlocks();
  const second = await variant(500);
  const pool: Database = createDatabase({ DATABASE_URL: h.databaseUrl, DATABASE_POOL_MAX: 4 }, silentLogger);
  await Promise.all(Array.from({ length: 6 }, async (_, worker) => {
    const { client } = await customer();
    for (let n = 0; n < 3; n += 1) {
      await h.resetLimits();
      const order = await buy(client, (worker + n) % 2 ? { [item.id]: 1, [second.id]: 1 } : { [second.id]: 1, [item.id]: 1 }, { contact, ...ON_DELIVERY });
      const { version } = await see(order.id);
      const post = (path: string, body: object) => admin.post(`/admin/orders/${order.id}/${path}`, body);
      const replies = await Promise.all([
        post('status', { status: 'confirmed', version }), post('address-correction', { ...CORRECTION, version }), post('notes', { note: 'Busy' }),
        client.post(`/orders/${order.id}/cancel`, { confirm: true }), post('status', { status: 'cancelled', confirm: true, reason: 'Busy', version }),
      ]);
      for (const r of replies) assert.ok([200, 409].includes(r.status), JSON.stringify(r.body));
      await expireOverdueOrders(pool, silentLogger);
      const current = await see(order.id);
      if (current.nextStatuses.includes('cancelled')) await done(act(order.id, 'status', { status: 'cancelled', confirm: true, reason: 'Clean up' }));
    }
  }));
  await pool.destroy();
  await h.background.idle();
  assert.equal(await stock(h.db, second.id), '500/0/500');
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(await deadlocks(), before);
});

test('a count below what is reserved names the orders concerned', async () => {
  const own = await variant(5);
  const { client } = await customer();
  const order = await buy(client, { [own.id]: 3 }, { contact });
  const res = await admin.post(`/admin/variants/${own.id}/stock-adjustments`, { mode: 'set', amount: 2, expectedQty: 5, reason: 'Count' });
  assert.deepEqual([res.status, res.body.error.message], [409, `3 are reserved for orders, so the count cannot be lower than that. Orders: ${order.orderNumber} (3).`]);
});

test('the database keeps the record complete, even against wrong code', async () => {
  const { order } = await orderAt('processing');
  const { order: sent } = await orderAt('shipped');
  const { client } = await customer();
  const own = await buy(client, { [item.id]: 1 }, { contact });
  const refuses = (what: string, statement: ReturnType<typeof sql>, expected: RegExp) => assert.rejects(h.db.transaction().execute((tx) => statement.execute(tx)), expected, what);
  const update = (id: string, set: string) => sql`UPDATE orders SET ${sql.raw(set)} WHERE id = ${id}`;
  await refuses('an unrecorded address', update(order.id, "shipping_street = '99 Silent Street'"), /missing from its history: address_corrected/);
  await refuses('an unrecorded phone', update(order.id, "customer_phone = '08090000000'"), /missing from its history: address_corrected/);
  await refuses('an unrecorded email', update(order.id, "customer_email = 'x@example.test'"), /missing from its history: email_corrected/);
  await refuses('an unrecorded tracking number', update(sent.id, "tracking_number = 'OTHER'"), /missing from its history: dispatch_details/);
  await refuses('a false record', sql`WITH u AS (UPDATE orders SET shipping_street = '99 Silent Street' WHERE id = ${order.id})
    INSERT INTO order_events (order_id, kind, note, details, actor_kind, actor_user_id) VALUES (${order.id}, 'address_corrected', 'Test', '{"from": {"street": "a"}, "to": {"street": "b"}}', 'administrator', ${me.id})`, /missing from its history/);
  await refuses('an address after dispatch', update(sent.id, "shipping_street = '99 Silent Street'"), /only before dispatch/);
  await refuses('an address together with dispatch', update(order.id, "status = 'shipped', carrier_name = 'Test', tracking_number = 'T-1', shipping_street = '99 Silent Street'"), /only before dispatch/);
  await refuses('dispatch without details', update(order.id, "status = 'shipped'"), /dispatched_with_details/);
  await refuses('losing the carrier', update(sent.id, 'carrier_name = NULL'), /dispatched_with_details/);
  await refuses('the email of an account order', update(own.id, "customer_email = 'x@example.test'"), /account order/);
  for (const set of ["customer_name = 'Other'", "delivery_state = 'Oyo'", 'delivery_fee_kobo = 0, total_kobo = subtotal_kobo', 'delivery_max_days = 30', "delivery_area_name = 'Other'"]) await refuses(set, update(order.id, set), /terms of an order cannot change/);
  const event = (kind: string, details: string | null, note = 'Test', actor = 'administrator') =>
    sql`INSERT INTO order_events (order_id, kind, note, details, actor_kind, actor_user_id) VALUES (${order.id}, ${kind}, ${note}, ${details}::jsonb, ${actor}, ${actor === 'administrator' ? me.id : null})`;
  await refuses('a note by nobody', event('note', null, 'Test', 'system'), /by_administrator/);
  await refuses('a correction without a reason', event('address_corrected', '{"from": 1, "to": 2}', ''), /explained/);
  await refuses('a correction without values', event('address_corrected', null), /details_match_kind/);
  await refuses('an arrangement without the answer', event('arrangement', '{"type": "estimate"}'), /details_match_kind/);
  for (const statement of [sql`UPDATE order_events SET note = 'x'`, sql`DELETE FROM order_events`, sql`TRUNCATE order_events CASCADE`]) await refuses('changing history', statement, /append-only/);
  // The version cannot be chosen, not even by code.
  const { version } = await see(order.id);
  await update(order.id, 'version = 1, updated_at = now()').execute(h.db);
  assert.equal((await see(order.id)).version, version + 1);
});

test('nothing about customers reaches the log', async () => {
  let log = '';
  const logger = pino({ level: 'trace' }, new Writable({ write: (chunk, _e, done_) => { log += chunk; done_(); } }));
  const { order, email } = await orderAt('shipped');
  await h.background.idle();
  const app = createApp({ env: testEnv, logger, db: h.db, mailer: { send: async () => { throw new Error(`550 ${email} rejected`); } }, background: h.background, images: testImages });
  await withServer(app, async (url) => {
    const browser = new Client(url);
    browser.cookie = admin.cookie;
    const post = async (path: string, body: object) => browser.post(`/admin/orders/${order.id}/${path}`, { version: (await see(order.id)).version, ...body });
    assert.equal((await post('delivery-arrangements', REDIRECT())).status, 200);
    await browser.get(`/admin/orders?search=${encodeURIComponent(email)}`);
    await browser.post(`/admin/orders/${order.id}/notes`, { note: 'Private words' });
    await h.background.idle();
  });
  assert.ok(log.includes('delivery-arrangements') && log.includes('will be tried again'));
  for (const secret of [email, 'Bodija', '0803', 'Private words', 'Ada']) assert.ok(!log.includes(secret), secret);
  await bypassingTriggers(h.db, (tx) => sql`UPDATE order_emails SET status = 'skipped', finished_at = now() WHERE status = 'due'`.execute(tx));
});
