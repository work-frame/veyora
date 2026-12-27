import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { createHarness, PASSWORD } from './harness.ts';

const h = await createHarness('registration');
after(() => h.close());
beforeEach(() => h.resetLimits());

const form = (email: string, extra: object = {}) => ({
  fullName: 'Amina Okonkwo',
  email,
  phone: '0803 123 4567',
  password: PASSWORD,
  acceptTerms: true,
  ...extra,
});
const findUser = (email: string) => h.db.selectFrom('users').selectAll().where('email', '=', email).executeTakeFirst();

test('registering then confirming creates a signed-in customer', async () => {
  const client = h.client();
  const res = await client.post('/auth/register', form('Amina@Example.test'));
  assert.equal(res.status, 202);
  assert.equal(client.cookie, undefined, 'not signed in before confirming');
  assert.equal(await findUser('amina@example.test'), undefined, 'no account before confirming');

  const token = await h.tokenFor('amina@example.test');
  const confirmed = await client.post('/auth/register/confirm', { token, password: PASSWORD });
  assert.equal(confirmed.status, 201);
  assert.equal(confirmed.body.data.role, 'customer');
  assert.equal(confirmed.body.data.email, 'amina@example.test');
  assert.ok(!JSON.stringify(confirmed.body).includes('argon2'));
  assert.equal((await client.get('/me')).status, 200);

  const user = await findUser('amina@example.test');
  assert.match(user?.password_hash ?? '', /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);

  const reused = await h.client().post('/auth/register/confirm', { token, password: PASSWORD });
  assert.equal(reused.status, 400);
});

test('a duplicate email gets an identical response, and only its owner is told', async () => {
  await h.createUser('owner@example.test');
  const fresh = await h.client().post('/auth/register', form('fresh@example.test'));
  const duplicate = await h.client().post('/auth/register', form('owner@example.test'));
  assert.equal(duplicate.status, fresh.status);
  assert.deepEqual(duplicate.body, fresh.body);
  assert.equal(duplicate.headers.get('set-cookie'), null);

  await h.background.idle();
  const mail = h.outbox.findLast((m) => m.to === 'owner@example.test');
  assert.match(mail?.subject ?? '', /already have/);
  assert.doesNotMatch(mail?.text ?? '', /token=/);
  const pending = await h.db.selectFrom('pending_registrations').selectAll().where('email', '=', 'owner@example.test').execute();
  assert.equal(pending.length, 0);
});

test("an attacker's earlier registration cannot hijack the real owner's", async () => {
  const email = 'victim@example.test';
  await h.client().post('/auth/register', form(email, { password: 'attacker-knows-this' }));
  const attackerToken = await h.tokenFor(email);
  await h.client().post('/auth/register', form(email));
  const ownToken = await h.tokenFor(email);

  // The victim opens the attacker's link but enters their own password.
  const wrongLink = await h.client().post('/auth/register/confirm', { token: attackerToken, password: PASSWORD });
  assert.equal(wrongLink.status, 400);
  assert.ok(wrongLink.body.error.fieldErrors.password);
  assert.equal(await findUser(email), undefined);

  assert.equal((await h.client().post('/auth/register/confirm', { token: ownToken, password: PASSWORD })).status, 201);
  const late = await h.client().post('/auth/register/confirm', { token: attackerToken, password: 'attacker-knows-this' });
  assert.equal(late.status, 400);
  assert.equal((await h.client().post('/auth/login', { email, password: 'attacker-knows-this' })).status, 401);
});

test('confirmation links expire', async () => {
  await h.client().post('/auth/register', form('late@example.test'));
  const token = await h.tokenFor('late@example.test');
  await h.db.updateTable('pending_registrations').set({ expires_at: new Date(Date.now() - 1000) }).where('email', '=', 'late@example.test').execute();
  assert.equal((await h.client().post('/auth/register/confirm', { token, password: PASSWORD })).status, 400);
  assert.equal(await findUser('late@example.test'), undefined);
});

test('simultaneous confirmations create one account', async () => {
  await h.client().post('/auth/register', form('twice@example.test'));
  const token = await h.tokenFor('twice@example.test');
  const results = await Promise.all(
    Array.from({ length: 4 }, () => h.client().post('/auth/register/confirm', { token, password: PASSWORD })),
  );
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.ok(results.every((r) => [201, 400, 409].includes(r.status)));
});

test('invalid registrations report each field', async () => {
  const res = await h.client().post('/auth/register', { fullName: 'A', email: 'nope', phone: '123', password: 'short', acceptTerms: false });
  assert.equal(res.status, 400);
  assert.deepEqual(Object.keys(res.body.error.fieldErrors).sort(), ['acceptTerms', 'email', 'fullName', 'password', 'phone']);
});

test('a role cannot be supplied when registering', async () => {
  for (const extra of [{ role: 'admin' }, { isAdmin: true }]) {
    const res = await h.client().post('/auth/register', form('sneaky@example.test', extra));
    assert.equal(res.status, 400);
  }
  const pending = await h.db.selectFrom('pending_registrations').selectAll().where('email', '=', 'sneaky@example.test').execute();
  assert.equal(pending.length, 0);
});
