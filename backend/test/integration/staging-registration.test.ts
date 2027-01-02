import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { LIMITS } from '../../src/modules/auth/auth.routes.ts';
import { codeFor, createCodeKey, saveCodeKey, stepAt } from '../../src/modules/auth/sign-in-codes.ts';
import { createHarness, PASSWORD, testKeys, type Harness, type Reply } from './harness.ts';

// As on Render: NODE_ENV is production in both shops.
const staging = await createHarness('registration_staging', { env: { NODE_ENV: 'production', SHOP_ENVIRONMENT: 'staging', REVIEW_MODE: true } });
const production = await createHarness('registration_production', { env: { NODE_ENV: 'production', SHOP_ENVIRONMENT: 'production', REVIEW_MODE: false } });
after(() => Promise.all([staging.close(), production.close()]));
beforeEach(() => Promise.all([staging.resetLimits(), production.resetLimits()]));

const form = (email: string, extra: object = {}) => ({ fullName: 'Amina Okonkwo', email, phone: '0803 123 4567', password: PASSWORD, acceptTerms: true, ...extra });
const findUser = (h: Harness, email: string) => h.db.selectFrom('users').selectAll().where('email', '=', email).executeTakeFirst();
const waiting = (h: Harness, email: string) => h.db.selectFrom('pending_registrations').selectAll().where('email', '=', email).execute();
const addWaiting = (h: Harness, email: string) =>
  h.db.insertInto('pending_registrations').values({ email, password_hash: '$argon2id$not-a-real-hash', full_name: 'Earlier Attempt', phone: null, token_hash: Buffer.alloc(32, email), expires_at: new Date(Date.now() + 3_600_000) }).execute();

