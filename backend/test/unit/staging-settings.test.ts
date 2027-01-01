import assert from 'node:assert/strict';
import test from 'node:test';
import { assertShopEnvironment, parseEnv } from '../../src/config/env.ts';
import { stagingSettings } from '../../src/dev/staging-settings.ts';

const CA = '/home/someone/database-ca.crt';
const source = {
  DATABASE_URL: 'postgresql://veyora_api.abcdefghijklmnopqrst:hunter2%40@pooler.example:5432/postgres?sslmode=verify-full&sslrootcert=/etc/veyora/database-ca.crt',
  SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_0123456789abcdef',
  AUTH_SECRET: 'the secret of staging, and of nothing else',
  PUBLIC_ORIGIN: 'https://<domain>',
  SMTP_URL: 'smtps://real:secret@mail.example:465',
  ALLOW_TEST_ORDERS: 'true',
  NODE_ENV: 'production',
  SHOP_ENVIRONMENT: 'staging',
  REVIEW_MODE: 'true',
};

test('staging on this computer keeps the database and its protection, and changes the rest', () => {
  const env = parseEnv(stagingSettings(source, CA));
  const url = new URL(env.DATABASE_URL);
  assert.equal(url.username, 'veyora_api.abcdefghijklmnopqrst');
  assert.equal(decodeURIComponent(url.password), 'hunter2@');
  assert.equal(url.searchParams.get('sslmode'), 'verify-full');
  assert.equal(url.searchParams.get('sslrootcert'), CA);
  assert.equal(env.PUBLIC_ORIGIN, 'http://localhost:4000');
  assert.equal(env.HOST, '127.0.0.1');
  assert.equal(env.AUTH_SECRET, source.AUTH_SECRET);
});

test('staging never sends to a real mail server, nor offers test orders', () => {
  const env = parseEnv(stagingSettings(source, CA));
  assert.equal(env.SMTP_URL, 'smtp://127.0.0.1:1026');
  assert.equal(env.ALLOW_TEST_ORDERS, false);
});

test('staging on this computer is staging, in review mode, and nothing else', () => {
  const env = parseEnv(stagingSettings(source, CA));
  assertShopEnvironment(env);
  assert.deepEqual([env.SHOP_ENVIRONMENT, env.REVIEW_MODE], ['staging', true]);
  for (const SHOP_ENVIRONMENT of [undefined, '', 'Staging', 'production']) assert.throws(() => stagingSettings({ ...source, SHOP_ENVIRONMENT }, CA), /SHOP_ENVIRONMENT must be "staging"/);
  for (const REVIEW_MODE of [undefined, '', 'yes', 'TRUE', 'false']) assert.throws(() => stagingSettings({ ...source, REVIEW_MODE }, CA), /REVIEW_MODE must be "true"/);
});

test('staging refuses the owner, weaker encryption, a local database, missing keys and mixed projects', () => {
  const refuse = (change: Record<string, string | undefined>, reason: RegExp) =>
    assert.throws(() => stagingSettings({ ...source, ...change }, CA), (err: Error) => reason.test(err.message) && !/hunter2|0123456789/.test(err.message));
  const address = (from: string, to: string) => ({ DATABASE_URL: source.DATABASE_URL.replace(from, to) });
  refuse(address('veyora_api.', 'postgres.'), /never the owner/);
  refuse(address('veyora_api.', 'veyora_api_x.'), /never the owner/);
  refuse(address('verify-full', 'require'), /verify-full/);
  refuse(address('pooler.example', '127.0.0.1'), /staging database/);
  refuse({ DATABASE_URL: undefined }, /staging database/);
  refuse({ SUPABASE_SECRET_KEY: '' }, /SUPABASE_SECRET_KEY is not filled in/);
  refuse({ SUPABASE_URL: 'https://<project>.supabase.co' }, /SUPABASE_URL is not filled in/);
  refuse({ SUPABASE_URL: 'https://tsrqponmlkjihgfedcba.supabase.co' }, /different projects/);
  refuse({ DATABASE_URL: 'postgresql://veyora_api:hunter2@db.tsrqponmlkjihgfedcba.supabase.co:5432/postgres?sslmode=verify-full' }, /different projects/);
});
