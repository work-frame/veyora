import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Writable } from 'node:stream';
import { after, beforeEach, test } from 'node:test';
import { sql } from 'kysely';
import { pino } from 'pino';
import { createApp } from '../../src/app.ts';
import { silentLogger, testEnv, testImages, withServer } from '../helpers.ts';
import { GUEST_LIMITS } from '../../src/modules/orders/guest-orders.routes.ts';
import { requestGuestCancellation } from '../../src/modules/orders/guest-orders.service.ts';
import { issueToken, purgeExpiredOrderAccess } from '../../src/modules/orders/order-access.ts';
import { expireOverdueOrders } from '../../src/modules/orders/orders.service.ts';
import type { OrderResponse } from '../../src/modules/orders/orders.schemas.ts';
import { unique } from './catalog-fixtures.ts';
import { setUpShop, TEST_METHODS } from './checkout-fixtures.ts';
import { Client, createHarness, type Reply } from './harness.ts';
import { apply, assertStockConsistent, bypassingTriggers, makeOverdue, stock } from './order-fixtures.ts';

const h = await createHarness('guest_access', { paymentMethods: TEST_METHODS });
after(async () => {
  await assertStockConsistent(h.db);
  await h.close();
});
const { variant, customer, contact, buy } = await setUpShop(h);
beforeEach(() => h.resetLimits());

