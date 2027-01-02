import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { sql } from 'kysely';
import { createApp } from '../../src/app.ts';
import { loadDemoDelivery } from '../../src/dev/demo-delivery.ts';
import { testOrderMethods } from '../../src/dev/test-order-method.ts';
import { adminOrderPage, adminOrderResponse } from '../../src/modules/orders/admin-orders.schemas.ts';
import { orderResponse } from '../../src/modules/orders/orders.schemas.ts';
import type { PaymentMethod } from '../../src/modules/orders/payment-methods.ts';
import { assertNoTestData } from '../../src/modules/orders/test-orders.ts';
import { silentLogger, testEnv, testImages } from '../helpers.ts';
import { createCategory, createProduct, unique } from './catalog-fixtures.ts';
import { ok } from './delivery-fixtures.ts';
import { asApiRole, Client, createHarness, type Harness } from './harness.ts';

const settings = {
  NODE_ENV: 'development' as const, ALLOW_TEST_ORDERS: true, PUBLIC_ORIGIN: 'http://localhost:4000',
  DATABASE_URL: 'postgresql://u:p@127.0.0.1:5433/x', SMTP_URL: 'smtp://127.0.0.1:1026',
};
let h: Harness;
let admin: Client;
let item: string;
let areaId: string;
let methodId: string;

before(async () => {
  h = await createHarness('test_orders', { paymentMethods: testOrderMethods(settings, 'development') });
  await assert.rejects(loadDemoDelivery(h.db), /Create an admin first/);
  await h.createUser('admin@example.test', 'admin');
  admin = await h.signIn('admin@example.test');
  await assertNoTestData(h.db);
  await loadDemoDelivery(h.db);
  const product = await createProduct(admin, (await createCategory(admin)).id, { stockQty: 20 });
  item = product.variants[0].id;
  const { states } = await ok<any>(h.client().get('/delivery-areas'));
  const lagos = states.find((s: any) => s.state === 'Lagos').areas[0];
  assert.match(lagos.name, /^DEMO /);
  areaId = lagos.id;
  const { options } = await ok<any>(h.client().get(`/delivery-options?areaId=${areaId}`));
  assert.equal(options.length, 2);
  for (const o of options) assert.ok(o.name.startsWith('DEMO ') && /Demonstration fee/.test(o.description), 'labelled wherever a customer sees the fee');
  methodId = options[0].methodId;
});
after(() => h.close());

const quoteFor = async (client: Client) => {
  await ok(client.post('/cart/items', { variantId: item, quantity: 2 }), 201);
  return ok<any>(client.post('/checkout/quote', { areaId, methodId }));
};
const send = (client: Client, quoteId: string, paymentMethodId = 'test_order') =>
  client.request('POST', '/orders', {
    contact: { fullName: 'Ada Obi', email: `${unique('guest')}@example.test`, phone: '08031234567' },
    shippingAddress: { street: '12 Allen Avenue', city: 'Ikeja', state: 'Lagos' }, areaId, methodId, paymentMethodId, quoteId,
  }, { 'idempotency-key': unique('key') });
const place = async () => {
  const guest = h.client();
  const quote = await quoteFor(guest);
  assert.deepEqual(quote.paymentMethods, [{ id: 'test_order', name: 'Test order – no payment taken', payOnDelivery: true }]);
  const res = await send(guest, quote.quoteId);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { guest, order: orderResponse.parse(res.body.data) };
};
const count = async () => (await h.db.selectFrom('orders').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()).n;

test('a test order goes from checkout to delivery, and is never paid', async () => {
  const { guest, order } = await place();
  assert.ok(order.isTestOrder);
  assert.deepEqual([order.status, order.paymentStatus, order.paymentMethod], ['pending', 'unpaid', 'Test order – no payment taken']);
  assert.match(order.deliveryMethod, /^DEMO /);

  const read = async () => adminOrderResponse.parse(await ok(admin.get(`/admin/orders/${order.id}`)));
  for (const status of ['confirmed', 'processing', 'shipped', 'delivered']) {
    if (status === 'shipped') {
      await ok(admin.post(`/admin/orders/${order.id}/dispatch-details`, { carrierName: 'No carrier', trackingNumber: 'TEST', version: (await read()).version }));
    }
    const { version } = await read();
    assert.equal((await admin.post(`/admin/orders/${order.id}/status`, { status, version, paymentStatus: 'paid' })).status, 400, 'nobody can mark it as paid');
    await ok(admin.post(`/admin/orders/${order.id}/status`, { status, version }));
    const now = await read();
    assert.deepEqual([now.status, now.paymentStatus, now.isTestOrder], [status, 'unpaid', true]);
  }
  assert.ok(!(await read()).history.some((e) => e.kind === 'payment'), 'no payment was invented');
  const list = adminOrderPage.parse(await ok(admin.get('/admin/orders')));
  assert.equal(list.items.find((o) => o.id === order.id)?.isTestOrder, true);
  const own = await ok<any>(guest.get(`/orders/${order.id}`));
  assert.deepEqual([own.status, own.paymentStatus, own.isTestOrder], ['delivered', 'unpaid', true]);

  await h.background.idle();
  const mails = h.outbox.filter((m) => m.to === order.customerEmail);
  assert.equal(mails.length, 2);
  for (const m of mails) assert.ok(m.subject.startsWith('[TEST ORDER] ') && m.text.startsWith('THIS IS A TEST ORDER.'));
  assert.match(mails[0]?.text ?? '', /No payment was taken, and none is due/);
  assert.ok(!mails.some((m) => /You pay/.test(m.text)));
});

