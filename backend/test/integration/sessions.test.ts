import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { sql } from 'kysely';
import { hashToken } from '../../src/modules/auth/tokens.ts';
import { purgeExpiredAuthData } from '../../src/modules/auth/auth.service.ts';
import { createHarness, PASSWORD, type Client } from './harness.ts';

const h = await createHarness('sessions');
after(() => h.close());
beforeEach(() => h.resetLimits());

const tokenOf = (client: Client) => client.cookie?.split('=')[1] ?? '';

test('login sets a protected cookie and stores only its hash', async () => {
  await h.createUser('login@example.test');
  const client = h.client();
  const res = await client.post('/auth/login', { email: ' LOGIN@example.test ', password: PASSWORD });
  assert.equal(res.status, 200);
  const header = res.headers.get('set-cookie') ?? '';
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Lax/);
  assert.match(header, /Path=\//);

  const token = tokenOf(client);
  assert.match(token, /^[\w-]{43}$/);
  assert.ok(!JSON.stringify(res.body).includes(token), 'token is only ever in the cookie');
  const rows = await h.db.selectFrom('sessions').selectAll().where('token_hash', '=', hashToken(token)).execute();
  assert.equal(rows.length, 1);
  const { rows: raw } = await sql`SELECT 1 FROM sessions WHERE token_hash = ${Buffer.from(token)}`.execute(h.db);
  assert.equal(raw.length, 0);
});

test('unknown, wrong-password and disabled accounts look identical', async () => {
  await h.createUser('known@example.test');
  const disabled = await h.createUser('disabled@example.test');
  await h.db.updateTable('users').set({ disabled_at: new Date() }).where('id', '=', disabled).execute();

  const attempts = [
    { email: 'known@example.test', password: 'wrong password' },
    { email: 'unknown@example.test', password: PASSWORD },
    { email: 'disabled@example.test', password: PASSWORD },
  ];
  const results = [];
  for (const attempt of attempts) results.push(await h.client().post('/auth/login', attempt));
  for (const res of results) {
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('set-cookie'), null);
    assert.deepEqual(res.body, results[0]?.body);
  }
});

test('logout ends the session on the server, and repeats harmlessly', async () => {
  await h.createUser('logout@example.test');
  const client = await h.signIn('logout@example.test');
  const stolen = h.client();
  stolen.cookie = client.cookie;
  assert.equal((await client.post('/auth/logout')).status, 200);
  assert.equal(client.cookie, undefined);
  assert.equal((await stolen.get('/me')).status, 401, 'a copied cookie stops working');
  assert.equal((await client.post('/auth/logout')).status, 200);
});

test('sessions are independent, and logging in again replaces the old one', async () => {
  await h.createUser('multi@example.test');
  const phone = await h.signIn('multi@example.test');
  const laptop = await h.signIn('multi@example.test');
  assert.notEqual(phone.cookie, laptop.cookie);
  await phone.post('/auth/logout');
  assert.equal((await phone.get('/me')).status, 401);
  assert.equal((await laptop.get('/me')).status, 200);

  const old = h.client();
  old.cookie = laptop.cookie;
  await laptop.post('/auth/login', { email: 'multi@example.test', password: PASSWORD });
  assert.notEqual(laptop.cookie, old.cookie);
  assert.equal((await old.get('/me')).status, 401);
});

test('sessions end at their expiry, after inactivity, and when the account is disabled', async () => {
  const id = await h.createUser('expiry@example.test');
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000);

  const expired = await h.signIn('expiry@example.test');
  await h.db.updateTable('sessions').set({ expires_at: ago(0.01) }).where('user_id', '=', id).execute();
  const session = await expired.get('/auth/session');
  assert.equal(session.status, 200);
  assert.equal(session.body.data.user, null);
  assert.equal(expired.cookie, undefined, 'the dead cookie is cleared');

  const idle = await h.signIn('expiry@example.test');
  await h.db.updateTable('sessions').set({ last_seen_at: ago(13 * 24) }).where('user_id', '=', id).execute();
  assert.equal((await idle.get('/me')).status, 200, 'within the idle limit; activity is recorded');
  assert.equal((await idle.get('/me')).status, 200);
  await h.db.updateTable('sessions').set({ last_seen_at: ago(15 * 24) }).where('user_id', '=', id).execute();
  assert.equal((await idle.get('/me')).status, 401);

  const disabled = await h.signIn('expiry@example.test');
  await h.db.updateTable('users').set({ disabled_at: new Date() }).where('id', '=', id).execute();
  assert.equal((await disabled.get('/me')).status, 401);
});

test('admin sessions expire sooner than customer sessions', async () => {
  const id = await h.createUser('admin@example.test', 'admin');
  const admin = await h.signIn('admin@example.test');
  const row = await h.db.selectFrom('sessions').selectAll().where('user_id', '=', id).executeTakeFirstOrThrow();
  assert.ok(row.expires_at.getTime() - Date.now() <= 12 * 3_600_000);
  await h.db.updateTable('sessions').set({ last_seen_at: new Date(Date.now() - 3 * 3_600_000) }).where('user_id', '=', id).execute();
  assert.equal((await admin.get('/admin/session')).status, 401);
});

test('malformed and invented cookies are treated as signed out', async () => {
  const client = h.client();
  for (const value of ['x', 'A'.repeat(43), "' OR 1=1 --", '']) {
    client.cookie = `veyora_session=${value}`;
    assert.equal((await client.get('/me')).status, 401);
  }
});

test('purging removes only expired data', async () => {
  const id = await h.createUser('purge@example.test');
  const live = await h.signIn('purge@example.test');
  await h.db.insertInto('sessions').values({ user_id: id, token_hash: hashToken('old'), expires_at: new Date(0) }).execute();
  await purgeExpiredAuthData(h.db);
  const rows = await h.db.selectFrom('sessions').select('id').where('user_id', '=', id).execute();
  assert.equal(rows.length, 1);
  assert.equal((await live.get('/me')).status, 200);
});