const INVALID = { code: 'VALIDATION_ERROR', message: 'This link is invalid or has expired. Please request a new one.' };
const item = await variant(500);
/** A new guest with an order, and the link from its email. */
async function guestOrder(extra: object = {}) {
  await h.resetLimits();
  const email = `${unique('guest')}@example.test`;
  const browser = h.client();
  const order = await buy(browser, { [item.id]: 1 }, { contact: { ...contact, email }, ...extra });
  return { email, browser, order, link: await h.tokenFor(email) };
}
const open = (token: unknown, client = h.client()) => client.post('/orders/access', { token });
const invalid = (res: Reply, what = '') => assert.deepEqual([res.status, res.body.error], [400, INVALID], what);
const statusOf = async (id: string) => (await h.db.selectFrom('orders').select('status').where('id', '=', id).executeTakeFirstOrThrow()).status;
/** The browser asks to cancel, and the link arrives by email. */
async function cancelLink({ browser, order, email }: { browser: Client; order: OrderResponse; email: string }): Promise<string> {
  assert.equal((await browser.post(`/orders/${order.id}/cancel-request`)).status, 202);
  const token = await h.tokenFor(email);
  assert.match(h.outbox.findLast((m) => m.to === email)?.text ?? '', /\/cancel-order\.html#token=/);
  return token;
}
const confirm = (token: unknown, client = h.client()) => client.post('/orders/cancel-confirm', { token, confirm: true });
const age = (orderId: string, kind: string) =>
  bypassingTriggers(h.db, (tx) =>
    sql`UPDATE order_access SET created_at = created_at - interval '1 year', expires_at = now() - interval '1 second' WHERE order_id = ${orderId} AND kind = ${kind}`.execute(tx));

test('the browser that ordered sees the order for a day; the emailed link opens it anywhere for 30 days', async () => {
  const { browser, order, link, email } = await guestOrder();
  const own = await browser.get(`/orders/${order.id}`);
  assert.equal(own.status, 200);
  assert.deepEqual([own.body.data.totalKobo, own.body.data.items, own.body.data.shippingAddressSnapshot.street], [order.totalKobo, order.items, '12 Allen Avenue']);

  const phone = h.client();
  const opened = await open(link, phone);
  assert.equal(opened.status, 200);
  assert.deepEqual(opened.body.data, own.body.data);
  const cookie = opened.headers.getSetCookie().join();
  assert.match(cookie, new RegExp(`^veyora_order_${order.id}=[\\w-]{43}; Path=/; Expires=.*; HttpOnly; SameSite=Lax$`));
  assert.equal((await phone.get(`/orders/${order.id}`)).status, 200);
  assert.equal((await open(link)).status, 200, 'the link can be opened many times');

  // Contact details stay hidden from whoever holds the link.
  assert.deepEqual([opened.body.data.customerEmail, opened.body.data.customerPhone, opened.body.data.shippingAddressSnapshot.phone], ['g•••@example.test', '•••• 567', '•••• 567']);
  assert.ok(!JSON.stringify(opened.body).includes(email));

  const { rows } = await sql<{ kind: string; hours: number }>`SELECT kind, round(extract(epoch FROM expires_at - created_at) / 3600)::int AS hours FROM order_access WHERE order_id = ${order.id} GROUP BY 1, 2 ORDER BY 1`.execute(h.db);
  assert.deepEqual(rows, [{ kind: 'view_cookie', hours: 24 }, { kind: 'view_link', hours: 720 }]);
});

test('nothing guessable opens an order', async () => {
  const { order, email, link } = await guestOrder();
  const stranger = h.client();
  for (const id of [order.id, '00000000-0000-4000-8000-000000000000']) {
    const res = await stranger.get(`/orders/${id}`);
    assert.deepEqual([res.status, res.body.error.code], [401, 'UNAUTHENTICATED'], 'the same whether or not it exists');
  }
  assert.equal((await stranger.get(`/orders/${order.orderNumber}`)).status, 404);
  const hash = createHash('sha256').update(link).digest();
  for (const guess of [order.orderNumber, order.id, email, link.slice(0, -1), `${link}x`, link.toLowerCase(), hash.toString('hex'), hash.toString('base64url'), '%', "' OR 1=1 --"]) {
    invalid(await open(guess), guess);
  }
  for (const body of [{}, { token: '' }, { token: null }, { token: [link] }, { token: 'x'.repeat(201) }, { token: link, orderId: order.id }, { orderNumber: order.orderNumber, email }]) {
    assert.equal((await stranger.post('/orders/access', body)).status, 400, JSON.stringify(body));
  }
  // A token in the address is ignored.
  assert.equal((await stranger.get(`/orders/${order.id}?token=${link}`)).status, 401);
  // Another website cannot do it for the guest.
  assert.equal((await stranger.request('POST', '/orders/access', { token: link }, { origin: 'https://evil.example' })).status, 403);
});

test('one guest\'s access never reaches another order', async () => {
  const [one, other] = [await guestOrder(), await guestOrder()];
  assert.equal((await one.browser.get(`/orders/${other.order.id}`)).status, 401);
  // The right token under the other order's cookie name.
  const token = new RegExp(`veyora_order_${one.order.id}=([\\w-]+)`).exec(one.browser.cookie ?? '')?.[1];
  assert.ok(token);
  const forged = h.client();
  forged.cookie = `veyora_order_${other.order.id}=${token}`;
  for (const res of [await forged.get(`/orders/${other.order.id}`), await forged.post(`/orders/${other.order.id}/cancel-request`), await one.browser.post(`/orders/${other.order.id}/cancel-request`)]) {
    assert.equal(res.status, 401);
  }
  // Accounts and guests stay apart, in both directions.
  const { client } = await customer();
  const theirs = await buy(client, { [item.id]: 1 }, { contact });
  assert.equal((await one.browser.get(`/orders/${theirs.id}`)).status, 401);
  assert.equal((await client.get(`/orders/${one.order.id}`)).status, 404);
  assert.equal((await client.get('/orders')).body.data.total, 1);
  await assert.rejects(issueToken(h.db, theirs.id, 'view_link'), /only for guest orders/);
  // Signing in does not lose the order this browser placed.
  await h.createUser(one.email);
  await one.browser.post('/auth/login', { email: one.email, password: 'correct horse battery' });
  assert.equal((await one.browser.get(`/orders/${one.order.id}`)).status, 200);
  assert.equal((await one.browser.get('/orders')).body.data.total, 0, 'but it does not join the account');
});

test('a second order keeps access to the first', async () => {
  const { browser, order, email } = await guestOrder();
  const second = await buy(browser, { [item.id]: 1 }, { contact: { ...contact, email } });
  assert.deepEqual([(await browser.get(`/orders/${order.id}`)).status, (await browser.get(`/orders/${second.id}`)).status], [200, 200]);
});

test('each kind of token works only for its own purpose', async () => {
  const guest = await guestOrder();
  const cancel = await cancelLink(guest);
  const cookie = new RegExp(`veyora_order_${guest.order.id}=([\\w-]+)`).exec(guest.browser.cookie ?? '')?.[1] ?? '';
  for (const [name, token] of [['cancel link', cancel], ['cookie', cookie]] as const) invalid(await open(token), name);
  for (const [name, token] of [['view link', guest.link], ['cookie', cookie]] as const) {
    invalid(await confirm(token), name);
    invalid(await h.client().post('/orders/cancel-check', { token }), name);
  }
  for (const token of [guest.link, cancel]) {
    const forged = h.client();
    forged.cookie = `veyora_order_${guest.order.id}=${token}`;
    assert.equal((await forged.get(`/orders/${guest.order.id}`)).status, 401);
  }
  assert.equal(await statusOf(guest.order.id), 'pending');
});

test('expired tokens stop working, and the clean-up removes only those', async () => {
  const guest = await guestOrder();
  const cancel = await cancelLink(guest);
  for (const kind of ['view_link', 'view_cookie', 'cancel_link']) await age(guest.order.id, kind);
  invalid(await open(guest.link));
  invalid(await confirm(cancel));
  invalid(await h.client().post('/orders/cancel-check', { token: cancel }));
  assert.equal((await guest.browser.get(`/orders/${guest.order.id}`)).status, 401);
  assert.equal(await statusOf(guest.order.id), 'pending');

  const working = await guestOrder();
  await purgeExpiredOrderAccess(h.db);
  assert.equal((await h.db.selectFrom('order_access').select('id').where('order_id', '=', guest.order.id).execute()).length, 0);
  assert.equal((await open(working.link)).status, 200);
});

test('a lost link is replaced by email, and opening the new one ends the old ones', async () => {
  const { browser, order, email, link } = await guestOrder();
  const other = h.client();
  await open(link, other);
  const ask = (body: object) => h.client().post('/orders/access/request', body);
  assert.equal((await ask({ orderNumber: ` ${order.orderNumber.toLowerCase()} `, email: email.toUpperCase() })).status, 202);
  const fresh = await h.tokenFor(email);
  assert.notEqual(fresh, link);

  // Sending changes nothing yet: the email may never arrive, or a stranger may have asked.
  assert.deepEqual([(await open(link)).status, (await other.get(`/orders/${order.id}`)).status], [200, 200]);
  const later = h.client();
  assert.equal((await open(fresh, later)).status, 200);
  invalid(await open(link), 'the older link');
  assert.deepEqual([(await browser.get(`/orders/${order.id}`)).status, (await other.get(`/orders/${order.id}`)).status], [401, 401]);
  assert.equal((await later.get(`/orders/${order.id}`)).status, 200);
  // Opening it again ends nothing.
  assert.equal((await open(fresh)).status, 200);
  assert.equal((await later.get(`/orders/${order.id}`)).status, 200);
});

test('asking for a link never says whether an order exists', async () => {
  const { order, email } = await guestOrder();
  const { client, email: accountEmail } = await customer();
  const account = await buy(client, { [item.id]: 1 }, { contact });
  await h.background.idle();
  const before = h.outbox.length;
  const replies = [];
  for (const body of [
    { orderNumber: order.orderNumber, email: 'other@example.test' }, { orderNumber: 'VYR-2612-ZZZZZZ', email },
    { orderNumber: account.orderNumber, email: accountEmail }, { orderNumber: '%', email },
  ]) replies.push(await h.client().post('/orders/access/request', body));
  await h.background.idle();
  assert.equal(h.outbox.length, before, 'nothing was sent');
  assert.equal((await h.db.selectFrom('order_emails').select('id').where('order_id', '=', account.id).where('kind', '=', 'order_link').execute()).length, 0);
  const real = await h.client().post('/orders/access/request', { orderNumber: order.orderNumber, email });
  for (const res of replies) assert.deepEqual([res.status, res.body], [real.status, real.body]);
  await h.background.idle();
  assert.equal(h.outbox.length, before + 1);
});

test('a guest cancels only through the emailed link, once, and only by confirming', async () => {
  const guest = await guestOrder();
  const { order, browser } = guest;
  const before = await stock(h.db, item.id);
  assert.equal((await browser.post(`/orders/${order.id}/cancel`, { confirm: true })).status, 401, 'seeing an order does not allow cancelling it');
  assert.equal((await h.client().post(`/orders/${order.id}/cancel-request`)).status, 401);
  const token = await cancelLink(guest);
  assert.equal(await statusOf(order.id), 'pending');
  const { rows } = await sql`SELECT round(extract(epoch FROM expires_at - created_at) / 60)::int AS minutes FROM order_access WHERE order_id = ${order.id} AND kind = 'cancel_link'`.execute(h.db);
  assert.deepEqual(rows, [{ minutes: 30 }]);

  const phone = h.client();
  for (let i = 0; i < 2; i += 1) {
    const check = await phone.post('/orders/cancel-check', { token });
    assert.deepEqual([check.status, check.body.data], [200, { orderNumber: order.orderNumber, createdAt: order.createdAt, itemCount: 1, totalKobo: order.totalKobo, items: [{ name: order.items[0]?.nameSnapshot, options: {}, quantity: 1 }] }]);
  }
  for (const body of [{ token }, { token, confirm: false }, { token, confirm: 'true' }]) assert.equal((await phone.post('/orders/cancel-confirm', body)).status, 400);
  assert.equal(await statusOf(order.id), 'pending', 'looking changes nothing');

  const done = await confirm(token, phone);
  assert.deepEqual([done.status, done.body.data], [200, { orderNumber: order.orderNumber, status: 'cancelled' }]);
  assert.equal((await phone.get(`/orders/${order.id}`)).status, 401, 'it does not show the order');
  invalid(await confirm(token), 'used');
  invalid(await h.client().post('/orders/cancel-check', { token }), 'used');
  assert.notEqual(await stock(h.db, item.id), before);
  assert.equal((await browser.get(`/orders/${order.id}`)).body.data.cancelReason, 'customer');
  assert.equal((await browser.post(`/orders/${order.id}/cancel-request`)).status, 409);

  const events = await h.db.selectFrom('order_events').select(['kind', 'to_value', 'actor_kind', 'actor_user_id']).where('order_id', '=', order.id).orderBy('created_at').execute();
  assert.deepEqual(events.map((e) => Object.values(e)), [['placed', null, 'guest', null], ['cancel_requested', null, 'guest', null], ['status', 'cancelled', 'guest', null]]);
});

test('a new cancellation link ends the previous one at once', async () => {
  const guest = await guestOrder();
  const first = await cancelLink(guest);
  const second = await cancelLink(guest);
  invalid(await confirm(first));
  assert.equal((await h.client().post('/orders/cancel-check', { token: second })).status, 200);
  await requestGuestCancellation(h.db, guest.order.id); // Nothing sends this one yet.
  invalid(await confirm(second), 'ended by the request, not by the email');
  assert.equal((await confirm(await cancelLink(guest))).status, 200);
});

test('whatever moves the order on ends its cancellation links', async () => {
  const cases: [string, object, (id: string) => Promise<unknown>][] = [
    ['paid', {}, (id) => apply(h.db, id, 'paid')],
    ['accepted', { paymentMethodId: 'test_on_delivery' }, (id) => apply(h.db, id, 'acceptedForPayOnDelivery')],
    ['expired', {}, (id) => apply(h.db, id, 'expired')],
    ['cancelled by the shop', {}, (id) => apply(h.db, id, 'cancelledByAdministrator')],
  ];
  for (const [what, extra, change] of cases) {
    const guest = await guestOrder(extra);
    const token = await cancelLink(guest);
    await change(guest.order.id);
    const status = await statusOf(guest.order.id);
    invalid(await confirm(token), what);
    assert.equal(await statusOf(guest.order.id), status);
    await assert.rejects(issueToken(h.db, guest.order.id, 'cancel_link'), /Only an unpaid order/);
    assert.equal((await guest.browser.get(`/orders/${guest.order.id}`)).status, 200, 'viewing still works');
  }
});

test('confirming many times at once cancels once', async () => {
  const guest = await guestOrder();
  const token = await cancelLink(guest);
  await h.background.idle();
  const before = h.outbox.length;
  const replies = await Promise.all(Array.from({ length: 8 }, () => confirm(token)));
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, ...Array(7).fill(400)]);
  await h.background.idle();
  assert.equal(h.outbox.length, before + 1, 'one email');
  assert.equal((await h.db.selectFrom('order_events').select('id').where('order_id', '=', guest.order.id).where('kind', '=', 'status').execute()).length, 1);
});

