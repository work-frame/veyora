import assert from 'node:assert/strict';
import test, { afterEach, beforeEach, mock } from 'node:test';
import { createCarousel } from '../js/components/home-motion.js';

/** As much of an element as the carousel uses. */
class FakeNode {
  constructor() {
    this.attributes = {};
    this.listeners = {};
    this.classes = new Set();
    this.classList = { toggle: (name, on) => { if (on) this.classes.add(name); else this.classes.delete(name); } };
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(type, listener) { this.listeners[type] = listener; }
  fire(type, event = {}) { this.listeners[type]?.(event); }
}

let reduceMotion;
beforeEach(() => {
  reduceMotion = false;
  globalThis.Node = FakeNode;
  globalThis.document = { hidden: false, createElement: () => new FakeNode() };
  globalThis.window = { matchMedia: () => ({ matches: reduceMotion }) };
  mock.timers.enable({ apis: ['setInterval'] });
});
afterEach(() => {
  mock.timers.reset();
  for (const name of ['Node', 'document', 'window']) delete globalThis[name];
});

function setUp() {
  const slides = [new FakeNode(), new FakeNode(), new FakeNode()];
  const root = new FakeNode();
  const area = new FakeNode();
  const carousel = createCarousel(slides, { labels: ['a', 'b', 'c'], name: 'promises', interval: 4500, root, hoverAreas: [area] });
  return { ...carousel, root, area, current: () => slides.findIndex((slide) => slide.classes.has('is-active')), wait: (times = 1) => mock.timers.tick(4500 * times) };
}
const focus = (isKeyboard) => ({ target: { matches: () => isKeyboard } });

test('it advances every 4.5 seconds and starts again after the last slide', () => {
  const c = setUp();
  mock.timers.tick(4499);
  assert.equal(c.current(), 0);
  mock.timers.tick(1);
  assert.equal(c.current(), 1);
  c.wait();
  assert.equal(c.current(), 2);
  c.wait();
  assert.equal(c.current(), 0);
});

test('arrows and dots work, and stop it until Play is pressed', () => {
  for (const [use, expected] of [[(c) => c.next(), 1], [(c) => c.previous(), 2], [(c) => c.dots[2].fire('click'), 2]]) {
    const c = setUp();
    use(c);
    assert.equal(c.current(), expected);
    assert.equal(c.pauseButton.attributes['aria-label'], 'Play promises');
    c.wait(3);
    assert.equal(c.current(), expected, 'it stays');
    c.pauseButton.fire('click');
    assert.equal(c.pauseButton.textContent, 'Pause');
    c.wait();
    assert.equal(c.current(), (expected + 1) % 3, 'it moves again');
  }
});

test('the button pauses it', () => {
  const c = setUp();
  c.pauseButton.fire('click');
  c.wait(2);
  assert.equal(c.current(), 0);
});

test('it waits for the mouse and for the keyboard, and then goes on', () => {
  const c = setUp();
  c.area.fire('pointerenter', { pointerType: 'mouse' });
  c.root.fire('focusin', focus(true));
  c.wait(2);
  c.area.fire('pointerleave');
  c.wait();
  assert.equal(c.current(), 0, 'the keyboard is still there');
  c.root.fire('focusout');
  c.wait();
  assert.equal(c.current(), 1);
});

test('a tap or a scroll with a finger does not hold it', () => {
  const c = setUp();
  c.area.fire('pointerenter', { pointerType: 'touch' }); // The leave may never come.
  c.root.fire('focusin', focus(false));
  c.wait();
  assert.equal(c.current(), 1);
});

test('Play also works while the mouse or the focus is on it', () => {
  const c = setUp();
  c.pauseButton.fire('click');
  c.area.fire('pointerenter', { pointerType: 'mouse' });
  c.root.fire('focusin', focus(true));
  c.pauseButton.fire('click');
  c.wait();
  assert.equal(c.current(), 1);
});

test('with less motion it only moves when asked', () => {
  reduceMotion = true;
  const c = setUp();
  assert.equal(c.pauseButton.textContent, 'Play');
  c.wait(3);
  assert.equal(c.current(), 0);
  c.next();
  assert.equal(c.current(), 1);
});
