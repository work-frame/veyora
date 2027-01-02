import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

/** As much of the browser as the component uses. */
class FakeNode {
  constructor(tag = '') {
    Object.assign(this, { tag, children: [], attributes: {}, listeners: {}, style: {}, text: '', value: '', hidden: false, disabled: false });
    Object.assign(this, { offsetTop: 0, offsetHeight: 44, clientHeight: 280, scrollTop: 0, className: '' });
    this.classList = { toggle() {} };
  }
  get id() { return this.attributes.id; }
  get textContent() { return this.text + this.children.map((c) => c.textContent).join(''); }
  set textContent(text) { this.children = []; this.text = text; }
  setAttribute(name, value) { this.attributes[name] = value; }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  appendChild(child) { this.children.push(child); return child; }
  replaceChildren() { this.children = []; this.text = ''; }
  contains(node) { return node === this || this.children.some((c) => c.contains(node)); }
  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
  getBoundingClientRect() { return { top: 100, bottom: 144 }; }
  select() {}
  send(type, event = {}) {
    const sent = { type, target: this, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {}, ...event };
    for (const listener of this.listeners[type] ?? []) listener(sent);
    return sent;
  }
}
globalThis.Node = FakeNode;
globalThis.document = {
  documentElement: Object.assign(new FakeNode('html'), { clientHeight: 800 }),
  createElement: (tag) => new FakeNode(tag),
  createElementNS: (_ns, tag) => new FakeNode(tag),
  createTextNode: (text) => Object.assign(new FakeNode(), { text }),
};
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
globalThis.window = { addEventListener() {}, removeEventListener() {} };

const { createCombobox, filterOptions } = await import('../js/components/combobox.js');
const STATES = ['Cross River', 'FCT - Abuja', 'Kogi', 'Lagos', 'Ogun', 'Rivers'];

function openPage(options = STATES) {
  const chosen = [];
  const box = createCombobox({ label: 'States', onChange: (value) => chosen.push(value), describeNoMatch: (s) => `We don't deliver to a state matching '${s}'.`, describeCount: (n) => `${n} states available.` });
  box.setOptions(options);
  const [input, , popup, status] = box.root.children;
  const [list, noMatch] = popup.children;
  return {
    box, chosen, input, popup, status, list, noMatch,
    type: (text) => { input.value = text; input.send('input'); },
    press: (key) => input.send('keydown', { key }),
    shown: () => list.children.map((o) => o.textContent),
    highlighted: () => {
      const selected = list.children.filter((o) => o.getAttribute('aria-selected') === 'true');
      assert.ok(selected.length <= 1);
      assert.equal(input.getAttribute('aria-activedescendant'), selected[0]?.id ?? null);
      return selected[0]?.textContent ?? null;
    },
  };
}

test('a search matches the beginning of any word, whatever the capitals and signs', () => {
  assert.deepEqual(filterOptions(STATES, 'Og'), ['Ogun']);
  assert.deepEqual(filterOptions(STATES, 'abuja'), ['FCT - Abuja']);
  assert.deepEqual(filterOptions(STATES, 'fct ab'), ['FCT - Abuja']);
  assert.deepEqual(filterOptions(STATES, ' RIVER'), ['Cross River', 'Rivers']);
  assert.deepEqual(filterOptions(STATES, 'xyz'), []);
  assert.deepEqual(filterOptions(STATES, '('), []);
  assert.deepEqual(filterOptions(STATES, '  '), STATES);
});

