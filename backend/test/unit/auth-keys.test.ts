import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AuthKeys } from '../../src/modules/auth/keys.ts';
import { hashPassword, verifyPassword } from '../../src/modules/auth/passwords.ts';
import { codeFor, findStep, toBase32 } from '../../src/modules/auth/sign-in-codes.ts';

const keys = new AuthKeys('the secret of one server, long enough');
const others = new AuthKeys('the secret of another server, also long');

test('a password hash works for one account, one purpose and one server', async () => {
  const hash = await hashPassword(keys, { kind: 'user', id: 'a' }, 'password');
  assert.equal(await verifyPassword(keys, { kind: 'user', id: 'a' }, hash, 'password'), true);
  assert.equal(await verifyPassword(keys, { kind: 'user', id: 'a' }, hash, 'Password'), false);
  assert.equal(await verifyPassword(keys, { kind: 'user', id: 'b' }, hash, 'password'), false);
  assert.equal(await verifyPassword(keys, { kind: 'registration', id: 'a' }, hash, 'password'), false);
  assert.equal(await verifyPassword(others, { kind: 'user', id: 'a' }, hash, 'password'), false);
  assert.equal(await verifyPassword(keys, { kind: 'user', id: 'a' }, undefined, 'password'), false);
});

test('a token works for one account, one purpose and one server', () => {
  const token = keys.createToken('session', 'a');
  assert.match(token, /^[\w-]{43}$/);
  assert.notEqual(token, keys.createToken('session', 'a'));
  assert.equal(keys.tokenBelongsTo(token, 'session', 'a'), true);
  assert.equal(keys.tokenBelongsTo(token, 'session', 'b'), false);
  assert.equal(keys.tokenBelongsTo(token, 'password-reset', 'a'), false);
  assert.equal(others.tokenBelongsTo(token, 'session', 'a'), false);
  for (const wrong of ['', 'x', 'A'.repeat(43), 'A'.repeat(200)]) assert.equal(keys.tokenBelongsTo(wrong, 'session', 'a'), false);
});

test('the key of sign-in codes opens only for its own account', () => {
  const key = Buffer.alloc(20, 7);
  const stored = keys.encryptCodeKey('a', key);
  assert.equal(stored.length, 48);
  assert.deepEqual(keys.decryptCodeKey('a', stored), key);
  assert.throws(() => keys.decryptCodeKey('b', stored));
  assert.throws(() => others.decryptCodeKey('a', stored));
});

test('codes are those of RFC 6238, and work for about a minute', () => {
  const key = Buffer.from('12345678901234567890');
  assert.equal(toBase32(key), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']] as const) {
    const step = Math.floor(seconds / 30);
    assert.equal(codeFor(key, step), code);
    if (seconds < 100) continue; // There is no earlier step.
    for (const shift of [-30, 0, 30]) assert.equal(findStep(key, code, (seconds + shift) * 1000), step);
    for (const shift of [-61, 61]) assert.equal(findStep(key, code, (seconds + shift) * 1000), null);
  }
});
