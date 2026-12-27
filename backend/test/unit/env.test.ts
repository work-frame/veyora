import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEnv } from '../../src/config/env.ts';

const valid = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
  PUBLIC_ORIGIN: 'http://localhost:4000',
  SMTP_URL: 'smtp://localhost:1025',
  MAIL_FROM: 'shop@veyora.example',
};

test('applies defaults and coerces numbers', () => {
  const env = parseEnv({ ...valid, PORT: '8080' });
  assert.equal(env.PORT, 8080);
  assert.equal(env.NODE_ENV, 'development');
  assert.equal(env.TRUST_PROXY_HOPS, 0);
});

test('reports every problem at once', () => {
  assert.throws(
    () => parseEnv({ PORT: 'abc' }),
    (err: Error) => /PORT/.test(err.message) && /DATABASE_URL: is required/.test(err.message),
  );
});

test('never includes a rejected value in the error', () => {
  assert.throws(
    () => parseEnv({ ...valid, DATABASE_URL: 'mysql://user:hunter2@localhost/db' }),
    (err: Error) => /DATABASE_URL/.test(err.message) && !err.message.includes('hunter2'),
  );
});

test('production requires https and refuses to serve the storefront', () => {
  assert.throws(
    () => parseEnv({ ...valid, NODE_ENV: 'production', SERVE_FRONTEND: 'true' }),
    (err: Error) => /PUBLIC_ORIGIN: must use https/.test(err.message) && /SERVE_FRONTEND/.test(err.message),
  );
  assert.equal(parseEnv({ ...valid, NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://shop.example' }).SERVE_FRONTEND, false);
});

test('the public origin must be a bare origin', () => {
  for (const PUBLIC_ORIGIN of ['http://localhost:4000/', 'https://shop.example/path', 'shop.example', 'javascript:alert(1)']) {
    assert.throws(() => parseEnv({ ...valid, PUBLIC_ORIGIN }), /PUBLIC_ORIGIN/, PUBLIC_ORIGIN);
  }
});

test('the delivery fee limit is optional, and never read as zero', () => {
  assert.equal(parseEnv(valid).DELIVERY_MAX_FEE_KOBO, undefined);
  assert.equal(parseEnv({ ...valid, DELIVERY_MAX_FEE_KOBO: '' }).DELIVERY_MAX_FEE_KOBO, undefined);
  assert.equal(parseEnv({ ...valid, DELIVERY_MAX_FEE_KOBO: '5000000' }).DELIVERY_MAX_FEE_KOBO, 5_000_000);
  for (const DELIVERY_MAX_FEE_KOBO of ['0', '-1', '1.5', '5e6', 'none', '100000000001']) {
    assert.throws(() => parseEnv({ ...valid, DELIVERY_MAX_FEE_KOBO }), /DELIVERY_MAX_FEE_KOBO/, DELIVERY_MAX_FEE_KOBO);
  }
});