test('a delivered test order can never be marked as paid', async () => {
  const { order } = await place();
  const act = async (path: string, body: object) =>
    admin.post(`/admin/orders/${order.id}/${path}`, { version: (await ok<any>(admin.get(`/admin/orders/${order.id}`))).version, ...body });
  for (const status of ['confirmed', 'processing', 'shipped', 'delivered']) {
    if (status === 'shipped') await ok(act('dispatch-details', { carrierName: 'Test Courier', trackingNumber: 'T-1' }));
    await ok(act('status', { status }));
  }
  const res = await act('payment', { amountKobo: order.totalKobo, note: 'Pretending', confirm: true });
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /test order/);
  const now = await ok<any>(admin.get(`/admin/orders/${order.id}`));
  assert.deepEqual([now.status, now.paymentStatus, now.canRecordPayment], ['delivered', 'unpaid', false]);
});

test('cancelling a test order returns its stock and still involves no payment', async () => {
  const stock = async () => (await h.db.selectFrom('product_variants').select(['on_hand_qty', 'reserved_qty']).where('id', '=', item).executeTakeFirstOrThrow());
  const earlier = await stock();
  const { order } = await place();
  assert.equal((await stock()).reserved_qty, earlier.reserved_qty + 2);
  const { version } = await ok<any>(admin.get(`/admin/orders/${order.id}`));
  await ok(admin.post(`/admin/orders/${order.id}/status`, { status: 'cancelled', reason: 'Only a test', version, confirm: true }));
  assert.deepEqual(await stock(), earlier);
  assert.equal((await ok<any>(admin.get(`/admin/orders/${order.id}`))).paymentStatus, 'unpaid');
});

test('production refuses the method when a client sends it by hand', async (t) => {
  const start = async (paymentMethods?: PaymentMethod[]) => {
    const server = createApp({
      env: { ...testEnv, NODE_ENV: 'production' }, logger: silentLogger, db: h.db, mailer: { send: async () => {} }, background: h.background, images: testImages,
      ...(paymentMethods ? { paymentMethods } : {}),
    }).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    t.after(() => { server.closeAllConnections(); server.close(); });
    return new Client(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  };
  const orders = await count();
  const none = await start([]);
  const quote = await quoteFor(none);
  assert.deepEqual(quote.paymentMethods, []);
  const refused = await send(none, quote.quoteId);
  assert.deepEqual([refused.status, refused.body.error.code], [503, 'SERVICE_UNAVAILABLE']);
  // As the real shop is, with its own methods.
  const real = await start();
  const res = await send(real, (await quoteFor(real)).quoteId);
  assert.equal(res.status, 400);
  assert.deepEqual(Object.keys(res.body.error.fieldErrors), ['paymentMethodId']);
  assert.equal(await count(), orders, 'nothing was saved');
});

/** Runs a real server until it exits, or until it listens. */
function run(file: string, changes: Record<string, string>): Promise<{ started: boolean; output: string }> {
  const child = spawn(process.execPath, [fileURLToPath(new URL(`../../src/${file}`, import.meta.url))], {
    env: {
      PATH: process.env.PATH, HOST: '127.0.0.1', PORT: '0', DATABASE_URL: h.databaseUrl, PUBLIC_ORIGIN: 'http://localhost:4000',
      SMTP_URL: 'smtp://127.0.0.1:1026', MAIL_FROM: 'shop@veyora.example', UPLOAD_DIR: testEnv.UPLOAD_DIR, ...changes,
    },
  });
  let output = '';
  return new Promise((resolve) => {
    let started = false;
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk) => {
        output += chunk;
        if (!started && output.includes('Veyora API listening')) {
          started = true;
          child.kill('SIGTERM');
        }
      });
    }
    child.once('close', (code) => {
      if (!started) assert.notEqual(code, 0, 'a refusal is a failure');
      resolve({ started, output });
    });
  });
}

