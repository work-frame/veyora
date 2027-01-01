import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { sql } from 'kysely';
import { adminOrderResponse, type AdminOrderResponse } from '../../src/modules/orders/admin-orders.schemas.ts';
import { unique } from './catalog-fixtures.ts';
import { setUpShop } from './checkout-fixtures.ts';
import { createHarness, type Client, type Reply } from './harness.ts';
import { assertStockConsistent, stock } from './order-fixtures.ts';

/** Pay-on-delivery parcels that come back. With the shop's own payment methods. */
const h = await createHarness('returned_orders');
after(async () => {
  await assertStockConsistent(h.db);
  await h.close();
});
const { admin, variant, customer, contact, buy } = await setUpShop(h);
beforeEach(() => h.resetLimits());

const see = async (id: string): Promise<AdminOrderResponse> => adminOrderResponse.parse((await admin.get(`/admin/orders/${id}`)).body.data);
const act = async (id: string, path: string, body: object, as: Client = admin): Promise<Reply> => as.post(`/admin/orders/${id}/${path}`, { version: (await see(id)).version, ...body });
const ok = async (reply: Promise<Reply>) => {
  const res = await reply;
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return adminOrderResponse.parse(res.body.data);
};
const RETURNED = { status: 'returned', reason: 'Refused at the door', confirm: true };
const shipped = async (items: Record<string, number>) => {
  const email = `${unique('guest')}@example.test`;
  const browser = h.client();
  const order = await buy(browser, items, { paymentMethodId: 'pay_on_delivery', contact: { ...contact, email } });
  for (const status of ['confirmed', 'processing']) await ok(act(order.id, 'status', { status }));
  await ok(act(order.id, 'dispatch-details', { carrierName: 'Test Courier', trackingNumber: 'TRK-1' }));
  await ok(act(order.id, 'status', { status: 'shipped' }));
  return { order, email, browser };
};

test('a refused parcel ends as returned: nothing is paid, no stock comes back by itself, and the customer is told', async () => {
  const item = await variant(10);
  const { order, email, browser } = await shipped({ [item.id]: 2 });
  for (const body of [{ status: 'returned' }, { status: 'returned', reason: 'Refused' }, { status: 'returned', confirm: true }]) assert.equal((await act(order.id, 'status', body)).status, 400);
  const o = await ok(act(order.id, 'status', RETURNED));
  assert.deepEqual([o.status, o.paymentStatus, o.nextStatuses, o.canRestock, o.canRecordPayment], ['returned', 'unpaid', [], true, false]);
  assert.equal(await stock(h.db, item.id), '8/0/8');
  assert.deepEqual([o.history.at(-1)?.to, o.history.at(-1)?.note, o.history.at(-1)?.actor.kind], ['returned', 'Refused at the door', 'administrator']);

  await h.background.idle();
  const mail = h.outbox.filter((m) => m.to === email).at(-1);
  assert.equal(mail?.subject, `Your order ${order.orderNumber} was not delivered`);
  assert.match(mail?.text ?? '', /come back to us\. This order is now closed\. Nothing was paid for it\./);
  assert.doesNotMatch(mail?.text ?? '', /Refused at the door|Ada|Allen/, 'neither the reason nor personal details');
  const own = await browser.get(`/orders/${order.id}`);
  assert.deepEqual([own.body.data.status, own.body.data.canCancel], ['returned', false]);
  assert.ok(!JSON.stringify(own.body).includes('Refused at the door'));

  // It is final.
  for (const status of ['confirmed', 'processing', 'shipped', 'delivered']) assert.equal((await act(order.id, 'status', { status })).status, 409, status);
  assert.equal((await act(order.id, 'status', { status: 'cancelled', reason: 'Test', confirm: true })).status, 409);
  assert.equal((await act(order.id, 'payment', { amountKobo: o.totalKobo, note: 'Courier transfer', confirm: true })).status, 409);
  assert.equal((await ok(admin.post(`/admin/orders/${order.id}/status`, { ...RETURNED, version: 1 }))).version, o.version, 'repeating it changes nothing');
});

