import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createApp } from '../../src/app.ts';
import { parseEnv } from '../../src/config/env.ts';
import { createDatabase } from '../../src/db/pool.ts';
import { testOrderMethods } from '../../src/dev/test-order-method.ts';
import { Background } from '../../src/lib/background.ts';
import { PAYMENT_METHODS } from '../../src/modules/orders/payment-methods.ts';
import { TEST_ORDER_METHOD_ID } from '../../src/modules/orders/test-orders.ts';
import { silentLogger, testEnv, testImages } from '../helpers.ts';

const local = {
  NODE_ENV: 'development', ALLOW_TEST_ORDERS: 'true', DATABASE_URL: 'postgresql://user:hunter2@127.0.0.1:5433/db',
  PUBLIC_ORIGIN: 'http://localhost:4000', SMTP_URL: 'smtp://127.0.0.1:1026', MAIL_FROM: 'shop@veyora.example',
};
const methods = (changes: Record<string, string | undefined> = {}) => {
  const source: Record<string, string | undefined> = { ...local, ...changes };
  return testOrderMethods(parseEnv(source), source.NODE_ENV);
};

test('test orders are offered only when asked for, on a development computer', () => {
  assert.deepEqual(methods(), [{ id: 'test_order', name: 'Test order – no payment taken', payOnDelivery: true, expiresAfterMinutes: null }]);
  assert.deepEqual(methods({ ALLOW_TEST_ORDERS: undefined }), []);
  assert.deepEqual(methods({ ALLOW_TEST_ORDERS: 'false' }), []);
});

test('any doubt about the environment stops the server instead of offering test orders', () => {
  const cases: [string, Record<string, string | undefined>, RegExp][] = [
    ['NODE_ENV missing', { NODE_ENV: undefined }, /NODE_ENV must be set/],
    ['NODE_ENV test', { NODE_ENV: 'test' }, /NODE_ENV must be set/],
    ['production', { NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://shop.example' }, /ALLOW_TEST_ORDERS: is for development only/],
    ['misspelled', { ALLOW_TEST_ORDERS: 'yes' }, /ALLOW_TEST_ORDERS/],
    ['public site', { PUBLIC_ORIGIN: 'https://shop.example' }, /PUBLIC_ORIGIN must be on this computer/],
    ['lookalike site', { PUBLIC_ORIGIN: 'http://localhost.shop.example' }, /PUBLIC_ORIGIN must be on this computer/],
    ['remote database', { DATABASE_URL: 'postgresql://user:hunter2@db.example:5432/db' }, /DATABASE_URL must be on this computer/],
    ['database redirected by a parameter', { DATABASE_URL: `${local.DATABASE_URL}?host=db.example` }, /DATABASE_URL must be on this computer/],
    ['remote mail server', { SMTP_URL: 'smtp://mail.example:1026' }, /SMTP_URL must be a mail catcher/],
    ['real mail server on this computer', { SMTP_URL: 'smtp://localhost:25' }, /SMTP_URL must be a mail catcher/],
    ['mail server without a port', { SMTP_URL: 'smtp://localhost' }, /SMTP_URL must be a mail catcher/],
    ['mail server redirected by a parameter', { SMTP_URL: `${local.SMTP_URL}?host=mail.example` }, /SMTP_URL must be a mail catcher/],
  ];
  for (const [name, changes, expected] of cases) {
    assert.throws(() => methods(changes), (err: Error) => expected.test(err.message) && !err.message.includes('hunter2'), name);
  }
});

test('the production application refuses to be built with test orders', async () => {
  assert.ok(!PAYMENT_METHODS.some((m) => m.id === TEST_ORDER_METHOD_ID));
  const db = createDatabase({ DATABASE_URL: 'postgresql://x:x@127.0.0.1:1/x', DATABASE_POOL_MAX: 1 }, silentLogger);
  const build = (NODE_ENV: 'development' | 'production') => createApp({
    env: { ...testEnv, NODE_ENV }, logger: silentLogger, db, mailer: { send: async () => {} }, background: new Background(silentLogger), images: testImages, paymentMethods: methods(),
  });
  assert.throws(() => build('production'), /not allowed in production/);
  assert.doesNotThrow(() => build('development'));
  await db.destroy();
});

test('the build leaves out the development code, and nothing in it depends on that code', async () => {
  const config = JSON.parse(await readFile(new URL('../../tsconfig.build.json', import.meta.url), 'utf8'));
  assert.deepEqual(config.exclude, ['src/dev']);
  const { scripts } = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.equal(scripts.start, 'node dist/server.js');
  for (const file of ['server.ts', 'start.ts', 'app.ts']) {
    const source = await readFile(new URL(`../../src/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /(from|import\() ?'[^']*\/dev\//, file);
  }
});
