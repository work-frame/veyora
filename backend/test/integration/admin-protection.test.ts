import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, beforeEach, test } from 'node:test';
import { createApp } from '../../src/app.ts';
import { createDatabase } from '../../src/db/pool.ts';
import { hashToken } from '../../src/modules/auth/tokens.ts';
import { codeFor, createCodeKey, findStep, saveCodeKey, stepAt } from '../../src/modules/auth/sign-in-codes.ts';
import { silentLogger, testEnv, testImages, withServer } from '../helpers.ts';
import { asApiRole, createHarness, PASSWORD, testKeys } from './harness.ts';

/** What someone can do who has stolen the server's database password, but not its AUTH_SECRET. */
const h = await createHarness('admin_protection');
const thief = createDatabase({ DATABASE_URL: asApiRole(h.databaseUrl), DATABASE_POOL_MAX: 2 }, silentLogger);
after(async () => { await thief.destroy(); await h.close(); });
beforeEach(() => h.resetLimits());

const LONG = 'a long admin password';
const sessionToken = (cookie = '') => /veyora_session=([\w-]{43})/.exec(cookie)?.[1] ?? '';
const signInStatus = async (email: string, password: string, code?: string) => (await h.client().post('/auth/login', { email, password, ...(code ? { code } : {}) })).status;

test('the database password is not enough to become an administrator', async () => {
  const admin = await h.createUser('owner@example.test', 'admin');
  const own = await h.createUser('thief@example.test');

  // Their own valid password hash, on the administrator's account.
  const original = await thief.selectFrom('users').select('password_hash').where('id', '=', admin).executeTakeFirstOrThrow();
  const mine = await thief.selectFrom('users').select('password_hash').where('id', '=', own).executeTakeFirstOrThrow();
  await thief.updateTable('users').set(mine).where('id', '=', admin).execute();
  assert.equal(await signInStatus('thief@example.test', PASSWORD), 200);
  assert.equal(await signInStatus('owner@example.test', PASSWORD), 401);

  // The hash of a registration with the administrator's address, which anybody can start.
  await h.client().post('/auth/register', { fullName: 'Thief', email: 'owner@example.test', password: 'thief password', acceptTerms: true });
  const pending = await thief.selectFrom('pending_registrations').select('password_hash').executeTakeFirstOrThrow();
  await thief.updateTable('users').set(pending).where('id', '=', admin).execute();
  assert.equal(await signInStatus('owner@example.test', 'thief password'), 401);
  await h.background.idle();

  // A session and a reset link that they made, and their own ones with another name on them.
  const invented = Buffer.alloc(32, 1).toString('base64url');
  const later = new Date(Date.now() + 3_600_000);
  await thief.insertInto('sessions').values({ user_id: admin, token_hash: hashToken(invented), expires_at: later }).execute();
  await thief.insertInto('password_reset_tokens').values({ user_id: admin, token_hash: hashToken(invented), expires_at: later }).execute();
  const browser = await h.signIn('thief@example.test');
  const token = sessionToken(browser.cookie);
  await thief.updateTable('sessions').set({ user_id: admin }).where('token_hash', '=', hashToken(token)).execute();
  for (const session of [invented, token]) {
    const client = h.client();
    client.cookie = `veyora_session=${session}`;
    assert.equal((await client.get('/admin/session')).status, 401);
  }
  await h.client().post('/auth/password-reset', { email: 'thief@example.test' });
  const link = await h.tokenFor('thief@example.test');
  await thief.updateTable('password_reset_tokens').set({ user_id: admin }).where('token_hash', '=', hashToken(link)).execute();
  for (const reset of [invented, link]) assert.equal((await h.client().post('/auth/password-reset/confirm', { token: reset, password: LONG })).status, 400);

  await h.db.updateTable('users').set(original).where('id', '=', admin).execute();
  assert.equal(await signInStatus('owner@example.test', PASSWORD), 200);
});

test('the server can use sign-in codes, but not add, replace or remove them', async () => {
  const id = await h.createUser('codes-rights@example.test', 'admin');
  await saveCodeKey(h.db, testKeys, id, createCodeKey(), 100);
  const denied = (run: Promise<unknown>) => assert.rejects(run, /permission denied/);
  await denied(thief.deleteFrom('admin_sign_in_codes').execute());
  await denied(thief.updateTable('admin_sign_in_codes').set({ encrypted_key: Buffer.alloc(48) }).execute());
  await denied(thief.insertInto('admin_sign_in_codes').values({ user_id: id, encrypted_key: Buffer.alloc(48), last_step: 1 }).execute());
  await assert.rejects(thief.updateTable('admin_sign_in_codes').set({ last_step: 99 }).where('user_id', '=', id).execute(), /cannot be made valid again/);
});