test('confirming while the deadline passes: one of them does it', async () => {
  for (let i = 0; i < 5; i += 1) {
    const guest = await guestOrder();
    const token = await cancelLink(guest);
    await makeOverdue(h.db, guest.order.id);
    const [reply, expired] = await Promise.all([confirm(token), expireOverdueOrders(h.db, silentLogger)]);
    assert.equal((reply.status === 200 ? 1 : 0) + expired, 1, `reply ${reply.status}, expired ${expired}`);
    assert.equal((await h.db.selectFrom('order_events').select('id').where('order_id', '=', guest.order.id).where('kind', '=', 'status').execute()).length, 1);
  }
});

test('opening the old and new link at once never leaves the old one working', async () => {
  for (let i = 0; i < 5; i += 1) {
    const { order, email, link } = await guestOrder();
    await h.client().post('/orders/access/request', { orderNumber: order.orderNumber, email });
    const fresh = await h.tokenFor(email);
    const browsers = Array.from({ length: 6 }, () => h.client());
    const replies = await Promise.all(browsers.map((b, n) => open(n % 2 ? fresh : link, b)));
    for (const [n, r] of replies.entries()) if (n % 2) assert.equal(r.status, 200);
    invalid(await open(link));
    for (const [n, b] of browsers.entries()) assert.equal((await b.get(`/orders/${order.id}`)).status, n % 2 ? 200 : 401, `browser ${n}`);
  }
});