test('real servers: only the development server, fully configured, runs with demonstration data', async () => {
  // Their waiting emails must not go anywhere during this test.
  await sql`UPDATE order_emails SET status = 'skipped', finished_at = now() WHERE status = 'due'`.execute(h.db);
  const production = { NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://shop.example', AUTH_SECRET: 'x'.repeat(44), PROXY_SECRET: 'y'.repeat(44), SHOP_ENVIRONMENT: 'production', REVIEW_MODE: 'false' };
  const development = { NODE_ENV: 'development', ALLOW_TEST_ORDERS: 'true' };
  const cases: [string, string, Record<string, string>, RegExp | null][] = [
    ['development', 'dev/server.ts', development, null],
    ['development without the setting', 'dev/server.ts', { NODE_ENV: 'development' }, /holds test orders or demonstration/],
    ['development with a remote mail server', 'dev/server.ts', { ...development, SMTP_URL: 'smtp://mail.example:587' }, /mail catcher/],
    ['development server in production', 'dev/server.ts', production, /This is the development server/],
    ['production', 'server.ts', production, /holds test orders or demonstration/],
    ['production without its secrets', 'server.ts', { NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://shop.example', SHOP_ENVIRONMENT: 'production', REVIEW_MODE: 'false' }, /AUTH_SECRET is required/],
    ['production that anyone could call directly', 'server.ts', { ...production, PROXY_SECRET: '' }, /PROXY_SECRET is required/],
    ['production that was not told which shop it is', 'server.ts', { NODE_ENV: 'production', PUBLIC_ORIGIN: production.PUBLIC_ORIGIN, AUTH_SECRET: production.AUTH_SECRET, PROXY_SECRET: production.PROXY_SECRET }, /SHOP_ENVIRONMENT is required/],
    ['production in review mode', 'server.ts', { ...production, REVIEW_MODE: 'true' }, /REVIEW_MODE must be .{0,2}false/],
    ['staging in review mode, because of the test orders', 'server.ts', { ...production, SHOP_ENVIRONMENT: 'staging', REVIEW_MODE: 'true' }, /holds test orders or demonstration/],
    ['staging without review mode', 'server.ts', { ...production, SHOP_ENVIRONMENT: 'staging' }, /REVIEW_MODE must be .{0,2}true/],
    ['production with the setting', 'server.ts', { ...production, ALLOW_TEST_ORDERS: 'true' }, /is for development only/],
    ['real server, NODE_ENV forgotten', 'server.ts', {}, /holds test orders or demonstration/],
    ['real server with development settings', 'server.ts', development, /only with the development server/],
  ];
  const results = await Promise.all(cases.map(([, file, env]) => run(file, env)));
  for (const [i, [name, , , refusal]] of cases.entries()) {
    const { started, output } = results[i] ?? { started: false, output: '' };
    assert.equal(started, refusal === null, `${name}\n${output}`);
    if (refusal) assert.match(output, refusal, name);
  }
});

test('demonstration fees are recognised after renaming, and are never added to a real configuration', async () => {
  await assert.rejects(loadDemoDelivery(h.db), /already configured/);
  await sql`SET session_replication_role = replica; DELETE FROM order_emails; DELETE FROM order_access; DELETE FROM stock_reservations; DELETE FROM order_events; DELETE FROM order_items; DELETE FROM orders; SET session_replication_role = DEFAULT`.execute(h.db).catch(() => assert.fail('could not clear the orders'));
  assert.equal(await count(), 0, 'only the fees are left to recognise');
  const { methods, areas } = await ok<any>(admin.get('/admin/delivery'));
  for (const m of methods) await ok(admin.patch(`/admin/delivery/methods/${m.id}`, { name: `Real ${m.sortOrder}`, changesTerms: true, version: m.version }));
  for (const a of areas) await ok(admin.patch(`/admin/delivery/areas/${a.id}`, { name: 'Real area', changesTerms: true, version: a.version }));
  await assert.rejects(assertNoTestData(h.db), /demonstration delivery fees/);
});

test('with demonstration fees but no test order, only the staging shop under review starts', async () => {
  // As on Render: NODE_ENV=production and the restricted role.
  const hosted = { NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://shop.example', AUTH_SECRET: 'x'.repeat(44), PROXY_SECRET: 'y'.repeat(44), DATABASE_URL: asApiRole(h.databaseUrl) };
  const refused = /holds test orders or demonstration/;
  const cases: [string, Record<string, string>, RegExp | null][] = [
    ['staging in review mode', { ...hosted, SHOP_ENVIRONMENT: 'staging', REVIEW_MODE: 'true' }, null],
    ['production', { ...hosted, SHOP_ENVIRONMENT: 'production', REVIEW_MODE: 'false' }, refused],
    ['production in review mode', { ...hosted, SHOP_ENVIRONMENT: 'production', REVIEW_MODE: 'true' }, /REVIEW_MODE must be .{0,2}false/],
    ['staging without review mode', { ...hosted, SHOP_ENVIRONMENT: 'staging', REVIEW_MODE: 'false' }, /REVIEW_MODE must be .{0,2}true/],
    ['review mode without a shop', { ...hosted, REVIEW_MODE: 'true' }, /SHOP_ENVIRONMENT is required/],
    ['no shop on this computer', {}, refused],
    ['review mode alone on this computer', { REVIEW_MODE: 'true' }, refused],
  ];
  const results = await Promise.all(cases.map(([, env]) => run('server.ts', env)));
  for (const [i, [name, , refusal]] of cases.entries()) {
    const { started, output } = results[i] ?? { started: false, output: '' };
    assert.equal(started, refusal === null, `${name}\n${output}`);
    if (refusal) assert.match(output, refusal, name);
  }
});