test('an administrator with codes needs one, and each works once', async () => {
  const email = 'codes@example.test';
  const id = await h.createUser(email, 'admin');
  const key = createCodeKey();
  const before = await h.signIn(email);
  await saveCodeKey(h.db, testKeys, id, key, stepAt(Date.now()) - 2);
  assert.equal((await before.get('/admin/session')).status, 401, 'signed out when codes are set up');

  const without = await h.client().post('/auth/login', { email, password: PASSWORD });
  assert.deepEqual([without.status, without.body.error.code, without.headers.get('set-cookie')], [401, 'SIGN_IN_CODE_REQUIRED', null]);
  const wrongPassword = await h.client().post('/auth/login', { email, password: 'wrong', code: '000000' });
  assert.equal(wrongPassword.body.error.code, 'UNAUTHENTICATED', 'says nothing about codes');

  const code = codeFor(key, stepAt(Date.now()));
  const together = await Promise.all(Array.from({ length: 4 }, () => signInStatus(email, PASSWORD, code)));
  assert.deepEqual(together.sort(), [200, 401, 401, 401]);
  assert.equal(await signInStatus(email, PASSWORD, code), 401);
  assert.equal((await h.client().post('/auth/login', { email, password: PASSWORD, code: 'abc' })).status, 400);
  const next = codeFor(key, stepAt(Date.now()) + 1);
  assert.equal(await signInStatus(email, PASSWORD, `${next.slice(0, 3)} ${next.slice(3)}`), 200, 'as the app shows it, with a space');
});

test('codes cannot be guessed', async () => {
  const email = 'guess@example.test';
  const id = await h.createUser(email, 'admin');
  const key = createCodeKey();
  await saveCodeKey(h.db, testKeys, id, key, 0);
  let wrong = 0;
  for (let i = 0; wrong < 10; i += 1) {
    const code = String(i).padStart(6, '0');
    if (findStep(key, code) !== null) continue;
    wrong += 1;
    if (wrong === 9) await h.db.deleteFrom('rate_limits').where('count', '>=', 9).where('expires_at', '<', new Date(Date.now() + 20 * 60_000)).execute(); // The shorter limits for one address.
    assert.equal(await signInStatus(email, PASSWORD, code), 401);
  }
  await h.db.deleteFrom('rate_limits').where('expires_at', '<', new Date(Date.now() + 20 * 60_000)).execute();
  assert.equal(await signInStatus(email, PASSWORD, codeFor(key, stepAt(Date.now()))), 429, 'even the right one has to wait');
});

test('a production server lets no administrator in without codes', async () => {
  await h.createUser('no-codes@example.test', 'admin');
  await h.createUser('shopper@example.test');
  const env = { ...testEnv, NODE_ENV: 'production' as const, PUBLIC_ORIGIN: 'https://shop.example' };
  const app = createApp({ env, logger: silentLogger, db: thief, mailer: { send: async () => {} }, background: h.background, images: testImages });
  await withServer(app, async (url) => {
    const signIn = async (email: string, password: string) => (await fetch(`${url}/api/v1/auth/login`, { method: 'POST', headers: { origin: env.PUBLIC_ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })).status;
    assert.deepEqual([await signIn('no-codes@example.test', PASSWORD), await signIn('no-codes@example.test', 'wrong'), await signIn('shopper@example.test', PASSWORD)], [403, 401, 200]);
  });
});

test('an administrator cannot choose a short password by email', async () => {
  const email = 'reset-admin@example.test';
  await h.createUser(email, 'admin');
  await h.client().post('/auth/password-reset', { email });
  const token = await h.tokenFor(email);
  const short = await h.client().post('/auth/password-reset/confirm', { token, password: 'fourteen chars' });
  assert.deepEqual([short.status, short.body.error.fieldErrors], [400, { password: 'Use at least 15 characters.' }]);
  assert.equal((await h.client().post('/auth/password-reset/confirm', { token, password: LONG })).status, 200);
  assert.equal(await signInStatus(email, LONG), 200);
});

test('the command sets up codes only after a right one', async () => {
  const email = 'command@example.test';
  await h.createUser(email, 'admin');
  const run = (answer: (key: Buffer) => string) => new Promise<number | null>((resolve) => {
    const child = spawn(process.execPath, ['src/cli/admin-codes.ts', '--email', email], { env: { ...process.env, NODE_ENV: 'test', DATABASE_URL: h.databaseUrl, AUTH_SECRET: testEnv.AUTH_SECRET, PUBLIC_ORIGIN: 'http://localhost:4000', SMTP_URL: 'smtp://127.0.0.1:1', MAIL_FROM: 'x@y.example' } });
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
      const shown = /secret=([A-Z2-7]{32})/.exec(out)?.[1];
      if (!shown || !out.includes('shows now')) return;
      const bits = [...shown].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
      child.stdin.end(`${answer(Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2))))}\n`);
      out = '';
    });
    child.on('exit', resolve);
  });
  assert.equal(await run(() => 'nonsense'), 1);
  assert.equal(await signInStatus(email, PASSWORD), 200);
  let key = Buffer.alloc(0);
  assert.equal(await run((shown) => { key = Buffer.from(shown); return codeFor(key, stepAt(Date.now())); }), 0);
  assert.equal(await signInStatus(email, PASSWORD), 401);
  assert.equal(await signInStatus(email, PASSWORD, codeFor(key, stepAt(Date.now()) + 1)), 200);
});
