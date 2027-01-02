import assert from 'node:assert/strict';
import test from 'node:test';
import { checkReadiness } from '../js/components/delivery-readiness.js';

const lagos = { state: 'Lagos', isActive: true };
const area = (id, isActive = true, state = 'Lagos') => ({ id, state, isActive });
const method = (id, isActive = true) => ({ id, isActive });
const rate = (areaId, methodId, isActive = true) => ({ areaId, methodId, isActive });
const check = (areas, methods, rates, state = lagos) => checkReadiness({ areas, methods, rates }, state);

test('a state that is on with nothing set up needs everything, the method first', () => {
  const { status, missing, next } = check([], [], []);
  assert.equal(status, 'not-ready');
  assert.deepEqual(missing, ['method', 'area', 'fee']);
  assert.equal(next.action, 'add-method');
});

test('each step leads to the next, until customers can order', () => {
  const withArea = check([area('a')], [], []);
  assert.deepEqual(withArea.missing, ['method', 'fee']);
  assert.equal(check([], [method('m')], []).next.action, 'add-area');
  const needsFee = check([area('a')], [method('m')], []);
  assert.deepEqual(needsFee.missing, ['fee']);
  assert.equal(needsFee.next.action, 'set-fee');
  assert.deepEqual([needsFee.next.area.id, needsFee.next.method.id], ['a', 'm']);
  assert.deepEqual(check([area('a')], [method('m')], [rate('a', 'm')]), { status: 'on', missing: [], next: null });
});

test('what exists but is switched off is said to be so', () => {
  const rates = [rate('a', 'm')];
  const methodOff = check([area('a')], [method('m', false)], rates);
  assert.deepEqual(methodOff.missing, ['method (switched off)']);
  assert.equal(methodOff.next.method.id, 'm');
  const areaOff = check([area('a', false)], [method('m')], rates);
  assert.deepEqual(areaOff.missing, ['area (switched off)']);
  assert.equal(areaOff.next.area.id, 'a');
  const feeOff = check([area('a'), area('b')], [method('m')], [rate('b', 'm', false)]);
  assert.deepEqual(feeOff.missing, ['fee (not offered)']);
  assert.equal(feeOff.next.area.id, 'b');
});

test('a fee counts only where both its area and its method are on', () => {
  const areas = [area('a'), area('b', false)];
  const methods = [method('m'), method('n', false)];
  assert.equal(check(areas, methods, [rate('b', 'm'), rate('a', 'n')]).status, 'not-ready');
  assert.equal(check(areas, methods, [rate('a', 'm')]).status, 'on');
  assert.equal(check([area('k', true, 'Kano')], [method('m')], [rate('k', 'm')]).status, 'not-ready', 'another state does not count');
});

test('a state that is off stays "off", and still says what is missing', () => {
  const off = { ...lagos, isActive: false };
  assert.equal(check([], [], [], off).status, 'off');
  assert.equal(check([area('a')], [method('m')], [], off).next.action, 'set-fee');
  assert.equal(check([area('a')], [method('m')], [rate('a', 'm')], off).next, null);
});
