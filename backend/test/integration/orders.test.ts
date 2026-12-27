import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { sql } from 'kysely';
import { silentLogger } from '../helpers.ts';
import { createDatabase } from '../../src/db/pool.ts';
import { expireOverdueOrders } from '../../src/modules/orders/orders.service.ts';
import { orderPage } from '../../src/modules/orders/orders.schemas.ts';
import { setUpShop, TEST_METHODS } from './checkout-fixtures.ts';
import { createHarness } from './harness.ts';
import { apply, assertStockConsistent, makeOverdue, setOrder, stock } from './order-fixtures.ts';

const h = await createHarness('orders', { paymentMethods: TEST_METHODS });
after(async () => {
  await assertStockConsistent(h.db);
  await h.close();
});
const { delivery, area, method, variant, customer, contact, buy, fill, quote, request, send } = await setUpShop(h);

beforeEach(() => h.resetLimits()); // All requests come from one address.

const events = async (id: string) =>
  (await h.db.selectFrom('order_events').selectAll().where('order_id', '=', id).orderBy('created_at').orderBy('kind').execute())
    .map((e) => [e.kind, e.from_value, e.to_value, e.actor_kind, e.actor_user_id]);
const statusOf = async (id: string) => (await h.db.selectFrom('orders').select(['status', 'cancel_reason']).where('id', '=', id).executeTakeFirstOrThrow());

test('customers see their own orders, and nobody else\'s', async () => {
  const item = await variant(50);
  const [one, other] = [await customer(), await customer()];
  const first = await buy(one.client, { [item.id]: 1 }, { contact });
  const second = await buy(one.client, { [item.id]: 2 }, { contact });
  const theirs = await buy(other.client, { [item.id]: 1 }, { contact });
  // A guest who types a customer's address does not reach that customer's history.
  const guest = h.client();
  const asGuest = await buy(guest, { [item.id]: 1 }, { contact: { ...contact, email: one.email } });

  const list = orderPage.parse((await one.client.get('/orders')).body.data);
  assert.deepEqual([list.total, list.items.map((o) => o.id)], [2, [second.id, first.id]]);
  assert.deepEqual(list.items[1], first);
  assert.deepEqual((await one.client.get('/orders?pageSize=1&page=2')).body.data.items.map((o: { id: string }) => o.id), [first.id]);
  assert.equal((await one.client.get('/orders?status=shipped')).body.data.total, 0);
  assert.equal((await one.client.get('/orders?status=lost')).status, 400);
  assert.deepEqual((await one.client.get(`/orders/${first.id}`)).body.data, first);

  const missing = await one.client.get('/orders/00000000-0000-4000-8000-000000000000');
  for (const id of [theirs.id, asGuest.id]) {
    for (const res of [await one.client.get(`/orders/${id}`), await one.client.post(`/orders/${id}/cancel`, { confirm: true })]) {
      assert.deepEqual([res.status, res.body], [404, missing.body], 'the same as an order that does not exist');
    }
  }
  assert.equal((await guest.get(`/orders/${asGuest.id}`)).status, 200, 'this browser placed it');
  assert.equal((await guest.get(`/orders/${theirs.id}`)).status, 401);
  assert.equal((await h.client().get(`/orders/${asGuest.id}`)).status, 401);
  assert.equal((await guest.post(`/orders/${asGuest.id}/cancel`, { confirm: true })).status, 401);
  assert.equal((await statusOf(theirs.id)).status, 'pending');
});