test('units fit to sell are added once, and never more than were sent', async () => {
  const [a, b] = [await variant(10), await variant(10)];
  const { order } = await shipped({ [a.id]: 3, [b.id]: 1 });
  const list = (x: number, y: number) => [{ variantId: a.id, quantity: x }, { variantId: b.id, quantity: y }];
  const note = 'Checked by Ada, one box is torn';
  assert.equal((await act(order.id, 'restock', { items: list(1, 1), note })).status, 409, 'not before it is returned');
  await ok(act(order.id, 'status', RETURNED));

  const other = await variant(5);
  const wrong: [string, object][] = [
    ['more than were sent', { items: list(4, 1) }], ['nothing at all', { items: list(0, 0) }], ['negative', { items: list(-1, 1) }], ['a fraction', { items: list(0.5, 1) }],
    ['an item left out', { items: list(3, 1).slice(0, 1) }], ['listed twice', { items: [...list(1, 1), { variantId: a.id, quantity: 1 }] }],
    ['another product', { items: [{ variantId: a.id, quantity: 1 }, { variantId: other.id, quantity: 0 }] }], ['no note', { items: list(1, 1), note: '' }],
  ];
  for (const [what, body] of wrong) assert.equal((await act(order.id, 'restock', { note, ...body })).status, 400, what);
  assert.equal((await admin.post(`/admin/orders/${order.id}/restock`, { items: list(2, 1), note, version: 1 })).status, 409, 'an outdated page');
  assert.deepEqual([await stock(h.db, a.id), await stock(h.db, b.id)], ['7/0/7', '9/0/9']);

  const o = await ok(act(order.id, 'restock', { items: list(2, 1), note }));
  assert.equal(o.canRestock, false);
  assert.deepEqual([await stock(h.db, a.id), await stock(h.db, b.id), await stock(h.db, other.id)], ['9/0/9', '10/0/10', '5/0/5']);
  const entry = o.history.at(-1);
  assert.deepEqual([entry?.kind, entry?.note, entry?.details?.units], ['restocked', note, 3]);
  const [movement] = (await admin.get(`/admin/inventory/movements?variantId=${a.id}&pageSize=1`)).body.data.items;
  assert.deepEqual([movement.kind, movement.delta, movement.reservedDelta, movement.reason], ['order_returned', 2, 0, `Returned with order ${order.orderNumber}`]);

  const again = await act(order.id, 'restock', { items: list(1, 0), note });
  assert.deepEqual([again.status, /already been added/.test(again.body.error.message)], [409, true]);
  assert.equal(await stock(h.db, a.id), '9/0/9');
});

test('many requests at the same moment add the units once', async () => {
  const item = await variant(10);
  const { order } = await shipped({ [item.id]: 4 });
  const { version } = await ok(act(order.id, 'status', RETURNED));
  const body = { items: [{ variantId: item.id, quantity: 4 }], note: 'Checked', version };
  const replies = await Promise.all(Array.from({ length: 8 }, () => admin.post(`/admin/orders/${order.id}/restock`, body)));
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, ...Array(7).fill(409)]);
  assert.equal(await stock(h.db, item.id), '10/0/10');
});

test('delivered and returned at the same moment: one of them wins', async () => {
  const item = await variant(10);
  const { order } = await shipped({ [item.id]: 1 });
  const { version } = await see(order.id);
  const replies = await Promise.all([admin.post(`/admin/orders/${order.id}/status`, { ...RETURNED, version }), admin.post(`/admin/orders/${order.id}/status`, { status: 'delivered', version })]);
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409]);
});

test('only administrators can do it', async () => {
  const item = await variant(10);
  const { order, browser } = await shipped({ [item.id]: 1 });
  const { client } = await customer();
  for (const [who, status] of [[h.client(), 401], [browser, 401], [client, 403]] as const) {
    assert.equal((await act(order.id, 'status', RETURNED, who)).status, status);
    assert.equal((await act(order.id, 'restock', { items: [{ variantId: item.id, quantity: 1 }], note: 'Mine' }, who)).status, status);
  }
  assert.equal((await see(order.id)).status, 'shipped');
});