test('a click opens the whole list, and a click on an option chooses it', () => {
  const page = openPage();
  assert.ok(page.popup.hidden);
  page.input.send('click');
  assert.deepEqual(page.shown(), STATES);
  assert.equal(page.input.getAttribute('aria-expanded'), 'true');
  assert.equal(page.status.textContent, '6 states available.');
  assert.equal(page.highlighted(), null);
  assert.ok(page.popup.send('mousedown').prevented, 'focus stays in the field');
  page.list.send('click', { target: page.list.children[3] });
  assert.equal(page.box.value, 'Lagos');
  assert.equal(page.input.value, 'Lagos');
  assert.ok(page.popup.hidden);
  assert.equal(page.input.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(page.chosen, ['Lagos']);
});

test('touching or scrolling the list chooses nothing', () => {
  const page = openPage();
  page.input.send('click');
  for (const type of ['mousedown', 'touchstart', 'touchmove', 'touchend', 'scroll']) page.list.send(type, { target: page.list.children[1] });
  page.list.send('click'); // Beside the options
  assert.deepEqual(page.chosen, []);
  assert.equal(page.popup.hidden, false);
});

test('arrow keys open the list and go round it', () => {
  const page = openPage();
  assert.ok(page.press('ArrowDown').prevented);
  assert.equal(page.highlighted(), 'Cross River');
  page.press('ArrowDown');
  assert.equal(page.highlighted(), 'FCT - Abuja');
  page.press('ArrowUp');
  page.press('ArrowUp');
  assert.equal(page.highlighted(), 'Rivers');
  page.press('ArrowDown');
  assert.equal(page.highlighted(), 'Cross River');
  page.press('Escape');
  page.press('ArrowUp');
  assert.equal(page.highlighted(), 'Rivers');
});

test('Enter chooses without sending the form, and does nothing special once the list is closed', () => {
  const page = openPage();
  page.type('og');
  assert.equal(page.highlighted(), 'Ogun');
  assert.ok(page.press('Enter').prevented);
  assert.equal(page.box.value, 'Ogun');
  assert.equal(page.press('Enter').prevented, false);
  page.type('xyz');
  assert.ok(page.press('Enter').prevented, 'not with a search that finds nothing either');
  assert.deepEqual(page.chosen, ['Ogun']);
});

test('Tab chooses the highlighted option and lets focus move on', () => {
  const page = openPage();
  page.type('la');
  assert.equal(page.press('Tab').prevented, false);
  assert.equal(page.box.value, 'Lagos');
  page.input.send('click');
  page.press('Tab');
  assert.deepEqual(page.chosen, ['Lagos'], 'passing through changes nothing');
});

test('Escape, or leaving with unfinished text, brings the last choice back', () => {
  const page = openPage();
  page.type('Lag');
  page.input.send('blur');
  assert.equal(page.input.value, '');
  page.box.setValue('Kogi');
  page.type('Ogu');
  assert.ok(page.press('Escape').prevented);
  assert.equal(page.input.value, 'Kogi');
  for (const text of ['', 'Lagos', 'nowhere']) {
    page.type(text);
    page.input.send('blur');
    assert.equal(page.input.value, 'Kogi');
    assert.ok(page.popup.hidden);
  }
  assert.equal(page.box.value, 'Kogi');
  assert.deepEqual(page.chosen, []);
});

test('a search without a result says so, and has nothing to choose', () => {
  const page = openPage();
  page.type('xyz');
  const text = "We don't deliver to a state matching 'xyz'.";
  assert.equal(page.noMatch.textContent, text);
  assert.equal(page.noMatch.hidden, false);
  assert.equal(page.status.textContent, text);
  assert.ok(page.list.hidden);
  assert.equal(page.input.getAttribute('aria-expanded'), 'false');
  page.press('ArrowDown');
  page.press('Tab');
  assert.deepEqual(page.chosen, []);
  page.type('');
  assert.deepEqual(page.shown(), STATES);
  assert.ok(page.noMatch.hidden);
});

test('choosing the same again is no change, and the page itself can only set an option', () => {
  const page = openPage();
  page.box.setValue('Ogun');
  page.input.send('click');
  assert.equal(page.highlighted(), 'Ogun');
  page.press('Enter');
  page.box.setValue('Atlantis');
  assert.equal(page.box.value, '');
  assert.deepEqual(page.chosen, []);
});

test('new options keep a choice only while it is offered; without options nothing opens', () => {
  const page = openPage();
  page.box.setValue('Ogun');
  page.box.setOptions(['Lagos', 'Ogun']);
  assert.equal(page.box.value, 'Ogun');
  page.box.setOptions([]);
  assert.equal(page.box.value, '');
  page.box.setDisabled(true, 'Not available yet');
  assert.ok(page.input.disabled);
  page.input.send('click');
  page.press('ArrowDown');
  assert.ok(page.popup.hidden);
});

test('the field and its list are connected for screen readers', () => {
  const { input, list } = openPage();
  assert.equal(input.getAttribute('role'), 'combobox');
  assert.equal(input.getAttribute('aria-autocomplete'), 'list');
  assert.equal(input.getAttribute('aria-controls'), list.id);
  assert.equal(list.getAttribute('role'), 'listbox');
  assert.equal(list.getAttribute('aria-label'), 'States');
  assert.notEqual(openPage().list.id, list.id);
});

test('the states at checkout come only from the API', async () => {
  for (const path of ['js/pages/checkout.page.js', 'js/components/combobox.js']) {
    const source = (await readFile(new URL(`../${path}`, import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert.doesNotMatch(source, /NIGERIAN_STATES|'(Lagos|Ogun|Kano|Rivers|FCT - Abuja)'/, path);
  }
});