test('one link cannot fill the database with cookies', async () => {
  const { order, link } = await guestOrder();
  for (let i = 0; i < 15; i += 1) assert.equal((await open(link)).status, 200);
  assert.equal((await h.db.selectFrom('order_access').select('id').where('order_id', '=', order.id).where('kind', '=', 'view_cookie').execute()).length, 10);
});

test('limits: bad links, replacements, cancellation requests and confirmations', async () => {
  const guest = await guestOrder();
  for (let i = 0; i < GUEST_LIMITS.badLinkIp.limit; i += 1) invalid(await open(`wrong-${i}`));
  assert.equal((await open('wrong')).status, 429);
  assert.equal((await open(guest.link)).status, 429, 'a correct guess would not be recognised either');
  assert.equal((await h.client().post('/orders/cancel-check', { token: 'wrong' })).status, 429);
  await h.resetLimits();
  for (let i = 0; i < GUEST_LIMITS.badLinkIp.limit + 5; i += 1) assert.equal((await open(guest.link)).status, 200, 'working links are not counted');

  // For one order: the same answer, but no more email.
  await h.resetLimits();
  await h.background.idle();
  const ask = async () => {
    const res = await h.client().post('/orders/access/request', { orderNumber: guest.order.orderNumber, email: guest.email });
    await h.background.idle();
    return res.status;
  };
  const before = h.outbox.length;
  for (let i = 0; i < GUEST_LIMITS.linkIp.limit; i += 1) assert.equal(await ask(), 202);
  assert.equal(h.outbox.length, before + GUEST_LIMITS.linkOrder.limit);
  assert.equal(await ask(), 429);

  await h.resetLimits();
  await open(await h.tokenFor(guest.email), guest.browser);
  for (let i = 0; i < GUEST_LIMITS.cancelRequestOrder.limit; i += 1) assert.equal((await guest.browser.post(`/orders/${guest.order.id}/cancel-request`)).status, 202);
  assert.equal((await guest.browser.post(`/orders/${guest.order.id}/cancel-request`)).status, 429);
  for (let i = 0; i < GUEST_LIMITS.cancelConfirmIp.limit; i += 1) invalid(await confirm(`wrong-${i}`));
  assert.equal((await confirm(await h.tokenFor(guest.email))).status, 429);
  assert.equal(await statusOf(guest.order.id), 'pending');
});