test('the database itself refuses returned stock that does not fit the order', async () => {
  const item = await variant(10);
  const { order } = await shipped({ [item.id]: 2 });
  const adminId = (await admin.get('/me')).body.data.id as string;
  const { sku } = await h.db.selectFrom('product_variants').select('sku').where('id', '=', item.id).executeTakeFirstOrThrow();
  const attempt = (units: number, { event = units, times = 1 } = {}) =>
    h.db.transaction().execute(async (tx) => {
      for (let i = 0; i < times; i += 1) {
        await sql`WITH r AS (SELECT r.id, r.variant_id FROM stock_reservations r JOIN order_items i ON i.id = r.order_item_id WHERE i.order_id = ${order.id}),
          v AS (UPDATE product_variants v SET on_hand_qty = on_hand_qty + ${units}::int FROM r WHERE v.id = r.variant_id RETURNING v.id, v.on_hand_qty, v.reserved_qty)
          INSERT INTO inventory_movements (variant_id, kind, delta, qty_before, qty_after, reserved_delta, reserved_before, reserved_after, reservation_id, reason, actor_user_id)
          SELECT v.id, 'order_returned', ${units}::int, v.on_hand_qty - ${units}::int, v.on_hand_qty, 0, v.reserved_qty, v.reserved_qty, r.id, 'Forged', ${adminId}::uuid FROM v, r`.execute(tx);
      }
      if (event > 0) await sql`INSERT INTO order_events (order_id, kind, note, details, actor_kind, actor_user_id) VALUES (${order.id}, 'restocked', 'Forged', ${JSON.stringify({ units: event, items: [{ sku, sent: 2, returned: event }] })}, 'administrator', ${adminId})`.execute(tx);
    });
  await assert.rejects(attempt(1), /Returned stock does not match/, 'the order is still on its way');
  await ok(act(order.id, 'status', RETURNED));
  await assert.rejects(attempt(3), /Returned stock does not match/, 'more than was sent');
  await assert.rejects(attempt(1, { event: 0 }), /Returned stock does not match/, 'without an entry in the history');
  await assert.rejects(attempt(1, { event: 2 }), /Returned stock does not match/, 'the entry says something else');
  await assert.rejects(attempt(1, { times: 2, event: 2 }), /returned_once_idx/);
  await attempt(2);
  await assert.rejects(attempt(1), /once_idx/);
  assert.equal(await stock(h.db, item.id), '10/0/10');
});

test('the history of an order cannot say that units came back when the stock did not move', async () => {
  const item = await variant(10);
  const { order } = await shipped({ [item.id]: 2 });
  const { sku } = await h.db.selectFrom('product_variants').select('sku').where('id', '=', item.id).executeTakeFirstOrThrow();
  const { id: actor } = await h.db.selectFrom('users').select('id').where('role', '=', 'admin').executeTakeFirstOrThrow();
  const claim = (details: object) => sql`INSERT INTO order_events (order_id, kind, actor_user_id, actor_kind, note, details)
    VALUES (${order.id}, 'restocked', ${actor}, 'administrator', 'Checked', ${JSON.stringify(details)})`.execute(h.db);
  const two = { units: 2, items: [{ sku, sent: 2, returned: 2 }] };
  await assert.rejects(claim(two), /Returned stock does not match/, 'not returned');
  await ok(act(order.id, 'status', RETURNED));
  for (const details of [two, { units: 2, items: [] }, { units: 1, items: [{ sku, sent: 2, returned: 1 }] }]) await assert.rejects(claim(details), /Returned stock does not match/);
  assert.equal(await stock(h.db, item.id), '8/0/8');

  // The real way still works, and says for each item what came back.
  const body = { items: [{ variantId: item.id, quantity: 1 }], note: 'One is fit to sell' };
  await ok(act(order.id, 'restock', body));
  assert.equal(await stock(h.db, item.id), '9/0/9');
});