test('a customer cancels an unpaid order once, and only on purpose', async () => {
  const { client, userId } = await customer();
  const item = await variant(10);
  const order = await buy(client, { [item.id]: 4 }, { contact });
  for (const body of [{}, { confirm: false }, { confirm: 'true' }, { confirm: true, reason: 'x' }]) {
    assert.equal((await client.post(`/orders/${order.id}/cancel`, body)).status, 400, JSON.stringify(body));
  }
  assert.equal(await stock(h.db, item.id), '10/4/6');

  const replies = await Promise.all(Array.from({ length: 5 }, () => client.post(`/orders/${order.id}/cancel`, { confirm: true })));
  for (const res of replies) {
    assert.deepEqual([res.status, res.body.data.status, res.body.data.cancelReason, res.body.data.canCancel], [200, 'cancelled', 'customer', false]);
  }
  assert.equal(await stock(h.db, item.id), '10/0/10');
  assert.deepEqual(await events(order.id), [['placed', null, null, 'customer', userId], ['status', 'pending', 'cancelled', 'customer', userId]]);
  const { rows } = await sql`SELECT 1 FROM inventory_movements WHERE variant_id = ${item.id} AND kind = 'order_released' AND actor_user_id IS NULL`.execute(h.db);
  assert.equal(rows.length, 1);
  assert.equal((await client.get('/cart')).body.data.itemCount, 0, 'the cart is not refilled');
});

test('a paid or accepted order cannot be cancelled by the customer', async () => {
  const { client } = await customer();
  const item = await variant(10);
  const paid = await buy(client, { [item.id]: 1 }, { contact });
  const accepted = await buy(client, { [item.id]: 1 }, { contact, paymentMethodId: 'test_on_delivery' });
  await apply(h.db, paid.id, 'paid');
  await apply(h.db, accepted.id, 'acceptedForPayOnDelivery');
  for (const id of [paid.id, accepted.id]) {
    const res = await client.post(`/orders/${id}/cancel`, { confirm: true });
    assert.deepEqual([res.status, res.body.error.code], [409, 'CONFLICT']);
    assert.equal((await client.get(`/orders/${id}`)).body.data.canCancel, false);
  }
  assert.deepEqual((await events(paid.id)).slice(1), [['status', 'pending', 'confirmed', 'system', null], ['payment', 'pending', 'paid', 'system', null]]);
  assert.equal(await stock(h.db, item.id), '10/2/8');
});

test('overdue orders expire once; all others are left alone', async () => {
  const { client } = await customer();
  const item = await variant(20);
  const [overdue, paid, fresh] = [await buy(client, { [item.id]: 1 }, { contact }), await buy(client, { [item.id]: 2 }, { contact }), await buy(client, { [item.id]: 4 }, { contact })];
  const onDelivery = await buy((await customer()).client, { [item.id]: 8 }, { contact, paymentMethodId: 'test_on_delivery' });
  await apply(h.db, paid.id, 'paid');
  await makeOverdue(h.db, overdue.id);
  await makeOverdue(h.db, paid.id);
  const counts = await Promise.all(Array.from({ length: 4 }, () => expireOverdueOrders(h.db, silentLogger)));
  assert.equal(counts.reduce((a, b) => a + b, 0), 1);
  assert.equal(await expireOverdueOrders(h.db, silentLogger), 0);
  assert.deepEqual(await statusOf(overdue.id), { status: 'cancelled', cancel_reason: 'expired' });
  assert.deepEqual((await events(overdue.id)).slice(1), [['status', 'pending', 'cancelled', 'system', null]]);
  assert.deepEqual([(await statusOf(paid.id)).status, (await statusOf(fresh.id)).status, (await statusOf(onDelivery.id)).status], ['confirmed', 'pending', 'pending']);
  assert.equal(await stock(h.db, item.id), '20/14/6');
  // The customer may still try to cancel it. Nothing more happens.
  assert.equal((await client.post(`/orders/${overdue.id}/cancel`, { confirm: true })).body.data.cancelReason, 'expired');
  assert.equal(await stock(h.db, item.id), '20/14/6');
});

