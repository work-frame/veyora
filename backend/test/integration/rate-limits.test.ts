import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { clearLimit, consumeLimit } from '../../src/http/rate-limit.ts';
import { RateLimitedError } from '../../src/lib/errors.ts';
import { LIMITS } from '../../src/modules/auth/auth.routes.ts';
import { createHarness, PASSWORD } from './harness.ts';

const h = await createHarness('rate_limits');
after(() => h.close());
beforeEach(() => h.resetLimits());

test('repeated wrong passwords are blocked, without blocking other accounts', async () => {
  await h.createUser('target@example.test');
  await h.createUser('bystander@example.test');
  const attempt = (password: string) => h.client().post('/auth/login', { email: 'target@example.test', password });
  for (let i = 0; i < LIMITS.loginAccountIp.limit; i += 1) assert.equal((await attempt('wrong password')).status, 401);

  const blocked = await attempt(PASSWORD);
  assert.equal(blocked.status, 429, 'even the right password waits');
  assert.equal(blocked.body.error.code, 'RATE_LIMITED');
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  await h.signIn('bystander@example.test');
});

test('a successful login clears that account and address counter', async () => {
  await h.createUser('typo@example.test');
  for (let round = 0; round < 2; round += 1) {
    for (let i = 0; i < LIMITS.loginAccountIp.limit - 1; i += 1) {
      await h.client().post('/auth/login', { email: 'typo@example.test', password: 'wrong password' });
    }
    await h.signIn('typo@example.test');
  }
});

test('registration and reset are limited per email, identically for unknown accounts', async () => {
  await h.createUser('real@example.test');
  for (const email of ['real@example.test', 'ghost@example.test']) {
    const statuses = [];
    for (let i = 0; i <= LIMITS.resetEmail.limit; i += 1) {
      statuses.push((await h.client().post('/auth/password-reset', { email })).status);
    }
    assert.deepEqual(statuses, [202, 202, 202, 429]);
  }
  const form = { fullName: 'Ada', email: 'new@example.test', password: PASSWORD, acceptTerms: true };
  const statuses = [];
  for (let i = 0; i <= LIMITS.registerEmail.limit; i += 1) statuses.push((await h.client().post('/auth/register', form)).status);
  assert.deepEqual(statuses, [202, 202, 202, 429]);
});

test('simultaneous attempts cannot slip past the limit', async () => {
  const rule = { scope: 'test', limit: 5, windowSeconds: 60 };
  const results = await Promise.allSettled(Array.from({ length: 20 }, () => consumeLimit(h.db, rule, 'someone')));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 5);
  assert.ok(results.every((r) => r.status === 'fulfilled' || r.reason instanceof RateLimitedError));
  await consumeLimit(h.db, rule, 'someone else');
  await clearLimit(h.db, rule, 'someone');
  await consumeLimit(h.db, rule, 'someone');
});

test('the count restarts when the window ends', async () => {
  const rule = { scope: 'window', limit: 1, windowSeconds: 60 };
  await consumeLimit(h.db, rule, 'x');
  await assert.rejects(consumeLimit(h.db, rule, 'x'), RateLimitedError);
  await h.db.updateTable('rate_limits').set({ expires_at: new Date(Date.now() - 1000) }).execute();
  await consumeLimit(h.db, rule, 'x');
});

test('stored keys do not contain the email address', async () => {
  await h.client().post('/auth/password-reset', { email: 'private@example.test' });
  const rows = await h.db.selectFrom('rate_limits').select('key').execute();
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.key.length === 32 && !r.key.toString('latin1').includes('private')));
});
