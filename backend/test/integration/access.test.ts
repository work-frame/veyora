import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { initialAdmin } from '../../src/modules/auth/auth.schemas.ts';
import { createInitialAdmin } from '../../src/modules/auth/auth.service.ts';
import { OPERATIONS } from '../../src/http/openapi.ts';
import { testEnv, testImages } from '../helpers.ts';
import { createHarness, PASSWORD, testKeys } from './harness.ts';

const h = await createHarness('access');
after(() => h.close());
beforeEach(() => h.resetLimits());

test('admin endpoints: 401 for visitors, 403 for customers, 200 for admins', async () => {
  await h.createUser('customer@example.test');
  await h.createUser('admin@example.test', 'admin');
  const customer = await h.signIn('customer@example.test');
  const admin = await h.signIn('admin@example.test');

  assert.equal((await h.client().get('/admin/session')).status, 401);
  assert.equal((await customer.get('/admin/session')).status, 403);
  assert.equal((await admin.get('/admin/session')).body.data.user.role, 'admin');
  // The guard covers the whole prefix, including routes that do not exist.
  assert.equal((await h.client().get('/admin/anything')).status, 401);
  assert.equal((await customer.get('/admin/anything')).status, 403);
  assert.equal((await admin.get('/admin/anything')).status, 404);
});

test('losing the admin role takes effect immediately', async () => {
  const id = await h.createUser('demoted@example.test', 'admin');
  const admin = await h.signIn('demoted@example.test');
  await h.db.updateTable('users').set({ role: 'customer' }).where('id', '=', id).execute();
  assert.equal((await admin.get('/admin/session')).status, 403);
});

test('customers cannot raise their role or touch another account', async () => {
  const aliceId = await h.createUser('alice@example.test');
  const bobId = await h.createUser('bob@example.test');
  const alice = await h.signIn('alice@example.test');

  for (const extra of [{ role: 'admin' }, { id: bobId }, { userId: bobId }, { email: 'bob@example.test' }]) {
    assert.equal((await alice.patch('/me', { fullName: 'Mallory', ...extra })).status, 400, JSON.stringify(extra));
  }
  const login = await h.client().post('/auth/login', { email: 'alice@example.test', password: PASSWORD, role: 'admin' });
  assert.equal(login.status, 400);
  assert.equal((await alice.patch(`/me?id=${bobId}`, { fullName: 'Alice New' })).body.data.id, aliceId);
  assert.equal((await alice.get(`/me?id=${bobId}`)).body.data.id, aliceId);

  const rows = await h.db.selectFrom('users').select(['id', 'full_name', 'role']).where('id', 'in', [aliceId, bobId]).orderBy('email').execute();
  assert.deepEqual(rows, [
    { id: aliceId, full_name: 'Alice New', role: 'customer' },
    { id: bobId, full_name: 'Test Person', role: 'customer' },
  ]);
});

test('profile endpoints require a session', async () => {
  assert.equal((await h.client().get('/me')).status, 401);
  assert.equal((await h.client().patch('/me', { fullName: 'Nobody' })).status, 401);
});

test('state-changing requests from any other origin are refused', async () => {
  await h.createUser('csrf@example.test');
  const client = await h.signIn('csrf@example.test');
  const origins = ['https://evil.example', 'http://veyora.test.evil.example', 'https://veyora.test', 'http://veyora.test:81', 'null', ''];
  for (const origin of origins) {
    for (const [method, path] of [['POST', '/auth/logout'], ['PATCH', '/me'], ['POST', '/auth/login']] as const) {
      const res = await client.request(method, path, {}, { origin });
      assert.equal(res.status, 403, `${method} ${path} from "${origin}"`);
    }
  }
  assert.equal((await client.get('/me')).status, 200, 'the session survived');
});

test('a missing origin and form-encoded bodies are refused', async () => {
  const { withServer, silentLogger } = await import('../helpers.ts');
  const { createApp } = await import('../../src/app.ts');
  const app = createApp({ env: testEnv, logger: silentLogger, db: h.db, mailer: { send: async () => {} }, background: h.background, images: testImages });
  await withServer(app, async (url) => {
    const target = `${url}/api/v1/auth/login`;
    assert.equal((await fetch(target, { method: 'POST' })).status, 403);
    const form = await fetch(target, {
      method: 'POST',
      headers: { origin: testEnv.PUBLIC_ORIGIN },
      body: new URLSearchParams({ email: 'csrf@example.test', password: PASSWORD }),
    });
    assert.equal(form.status, 400);
    const crossRead = await fetch(`${url}/api/v1/auth/session`, { headers: { origin: 'https://evil.example' } });
    assert.equal(crossRead.headers.get('access-control-allow-origin'), null);
  });
});

test('https sites get a Secure, __Host- cookie', async () => {
  const { withServer, silentLogger } = await import('../helpers.ts');
  const { createApp } = await import('../../src/app.ts');
  await h.createUser('secure@example.test');
  const env = { ...testEnv, NODE_ENV: 'production' as const, PUBLIC_ORIGIN: 'https://shop.example' };
  const app = createApp({ env, logger: silentLogger, db: h.db, mailer: { send: async () => {} }, background: h.background, images: testImages });
  await withServer(app, async (url) => {
    const res = await fetch(`${url}/api/v1/auth/login`, {
      method: 'POST',
      headers: { origin: env.PUBLIC_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'secure@example.test', password: PASSWORD }),
    });
    assert.match(res.headers.get('set-cookie') ?? '', /^__Host-veyora_session=[\w-]{43}; Path=\/; Expires=.*; HttpOnly; Secure; SameSite=Lax$/);
    assert.equal((await fetch(`${url}/api/v1/openapi.json`)).status, 404);
  });
});

test('only one initial admin can be created, and customers are never promoted', async () => {
  await h.db.deleteFrom('users').where('role', '=', 'admin').execute();
  await h.createUser('existing@example.test');
  const input = (email: string) => initialAdmin.parse({ email, fullName: 'Site Owner', password: 'a long admin password' });

  await assert.rejects(createInitialAdmin(h.db, testKeys, input('existing@example.test')), /belongs to a customer/);
  const attempts = await Promise.allSettled(['one', 'two', 'three'].map((n) => createInitialAdmin(h.db, testKeys, input(`${n}@example.test`))));
  assert.equal(attempts.filter((a) => a.status === 'fulfilled').length, 1);
  const admins = await h.db.selectFrom('users').select('id').where('role', '=', 'admin').execute();
  assert.equal(admins.length, 1);
  assert.throws(() => initialAdmin.parse({ email: 'a@b.co', fullName: 'Owner', password: 'too short' }));
});

test('every documented operation exists', async () => {
  const doc = await h.client().get('/openapi.json');
  assert.equal(doc.status, 200);
  for (const op of OPERATIONS) {
    const path = op.path.replace(/\{\w+\}/, '00000000-0000-4000-8000-000000000000');
    const res = await h.client().request(op.method.toUpperCase(), path, op.method === 'get' ? undefined : {});
    // A missing record has its own message; this one means there is no such route.
    assert.notEqual(res.body.error?.message, 'The requested resource was not found.', `${op.method} ${op.path}`);
    if (op.access !== 'public') assert.equal(res.status, 401, `${op.method} ${op.path}`);
    assert.ok(doc.body.paths[op.path][op.method]);
  }
});