test('expiry skips an order in use, and one failure does not stop the others', async () => {
  const { client } = await customer();
  const [item, broken] = [await variant(10), await variant(10)];
  const [busy, failing, fine] = [await buy(client, { [item.id]: 1 }, { contact }), await buy(client, { [broken.id]: 1 }, { contact }), await buy(client, { [item.id]: 1 }, { contact })];
  for (const o of [busy, failing, fine]) await makeOverdue(h.db, o.id);
  await sql`CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated failure'; END $$`.execute(h.db);
  await sql`CREATE TRIGGER refuse BEFORE UPDATE ON product_variants FOR EACH ROW WHEN (OLD.id = ${sql.lit(broken.id)}) EXECUTE FUNCTION refuse()`.execute(h.db);
  await h.db.transaction().execute(async (tx) => {
    await sql`SELECT 1 FROM orders WHERE id = ${busy.id} FOR UPDATE`.execute(tx);
    const started = Date.now();
    assert.equal(await expireOverdueOrders(h.db, silentLogger), 1);
    assert.ok(Date.now() - started < 5_000, 'it did not wait for the busy order');
  });
  assert.deepEqual([(await statusOf(busy.id)).status, (await statusOf(failing.id)).status, (await statusOf(fine.id)).status], ['pending', 'pending', 'cancelled']);
  assert.equal(await stock(h.db, broken.id), '10/1/9');
  await sql`DROP TRIGGER refuse ON product_variants`.execute(h.db);
  assert.equal(await expireOverdueOrders(h.db, silentLogger), 2, 'and the next run finishes');
});

test('the last units go to as many buyers as there are units', async () => {
  const [a, b] = [await variant(5), await variant(50)];
  const buyers = await Promise.all(Array.from({ length: 16 }, () => customer()));
  // Half of them add the items in the opposite order.
  await Promise.all(buyers.map(({ client }, i) => fill(client, i % 2 ? { [a.id]: 1, [b.id]: 1 } : { [b.id]: 1, [a.id]: 1 })));
  const quotes = await Promise.all(buyers.map(({ client }) => quote(client)));
  const replies = await Promise.all(buyers.map(({ client }, i) => send(client, request(quotes[i]?.quoteId ?? null, { contact }))));
  assert.deepEqual(replies.map((r) => r.body.error?.code ?? 'placed').sort(), [...Array(11).fill('OUT_OF_STOCK'), ...Array(5).fill('placed')]);
  assert.deepEqual([await stock(h.db, a.id), await stock(h.db, b.id)], ['5/5/0', '50/5/45']);
});

test('a double click or two tabs place one order', async () => {
  const item = await variant(50);
  for (const sameKey of [true, false]) {
    const { client } = await customer();
    await fill(client, { [item.id]: 2 });
    const body = request((await quote(client)).quoteId, { contact });
    const replies = await Promise.all(Array.from({ length: 6 }, (_, i) => send(client, body, sameKey ? 'click' : `tab-${i}`)));
    const placed = replies.filter((r) => r.status === 201);
    assert.equal(placed.length, sameKey ? 6 : 1);
    assert.equal(new Set(placed.map((r) => r.body.data.id)).size, 1);
    assert.equal((await client.get('/orders')).body.data.total, 1);
  }
  assert.equal(await stock(h.db, item.id), '50/4/46');
});

test('guests who share an email cannot pass the limit by ordering at the same moment', async () => {
  const item = await variant(50);
  const guests = Array.from({ length: 8 }, () => h.client());
  const replies = await Promise.all(guests.map(async (guest) => {
    await fill(guest, { [item.id]: 1 });
    return send(guest, request((await quote(guest)).quoteId, { contact: { ...contact, email: 'shared@example.test' } }));
  }));
  assert.equal(replies.filter((r) => r.status === 201).length, 3);
  assert.equal(await stock(h.db, item.id), '50/3/47');
});

test('ordering, cancelling and expiring at once: no deadlock, and stock returns once', async () => {
  const pool = createDatabase({ DATABASE_URL: h.databaseUrl, DATABASE_POOL_MAX: 8 }, silentLogger);
  const deadlocks = async () => (await sql<{ n: number }>`SELECT deadlocks AS n FROM pg_stat_database WHERE datname = current_database()`.execute(h.db)).rows[0]?.n;
  const before = await deadlocks();
  const [a, b] = [await variant(30), await variant(30)];
  const buyers = await Promise.all(Array.from({ length: 8 }, () => customer()));
  await Promise.all(buyers.map(async ({ client }, i) => {
    for (let n = 0; n < 4; n += 1) {
      await h.resetLimits();
      const order = await buy(client, (i + n) % 2 ? { [a.id]: 1, [b.id]: 1 } : { [b.id]: 1, [a.id]: 1 }, { contact });
      await makeOverdue(h.db, order.id);
      const [cancelled] = await Promise.all([client.post(`/orders/${order.id}/cancel`, { confirm: true }), expireOverdueOrders(pool, silentLogger), expireOverdueOrders(pool, silentLogger)]);
      assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
      assert.equal((await events(order.id)).length, 2, 'placed, then cancelled once');
    }
  }));
  await pool.destroy();
  assert.deepEqual([await stock(h.db, a.id), await stock(h.db, b.id)], ['30/0/30', '30/0/30']);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(await deadlocks(), before);
});