test('tokens are stored only as hashes, and never logged or returned', async () => {
  let log = '';
  const logger = pino({ level: 'trace' }, new Writable({ write: (chunk, _e, done) => { log += chunk; done(); } }));
  const app = createApp({ env: testEnv, logger, db: h.db, mailer: { send: async (m) => void h.outbox.push(m) }, background: h.background, images: testImages, paymentMethods: TEST_METHODS });
  await withServer(app, async (url) => {
    const email = `${unique('guest')}@example.test`;
    const browser = new Client(url);
    const order = await buy(browser, { [item.id]: 1 }, { contact: { ...contact, email } });
    const link = await h.tokenFor(email);
    const replies = [await browser.post('/orders/access', { token: link }), await browser.get(`/orders/${order.id}`), await browser.post(`/orders/${order.id}/cancel-request`)];
    const cancel = await h.tokenFor(email);
    const cookie = new RegExp(`veyora_order_${order.id}=([\\w-]+)`).exec(browser.cookie ?? '')?.[1] ?? '';
    replies.push(await browser.post('/orders/cancel-check', { token: cancel }), await browser.post('/orders/access', { token: `${link}x` }));
    const stored = await sql<{ all: string }>`SELECT concat((SELECT json_agg(t) FROM order_access t), (SELECT json_agg(t) FROM order_emails t), (SELECT json_agg(t) FROM order_events t), (SELECT json_agg(t) FROM orders t)) AS all`.execute(h.db);
    replies.push(await browser.post('/orders/cancel-confirm', { token: cancel, confirm: true }));
    await h.background.idle();
    for (const [name, token] of [['link', link], ['cancel', cancel], ['cookie', cookie]] as const) {
      assert.equal(token.length, 43, name);
      assert.ok(!stored.rows[0]?.all.includes(token) && !stored.rows[0]?.all.includes(Buffer.from(token).toString('hex')), `${name} in the database`);
      assert.ok(!log.includes(token), `${name} in the log`);
      for (const res of replies) assert.ok(!JSON.stringify(res.body).includes(token), `${name} in a response`);
      assert.ok(stored.rows[0]?.all.includes(createHash('sha256').update(token).digest('hex')), `${name}: only its hash`);
    }
    assert.ok(log.includes('/api/v1/orders/access'), 'the requests were logged');
    assert.ok(!log.includes(email), 'and no email address');
  });
});

test('on https the order cookie is Secure and __Host-', async () => {
  const { link } = await guestOrder();
  const env = { ...testEnv, NODE_ENV: 'production' as const, PUBLIC_ORIGIN: 'https://shop.example' };
  const app = createApp({ env, logger: silentLogger, db: h.db, mailer: { send: async () => {} }, background: h.background, images: testImages });
  await withServer(app, async (url) => {
    const res = await fetch(`${url}/api/v1/orders/access`, { method: 'POST', headers: { origin: env.PUBLIC_ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ token: link }) });
    assert.match(res.headers.get('set-cookie') ?? '', /^__Host-veyora_order_[0-9a-f-]{36}=[\w-]{43}; Path=\/; Expires=.*; HttpOnly; Secure; SameSite=Lax$/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  });
});