test('staging: the account is active at once, without any email, and the customer can sign in', async () => {
  const client = staging.client();
  const res = await client.post('/auth/register', form('Amina@Example.test'));
  assert.equal(res.status, 202);
  assert.equal(res.body.data.accountReady, true);
  assert.match(res.body.data.message, /^Registration is complete\. You can sign in now\./);
  assert.equal(client.cookie, undefined, 'signing in is a step of its own');

  const user = await findUser(staging, 'amina@example.test');
  assert.deepEqual([user?.role, user?.full_name, user?.phone, user?.disabled_at], ['customer', 'Amina Okonkwo', '0803 123 4567', null]);
  assert.match(user?.password_hash ?? '', /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  assert.deepEqual(await waiting(staging, 'amina@example.test'), []);

  assert.equal((await client.post('/auth/login', { email: 'amina@example.test', password: PASSWORD })).status, 200);
  assert.equal((await client.get('/me')).body.data.email, 'amina@example.test');
  assert.equal((await client.get('/admin/session')).status, 403);
  await staging.background.idle();
  assert.deepEqual(staging.outbox, []);
});

/** Everything a stranger can compare, without what differs between any two answers. */
const visible = ({ status, body, headers }: Reply) => ({ status, body, headers: [...headers].filter(([name]) => !['date', 'x-request-id'].includes(name)) });

test('staging: the answer does not say whether an address had an account, and that account stays as it is', async () => {
  await staging.createUser('has-customer@example.test');
  await staging.createUser('has-admin@example.test', 'admin');
  const disabled = await staging.createUser('has-disabled@example.test');
  await staging.db.updateTable('users').set({ disabled_at: new Date() }).where('id', '=', disabled).execute();
  const fresh = visible(await staging.client().post('/auth/register', form('brand-new@example.test')));
  assert.equal(fresh.status, 202);

  for (const email of ['has-customer@example.test', 'has-admin@example.test', 'has-disabled@example.test']) {
    const before = await findUser(staging, email);
    const duplicate = await staging.client().post('/auth/register', form(email.toUpperCase(), { fullName: 'Someone Else', password: 'someone else entirely' }));
    assert.deepEqual(visible(duplicate), fresh, email);
    assert.equal(duplicate.headers.get('set-cookie'), null);
    assert.deepEqual(await findUser(staging, email), before, email);
    const stranger = await staging.client().post('/auth/login', { email, password: 'someone else entirely' });
    const unknown = await staging.client().post('/auth/login', { email: 'nobody@example.test', password: 'someone else entirely' });
    assert.deepEqual([stranger.status, stranger.body], [401, unknown.body]);
  }
  assert.equal((await staging.client().post('/auth/login', { email: 'has-customer@example.test', password: PASSWORD })).status, 200);
  await staging.background.idle();
  assert.deepEqual(staging.outbox, []);
});

test('staging: administrators still need their sign-in codes', async () => {
  const email = 'codes@example.test';
  const id = await staging.createUser(email, 'admin');
  const signIn = (code?: string) => staging.client().post('/auth/login', { email, password: PASSWORD, ...(code ? { code } : {}) });
  assert.equal((await signIn()).status, 403, 'not without having codes');
  const key = createCodeKey();
  await saveCodeKey(staging.db, testKeys, id, key, stepAt(Date.now()) - 2);
  await staging.client().post('/auth/register', form(email));
  assert.equal((await signIn()).body.error.code, 'SIGN_IN_CODE_REQUIRED');
  assert.equal((await signIn(codeFor(key, stepAt(Date.now())))).status, 200);
});

test('staging: a password is still replaced only through the emailed link', async () => {
  const email = 'forgot@example.test';
  await staging.client().post('/auth/register', form(email));
  staging.outbox.length = 0;
  const known = await staging.client().post('/auth/password-reset', { email });
  const unknown = await staging.client().post('/auth/password-reset', { email: 'nobody@example.test' });
  assert.deepEqual([known.status, known.body], [202, unknown.body]);
  assert.doesNotMatch(JSON.stringify(known.body), /token/);
  const token = await staging.tokenFor(email);
  assert.equal(staging.outbox.length, 1);
  assert.equal((await staging.client().post('/auth/password-reset/confirm', { token: 'x'.repeat(43), password: 'another password' })).status, 400);
  assert.equal((await staging.client().post('/auth/password-reset/confirm', { token, password: 'another password' })).status, 200);
  assert.equal((await staging.client().post('/auth/login', { email, password: 'another password' })).status, 200);
  staging.outbox.length = 0;
});

test('staging: registrations that wait for their link are replaced, never activated by themselves', async () => {
  const email = 'stuck@example.test';
  await addWaiting(staging, email);
  await addWaiting(staging, 'untouched@example.test');
  const login = await staging.client().post('/auth/login', { email, password: PASSWORD });
  assert.deepEqual([login.status, login.body.error.message], [401, 'Email or password is incorrect.']);

  assert.equal((await staging.client().post('/auth/register', form(email))).status, 202);
  assert.equal((await findUser(staging, email))?.full_name, 'Amina Okonkwo');
  assert.deepEqual(await waiting(staging, email), [], 'older links have ended');
  assert.equal((await staging.client().post('/auth/login', { email, password: PASSWORD })).status, 200);
  assert.equal((await waiting(staging, 'untouched@example.test')).length, 1);
  assert.equal(await findUser(staging, 'untouched@example.test'), undefined);
});

test('staging: simultaneous registrations create one account', async () => {
  const email = 'twice@example.test';
  const results = await Promise.all(Array.from({ length: 3 }, (_, i) => staging.client().post('/auth/register', form(email, { password: `password number ${i}` }))));
  assert.deepEqual(results.map((r) => r.status), [202, 202, 202]);
  const signIns = [];
  for (const i of results.keys()) signIns.push((await staging.client().post('/auth/login', { email, password: `password number ${i}` })).status);
  assert.deepEqual(signIns.sort(), [200, 401, 401], 'only the first password counts');
});

test('staging: limits, field rules and the fixed role are as strict as before', async () => {
  const invalid = await staging.client().post('/auth/register', { fullName: 'A', email: 'nope', phone: '123', password: '7 chars', acceptTerms: false });
  assert.equal(invalid.status, 400);
  assert.deepEqual(Object.keys(invalid.body.error.fieldErrors).sort(), ['acceptTerms', 'email', 'fullName', 'password', 'phone']);
  for (const extra of [{ role: 'admin' }, { accountReady: true }, { REVIEW_MODE: true }]) assert.equal((await staging.client().post('/auth/register', form('sneaky@example.test', extra))).status, 400);
  assert.equal(await findUser(staging, 'sneaky@example.test'), undefined);

  const statuses = [];
  for (let i = 0; i <= LIMITS.registerEmail.limit; i += 1) statuses.push((await staging.client().post('/auth/register', form('often@example.test'))).status);
  assert.deepEqual(statuses, [202, 202, 202, 429]);
  await staging.resetLimits();
  const many = [];
  for (let i = 0; i <= LIMITS.registerIp.limit; i += 1) many.push((await staging.client().post('/auth/register', form(`many${i}@example.test`))).status);
  assert.deepEqual([many.slice(0, -1).every((s) => s === 202), many.at(-1)], [true, 429]);
});

test('production: nothing exists before the emailed link and the password', async () => {
  const email = 'real@example.test';
  const client = production.client();
  const res = await client.post('/auth/register', form(email));
  assert.equal(res.status, 202);
  assert.deepEqual(res.body.data, { message: 'Check your email for a link to finish creating your account.' });
  assert.equal(await findUser(production, email), undefined);
  const early = await client.post('/auth/login', { email, password: PASSWORD });
  assert.deepEqual([early.status, early.body.error.message], [401, 'Email or password is incorrect. If you just registered, confirm your email first.']);

  const token = await production.tokenFor(email);
  assert.equal(production.outbox.filter((mail) => mail.to === email).length, 1);
  assert.equal((await client.post('/auth/register/confirm', { token, password: 'not the password' })).status, 400);
  assert.equal(await findUser(production, email), undefined);
  assert.equal((await client.post('/auth/register/confirm', { token, password: PASSWORD })).status, 201);
  assert.equal((await production.client().post('/auth/login', { email, password: PASSWORD })).status, 200);
});

test('no other settings switch the confirmation off, even if a server could start with them', async (t) => {
  for (const [i, env] of [{}, { SHOP_ENVIRONMENT: 'staging' }, { REVIEW_MODE: true }, { SHOP_ENVIRONMENT: 'staging', REVIEW_MODE: false }, { SHOP_ENVIRONMENT: 'production', REVIEW_MODE: true }].entries()) {
    const h = await createHarness(`registration_odd_${'abcde'[i]}`, { env: env as object });
    t.after(() => h.close());
    const email = 'odd@example.test';
    assert.equal((await h.client().post('/auth/register', form(email))).status, 202, JSON.stringify(env));
    assert.equal(await findUser(h, email), undefined, JSON.stringify(env));
    assert.ok(await h.tokenFor(email));
  }
});
