import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { createHarness, PASSWORD, testKeys } from './harness.ts';

const h = await createHarness('password_reset');
after(() => h.close());
beforeEach(() => h.resetLimits());

const NEW_PASSWORD = 'a brand new password';

async function requestToken(email: string): Promise<string> {
  assert.equal((await h.client().post('/auth/password-reset', { email })).status, 202);
  return h.tokenFor(email);
}

test('a reset changes the password and signs out every device', async () => {
  const email = 'reset@example.test';
  await h.createUser(email);
  const phone = await h.signIn(email);
  const laptop = await h.signIn(email);
  const token = await requestToken(email);

  const res = await h.client().post('/auth/password-reset/confirm', { token, password: NEW_PASSWORD });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.message, 'Your password has been changed. Please sign in.');
  assert.equal((await phone.get('/me')).status, 401);
  assert.equal((await laptop.get('/me')).status, 401);
  assert.equal((await h.client().post('/auth/login', { email, password: PASSWORD })).status, 401);
  assert.equal((await h.client().post('/auth/login', { email, password: NEW_PASSWORD })).status, 200);
});

test('a token works once, even when used simultaneously', async () => {
  const email = 'once@example.test';
  await h.createUser(email);
  const token = await requestToken(email);
  const results = await Promise.all(
    Array.from({ length: 4 }, (_, i) =>
      h.client().post('/auth/password-reset/confirm', { token, password: `${NEW_PASSWORD} ${i}` })),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 400, 400, 400]);
  assert.equal((await h.client().post('/auth/password-reset/confirm', { token, password: NEW_PASSWORD })).status, 400);
});

test('expired tokens and other outstanding tokens stop working', async () => {
  const email = 'expired@example.test';
  const id = await h.createUser(email);
  const expired = await requestToken(email);
  await h.db.updateTable('password_reset_tokens').set({ expires_at: new Date(Date.now() - 1000) }).where('user_id', '=', id).execute();
  assert.equal((await h.client().post('/auth/password-reset/confirm', { token: expired, password: NEW_PASSWORD })).status, 400);

  const first = await requestToken(email);
  const second = await requestToken(email);
  assert.notEqual(first, second);
  assert.equal((await h.client().post('/auth/password-reset/confirm', { token: second, password: NEW_PASSWORD })).status, 200);
  assert.equal((await h.client().post('/auth/password-reset/confirm', { token: first, password: PASSWORD })).status, 400);
});

test('a rejected password does not use up the token', async () => {
  const email = 'weak@example.test';
  await h.createUser(email);
  const token = await requestToken(email);
  assert.equal((await h.client().post('/auth/password-reset/confirm', { token, password: 'short' })).status, 400);
  assert.equal((await h.client().post('/auth/password-reset/confirm', { token, password: NEW_PASSWORD })).status, 200);
});

test('requests do not reveal whether an account exists', async () => {
  await h.createUser('exists@example.test');
  const known = await h.client().post('/auth/password-reset', { email: 'exists@example.test' });
  const unknown = await h.client().post('/auth/password-reset', { email: 'missing@example.test' });
  assert.equal(known.status, unknown.status);
  assert.deepEqual(known.body, unknown.body);
  await h.background.idle();
  assert.ok(!h.outbox.some((m) => m.to === 'missing@example.test'));
});

test('a failed transaction leaves the password, token and sessions unchanged', async () => {
  const email = 'atomic@example.test';
  const id = await h.createUser(email);
  const device = await h.signIn(email);
  const token = await requestToken(email);
  const { sql } = await import('kysely');
  await sql`CREATE FUNCTION fail_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated failure'; END $$`.execute(h.db);
  await sql`CREATE TRIGGER fail_delete BEFORE DELETE ON sessions FOR EACH ROW EXECUTE FUNCTION fail_delete()`.execute(h.db);
  const failed = await h.client().post('/auth/password-reset/confirm', { token, password: NEW_PASSWORD });
  await sql`DROP TRIGGER fail_delete ON sessions`.execute(h.db);

  assert.equal(failed.status, 500);
  assert.ok(!JSON.stringify(failed.body).includes('simulated'));
  assert.equal((await device.get('/me')).status, 200);
  const tokenRow = await h.db.selectFrom('password_reset_tokens').select('used_at').where('user_id', '=', id).executeTakeFirstOrThrow();
  assert.equal(tokenRow.used_at, null);
  await h.signIn(email);
});

test('a login that checked the old password cannot outlive a simultaneous reset', async () => {
  const email = 'race@example.test';
  const id = await h.createUser(email);
  const { sql } = await import('kysely');
  const { hashPassword } = await import('../../src/modules/auth/passwords.ts');
  const newHash = await hashPassword(testKeys, { kind: 'user', id }, NEW_PASSWORD);

  let login: Promise<{ status: number }> | undefined;
  await h.db.transaction().execute(async (tx) => {
    await tx.updateTable('users').set({ password_hash: newHash }).where('id', '=', id).execute();
    login = h.client().post('/auth/login', { email, password: PASSWORD });
    // Hold the reset open until the login is waiting for its lock.
    for (let i = 0; ; i += 1) {
      const { rows } = await sql`SELECT 1 FROM pg_locks WHERE NOT granted AND pid <> pg_backend_pid()`.execute(tx);
      if (rows.length > 0) break;
      assert.ok(i < 200, 'login never waited for the reset');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  });
  assert.equal((await login)?.status, 401);
  const sessions = await h.db.selectFrom('sessions').select('id').where('user_id', '=', id).execute();
  assert.equal(sessions.length, 0);
});
