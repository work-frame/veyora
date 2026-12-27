import assert from 'node:assert/strict';
import test from 'node:test';
import { clientAddress } from '../../src/http/rate-limit.ts';

test('IPv4 is exact, and IPv6 is grouped by /64', () => {
  assert.equal(clientAddress('203.0.113.9'), '203.0.113.9');
  assert.equal(clientAddress('::ffff:203.0.113.9'), '203.0.113.9');
  assert.equal(clientAddress('2001:db8:1:2:aaaa::1'), '2001:db8:1:2');
  assert.equal(clientAddress('2001:db8:1:2:bbbb:cccc:dddd:eeee'), '2001:db8:1:2');
  assert.equal(clientAddress('2001:db8::1'), '2001:db8:0:0');
  assert.equal(clientAddress('::1'), '0:0:0:0');
  assert.equal(clientAddress(undefined), 'unknown');
});
