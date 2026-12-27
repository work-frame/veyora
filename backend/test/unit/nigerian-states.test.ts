import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { NIGERIAN_STATES } from '../../src/lib/nigerian-states.ts';

test('the API accepts exactly the states the storefront offers', async () => {
  const source = await readFile(new URL('../../../js/config.js', import.meta.url), 'utf8');
  const list = /NIGERIAN_STATES = Object\.freeze\(\[([^\]]+)\]/.exec(source)?.[1] ?? '';
  assert.deepEqual([...list.matchAll(/'([^']+)'/g)].map((m) => m[1]), [...NIGERIAN_STATES]);
  assert.equal(new Set(NIGERIAN_STATES).size, 37);
});