test('a change being saved while the customer orders is seen, never missed', async () => {
  const { client } = await customer();
  const item = await variant(10);
  const adminId = (await h.db.selectFrom('users').select('id').where('role', '=', 'admin').executeTakeFirstOrThrow()).id;
  const cases: [string, ReturnType<typeof sql>, string][] = [
    ['price', sql`UPDATE product_variants SET price_kobo = price_kobo + 1 WHERE id = ${item.id}`, 'CONFLICT'],
    ['fee', sql`UPDATE delivery_rates SET fee_kobo = fee_kobo + 1, updated_by = ${adminId} WHERE area_id = ${area.id} AND method_id = ${method.id}`, 'CONFLICT'],
    ['delivery switched off', sql`UPDATE delivery_states SET is_active = false, updated_by = ${adminId} WHERE state = 'Lagos'`, 'CONFLICT'],
    ['product withdrawn', sql`UPDATE products SET status = 'archived' WHERE id = ${item.productId}`, 'OUT_OF_STOCK'],
  ];
  await fill(client, { [item.id]: 1 });
  for (const [what, change, code] of cases) {
    const body = request((await quote(client)).quoteId, { contact });
    assert.ok(body.quoteId, what);
    let reply: ReturnType<typeof send> | undefined;
    await h.db.transaction().execute(async (tx) => {
      await change.execute(tx);
      reply = send(client, body);
      for (let i = 0; ; i += 1) {
        const { rows } = await sql`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`.execute(h.db);
        if (rows.length > 0) break;
        assert.ok(i < 300, `${what}: the order did not wait`);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    });
    const res = await reply;
    assert.deepEqual([res?.status, res?.body.error?.code], [409, code], what);
    assert.equal(await stock(h.db, item.id), '10/0/10', what);
    if (what === 'delivery switched off') await delivery.switchState('Lagos');
  }
});

test('an order gives up on a busy shop, and changes nothing', async () => {
  const { client } = await customer();
  const item = await variant(10);
  await fill(client, { [item.id]: 1 });
  const body = request((await quote(client)).quoteId, { contact });
  await h.db.transaction().execute(async (tx) => {
    await sql`SELECT 1 FROM product_variants WHERE id = ${item.id} FOR UPDATE`.execute(tx);
    const res = await send(client, body, 'busy');
    assert.deepEqual([res.status, res.body.error.code], [503, 'SERVICE_UNAVAILABLE']);
  });
  assert.equal(await stock(h.db, item.id), '10/0/10');
  assert.equal((await send(client, body, 'busy')).status, 201, 'the same request then works');
});

test('a failure while saving undoes the order, its reservation and the emptied cart', async () => {
  const { client } = await customer();
  const item = await variant(10);
  await fill(client, { [item.id]: 1 });
  const body = request((await quote(client)).quoteId, { contact });
  await sql`CREATE FUNCTION fail_late() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated failure'; END $$`.execute(h.db);
  for (const [table, when] of [['orders', 'INSERT'], ['order_items', 'INSERT'], ['stock_reservations', 'INSERT'], ['inventory_movements', 'INSERT'], ['order_events', 'INSERT'], ['cart_items', 'DELETE']]) {
    await sql`CREATE TRIGGER zz_fail AFTER ${sql.raw(when ?? '')} ON ${sql.table(table ?? '')} FOR EACH ROW EXECUTE FUNCTION fail_late()`.execute(h.db);
    const res = await send(client, body);
    await sql`DROP TRIGGER zz_fail ON ${sql.table(table ?? '')}`.execute(h.db);
    assert.deepEqual([res.status, res.body.error.code], [500, 'UNKNOWN'], table);
    assert.ok(!JSON.stringify(res.body).includes('simulated'));
    assert.deepEqual([await stock(h.db, item.id), (await client.get('/orders')).body.data.total, (await client.get('/cart')).body.data.itemCount], ['10/0/10', 0, 1], table);
  }
  assert.equal((await send(client, body)).status, 201);
});

test('the database protects orders even from wrong code', async () => {
  const { client, userId } = await customer();
  const item = await variant(10);
  const order = await buy(client, { [item.id]: 2 }, { contact });
  const refuses = (what: string, statement: ReturnType<typeof sql>, expected: RegExp) =>
    assert.rejects(h.db.transaction().execute((tx) => statement.execute(tx)), expected, what);
  for (const column of ['total_kobo = 1, subtotal_kobo = 1, delivery_fee_kobo = 0', 'delivery_fee_kobo = 0', 'delivery_area_name = \'x\'', 'delivery_max_days = 9',
    'user_id = NULL', 'customer_email = \'x@example.test\'', 'shipping_city = \'Other\'', 'expires_at = NULL', 'order_number = \'VYR-2612-ZZZZZZ\'', 'request_key = \'x\'']) {
    await refuses(column, sql`UPDATE orders SET ${sql.raw(column)} WHERE id = ${order.id}`, /terms of an order cannot change|account order cannot be corrected|missing from its history/);
  }
  const copy = (changes: object) => sql`INSERT INTO orders SELECT (jsonb_populate_record(o, ${JSON.stringify({ id: '00000000-0000-4000-8000-0000000000aa', order_number: 'VYR-2612-ZZZZZZ', request_key: 'copy', ...changes })}::jsonb)).* FROM orders o WHERE id = ${order.id}`;
  await refuses('a total that does not add up', copy({ total_kobo: 1 }), /orders_total_adds_up/);
  await refuses('a negative fee', copy({ delivery_fee_kobo: -1, total_kobo: order.subtotalKobo - 1 }), /delivery_fee_kobo/);
  await refuses('nobody\'s order', copy({ user_id: null }), /orders_one_owner/);
  await refuses('the same key twice', copy({ request_key: (await h.db.selectFrom('orders').select('request_key').where('id', '=', order.id).executeTakeFirstOrThrow()).request_key }), /orders_user_request_key/);
  await refuses('the same number twice', copy({ order_number: order.orderNumber }), /order_number_key/);
  await refuses('a prepaid order without a deadline', copy({ expires_at: null }), /orders_prepaid_expires/);
  await refuses('an item added later', sql`INSERT INTO order_items (order_id, variant_id, quantity, product_name, sku, options, unit_price_kobo) VALUES (${order.id}, ${(await variant()).id}, 1, 'x', 'x', '{}', 1)`, /subtotal|reservations are/);
  await refuses('editing history', sql`UPDATE order_events SET note = 'x'`, /append-only/);
  await refuses('deleting history', sql`DELETE FROM order_events`, /append-only/);
  await refuses('emptying history', sql`TRUNCATE order_events CASCADE`, /append-only/);
  await refuses('history without its actor', sql`INSERT INTO order_events (order_id, kind, from_value, to_value, actor_kind) VALUES (${order.id}, 'status', 'a', 'b', 'customer')`, /names_its_actor/);
  await refuses('deleting a customer with orders', sql`DELETE FROM users WHERE id = ${userId}`, /foreign key/);
  await setOrder(h.db, order.id, { payment_status: 'failed' });
  assert.equal((await client.get(`/orders/${order.id}`)).body.data.paymentStatus, 'failed', 'the state can change');
});

test('a subtotal that is not the sum of the items is refused when the order is saved', async () => {
  const { newOrder } = await import('./order-fixtures.ts');
  const { placeOrder } = await import('../../src/modules/orders/order-stock.ts');
  const wrong = await newOrder(h.db, [[(await variant(10)).id, 2]]);
  wrong.details.subtotal_kobo -= 1;
  wrong.details.total_kobo -= 1;
  await assert.rejects(h.db.transaction().execute((tx) => placeOrder(tx, wrong)), /is not the sum of its items/);
});
