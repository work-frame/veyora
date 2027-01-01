import assert from 'node:assert/strict';
import test from 'node:test';
import { assertServerSecrets, parseEnv } from '../../src/config/env.ts';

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

test('production encrypts the database connection and checks who answers', () => {
  const production = { ...valid, NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://shop.example' };
  const remote = 'postgresql://veyora_api:hunter2@db.example.supabase.co:5432/postgres';
  for (const DATABASE_URL of [remote, `${remote}?sslmode=require`, `${remote}?sslmode=disable`]) {
    assert.throws(() => parseEnv({ ...production, DATABASE_URL }), (err: Error) => /DATABASE_URL: .*verify-full/.test(err.message) && !err.message.includes('hunter2'));
  }
  parseEnv({ ...production, DATABASE_URL: `${remote}?sslmode=verify-full&sslrootcert=/etc/ca.crt` });
});

test('Supabase Storage needs an https address and the secret key, both or neither', () => {
  const SUPABASE_URL = 'https://abc.supabase.co';
  const SUPABASE_SECRET_KEY = 'sb_secret_0123456789abcdef';
  assert.equal(parseEnv({ ...valid, SUPABASE_URL, SUPABASE_SECRET_KEY }).SUPABASE_IMAGE_BUCKET, 'product-images');
  for (const wrong of [
    { SUPABASE_URL }, { SUPABASE_SECRET_KEY }, { SUPABASE_URL: `${SUPABASE_URL}/`, SUPABASE_SECRET_KEY }, { SUPABASE_URL: 'http://abc.supabase.co', SUPABASE_SECRET_KEY },
    { SUPABASE_URL, SUPABASE_SECRET_KEY: 'sb_publishable_0123456789' }, { SUPABASE_URL, SUPABASE_SECRET_KEY, SUPABASE_IMAGE_BUCKET: '../other' },
  ]) {
    assert.throws(() => parseEnv({ ...valid, ...wrong }), (err: Error) => /SUPABASE_/.test(err.message) && !err.message.includes('0123456789'));
  }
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

test('a database on another computer needs verify-full in every mode', () => {
  const remote = 'postgresql://veyora_api:hunter2@db.example.supabase.co:5432/postgres';
  assert.throws(() => parseEnv({ ...valid, DATABASE_URL: remote }), (err: Error) => /verify-full/.test(err.message) && !err.message.includes('hunter2'));
  parseEnv({ ...valid, DATABASE_URL: `${remote}?sslmode=verify-full` });
});

test('addresses of the shop are optional, and never half accepted', () => {
  assert.deepEqual([parseEnv(valid).ORDER_ALERT_EMAILS, parseEnv(valid).CONTACT_EMAIL], [undefined, undefined]);
  const env = parseEnv({ ...valid, ORDER_ALERT_EMAILS: 'a@shop.example, b@shop.example,', CONTACT_EMAIL: ' hello@shop.example ' });
  assert.deepEqual([env.ORDER_ALERT_EMAILS, env.CONTACT_EMAIL], [['a@shop.example', 'b@shop.example'], 'hello@shop.example']);
  const empty = parseEnv({ ...valid, ORDER_ALERT_EMAILS: '', CONTACT_EMAIL: '' });
  assert.deepEqual([empty.ORDER_ALERT_EMAILS, empty.CONTACT_EMAIL], [[], undefined]);
  for (const ORDER_ALERT_EMAILS of ['nobody', 'a@shop.example;b@shop.example', 'Ada <a@shop.example>', Array(6).fill('a@shop.example').join(',')]) assert.throws(() => parseEnv({ ...valid, ORDER_ALERT_EMAILS }), /ORDER_ALERT_EMAILS/);
  for (const CONTACT_EMAIL of ['nobody', 'a@shop.example,b@shop.example']) assert.throws(() => parseEnv({ ...valid, CONTACT_EMAIL }), /CONTACT_EMAIL/);
});

test('a real server needs its own secrets, and a way to know its visitors', () => {
  const secret = 'a'.repeat(44);
  const production = { ...valid, NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://shop.example' };
  const refused = (source: Record<string, string>, message: RegExp) => assert.throws(() => assertServerSecrets(parseEnv(source)), (err: Error) => message.test(err.message) && !err.message.includes(secret));
  assertServerSecrets(parseEnv(valid));
  refused(production, /AUTH_SECRET/);
  refused({ ...valid, DATABASE_URL: 'postgresql://veyora_api:hunter2@db.example.supabase.co:5432/postgres?sslmode=verify-full' }, /AUTH_SECRET/);
  refused({ ...production, AUTH_SECRET: secret }, /PROXY_SECRET/);
  assertServerSecrets(parseEnv({ ...production, AUTH_SECRET: secret, PROXY_SECRET: secret }));
  assertServerSecrets(parseEnv({ ...production, AUTH_SECRET: secret, TRUST_PROXY_HOPS: '1' }));
  assert.equal(parseEnv({ ...valid, PROXY_SECRET: '' }).PROXY_SECRET, undefined);
  assert.equal(parseEnv({ ...valid, PROXY_SECRET: `${secret}, ${'b'.repeat(44)}` }).PROXY_SECRET?.length, 2);
  for (const wrong of [{ AUTH_SECRET: 'short' }, { PROXY_SECRET: 'short' }, { PROXY_SECRET: `${secret},short` }, { PROXY_SECRET: secret, TRUST_PROXY_HOPS: '1' }]) {
    assert.throws(() => parseEnv({ ...valid, ...wrong } as Record<string, string>), /AUTH_SECRET|PROXY_SECRET|TRUST_PROXY_HOPS/);
  }
});
