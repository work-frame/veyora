import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { after, beforeEach, test } from 'node:test';
import { pino } from 'pino';
import { createApp } from '../../src/app.ts';
import { Background } from '../../src/lib/background.ts';
import { CONTACT_LIMITS } from '../../src/modules/contact/contact.routes.ts';
import { adminOrderResponse } from '../../src/modules/orders/admin-orders.schemas.ts';
import { createOrderEmailSender } from '../../src/modules/orders/order-email-sender.ts';
import { silentLogger, testEnv, testImages, withServer } from '../helpers.ts';
import { unique } from './catalog-fixtures.ts';
import { setUpShop } from './checkout-fixtures.ts';
import { Client, createHarness } from './harness.ts';

/** What the shop itself receives: alerts about new orders, and messages from the contact page. */
const SHOP = ['orders@shop.test', 'owner@shop.test'];
const h = await createHarness('shop_messages', { env: { ORDER_ALERT_EMAILS: SHOP, CONTACT_EMAIL: 'hello@shop.test' } });
after(() => h.close());
const { admin, variant, contact, buy, area } = await setUpShop(h);
beforeEach(() => h.resetLimits());
const item = await variant(100);
const order = async (client = h.client()) => buy(client, { [item.id]: 2 }, { paymentMethodId: 'pay_on_delivery', contact: { ...contact, email: `${unique('guest')}@example.test` } });
const alerts = async () => {
  await h.background.idle();
  return h.outbox.filter((m) => m.to === SHOP.join(', '));
};
const MESSAGE = { name: 'Ada Obi', email: 'ada@example.test', orderNumber: 'VYR-2701-ABC234', message: 'When does my parcel arrive?' };

test('the shop is told about each new order once, without personal details', async () => {
  const placed = await order();
  const [alert, ...more] = await alerts();
  assert.equal(more.length, 0);
  assert.match(alert?.subject ?? '', new RegExp(`^New order ${placed.orderNumber}: ₦`));
  for (const fact of [placed.orderNumber, 'Pay on delivery', area.name ?? '', 'Lagos', `/admin/order.html?id=${placed.id}`]) assert.ok(alert?.text.includes(fact), fact);
  for (const secret of ['Ada', 'Allen', 'Ikeja', '0803', '@example.test', 'token=']) assert.ok(!alert?.text.includes(secret), secret);
  const seen = adminOrderResponse.parse((await admin.get(`/admin/orders/${placed.id}`)).body.data);
  assert.deepEqual(seen.emails.map((e) => [e.kind, e.status]).sort(), [['order_received', 'sent'], ['shop_new_order', 'sent']]);
  assert.equal(seen.guestAccess?.links, 1, 'the alert makes no link of its own');
});

test('an alert that cannot be sent waits, and does not disturb the order', async () => {
  const background = new Background(silentLogger);
  const app = createApp({
    env: { ...testEnv, ORDER_ALERT_EMAILS: SHOP }, logger: silentLogger, db: h.db, background, images: testImages,
    mailer: { send: async () => { throw Object.assign(new Error(), { code: 'ECONNECTION' }); } },
  });
  let id = '';
  await withServer(app, async (url) => {
    id = (await order(new Client(url))).id;
    await background.idle();
  });
  const due = await h.db.selectFrom('order_emails').select(['kind', 'status', 'last_error']).where('order_id', '=', id).where('kind', '=', 'shop_new_order').executeTakeFirst();
  assert.deepEqual(due, { kind: 'shop_new_order', status: 'due', last_error: 'ECONNECTION' });
  // If the setting is emptied meanwhile, it is dropped instead of failing for ever.
  await h.db.updateTable('order_emails').set({ next_attempt_at: new Date(0) }).where('order_id', '=', id).execute();
  await createOrderEmailSender({ db: h.db, mailer: { send: async () => {} }, background: new Background(silentLogger), publicOrigin: testEnv.PUBLIC_ORIGIN, logger: silentLogger, reviewMode: false }).sendDue();
  assert.equal((await h.db.selectFrom('order_emails').select('status').where('order_id', '=', id).where('kind', '=', 'shop_new_order').executeTakeFirst())?.status, 'skipped');
});

test('a message reaches the shop as it was written, and the answer goes to the visitor', async () => {
  const client = h.client();
  assert.deepEqual((await client.get('/contact')).body.data, { available: true });
  const res = await client.post('/contact', { ...MESSAGE, message: 'First line\nSecond <b>line</b>' });
  assert.deepEqual([res.status, res.body.data.message], [200, 'Your message has been sent. We answer by email.']);
  const mail = h.outbox.at(-1);
  assert.deepEqual([mail?.to, mail?.replyTo, mail?.subject], ['hello@shop.test', 'ada@example.test', 'Message from the website about VYR-2701-ABC234']);
  assert.ok(mail?.text.includes('First line\nSecond <b>line</b>'));
});

test('bad messages are refused, and nobody can add headers or recipients', async () => {
  const before = h.outbox.length;
  for (const bad of [{}, { ...MESSAGE, email: 'nobody' }, { ...MESSAGE, email: 'a@b.test\nBcc: x@evil.test' }, { ...MESSAGE, message: 'short' }, { ...MESSAGE, message: 'x'.repeat(2001) }, { ...MESSAGE, name: '' }, { ...MESSAGE, to: 'x@evil.test' }]) {
    assert.equal((await h.client().post('/contact', bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal(h.outbox.length, before);
  assert.equal((await h.client().request('POST', '/contact', MESSAGE, { origin: 'https://evil.example' })).status, 403);
  await h.client().post('/contact', { ...MESSAGE, name: 'Ada\nBcc: x@evil.test', orderNumber: 'A\r\nBcc: x@evil.test' });
  assert.doesNotMatch(`${h.outbox.at(-1)?.subject}`, /[\r\n]/);
});

test('one sender, one address and everyone together are limited', async () => {
  const send = (email: string) => h.client().post('/contact', { ...MESSAGE, email });
  for (let i = 0; i < CONTACT_LIMITS.sender.limit; i += 1) assert.equal((await send('same@example.test')).status, 200);
  assert.equal((await send('same@example.test')).status, 429);
  for (let i = CONTACT_LIMITS.sender.limit + 1; i < CONTACT_LIMITS.ip.limit; i += 1) assert.equal((await send(`n${i}@example.test`)).status, 200);
  assert.equal((await send('last@example.test')).status, 429);
});

test('without an address there is no form, and a mail server that refuses is not called a success', async () => {
  let log = '';
  const logger = pino(new Writable({ write: (chunk, _encoding, done) => { log += chunk; done(); } }));
  const build = (env: object) => createApp({
    env: { ...testEnv, ...env }, logger, db: h.db, background: h.background, images: testImages,
    mailer: { send: async () => { throw Object.assign(new Error('550 ada@example.test When does my parcel arrive?'), { code: 'EENVELOPE', responseCode: 550 }); } },
  });
  await withServer(build({}), async (url) => {
    assert.deepEqual((await new Client(url).get('/contact')).body.data, { available: false });
    assert.equal((await new Client(url).post('/contact', MESSAGE)).status, 503);
  });
  await withServer(build({ CONTACT_EMAIL: 'hello@shop.test' }), async (url) => {
    const res = await new Client(url).post('/contact', MESSAGE);
    assert.deepEqual([res.status, res.body.error.message], [503, 'Your message could not be sent. Please try again later.']);
  });
  assert.match(log, /EENVELOPE 550/);
  assert.ok(!/ada@example|my parcel/.test(log), 'the log holds no personal data');
});
