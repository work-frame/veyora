import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test, { afterEach } from 'node:test';
import { initPasswordToggle } from '../js/components/password-toggle.js';
import { apiAuthService } from '../js/services/auth.api.js';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const realFetch = globalThis.fetch;
afterEach(() => { delete globalThis.document; globalThis.fetch = realFetch; });

/** As much of an input or button as the toggle uses, with the attributes written in the page. */
class FakeNode {
  constructor(tag, text = '') {
    this.attributes = Object.fromEntries([...tag.matchAll(/([a-z-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]));
    this.type = this.attributes.type;
    this.textContent = text;
  }
  getAttribute(name) { return this.attributes[name] ?? null; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(type, listener) { assert.equal(type, 'click'); this.click = listener; }
}

/** The real page's fields and buttons, connected exactly as its own script connects them. */
async function openPage(html, script) {
  const nodes = {};
  const page = await read(html);
  for (const [tag, text] of page.matchAll(/<input [^>]*>|<button [^>]*>([^<]*)/g)) {
    const node = new FakeNode(tag, text);
    nodes[node.attributes.id] = node;
  }
  globalThis.document = { getElementById: (id) => nodes[id] ?? null };
  for (const [, input, button] of (await read(script)).matchAll(/^ *initPasswordToggle\('([^']+)', '([^']+)'\);$/gm)) initPasswordToggle(input, button);
  return nodes;
}

const PAGES = [
  { name: 'registration', html: 'register.html', script: 'js/pages/register.page.js', fields: [['reg-password', 'reg-toggle-pw', 'password'], ['reg-confirm', 'reg-toggle-confirm', 'password confirmation']] },
  { name: 'password reset', html: 'reset-password.html', script: 'js/pages/reset-password.page.js', fields: [['reset-password', 'reset-toggle-pw', 'new password'], ['reset-confirmPassword', 'reset-toggle-confirm', 'new password confirmation']] },
];

for (const { name, html, script, fields } of PAGES) {
  for (const [index, [inputId, buttonId, label]] of fields.entries()) {
    test(`${name}: the button of "${label}" shows and hides only its own field`, async () => {
      const nodes = await openPage(html, script);
      const input = nodes[inputId];
      const button = nodes[buttonId];
      const [otherInputId, otherButtonId] = fields[1 - index];
      const state = () => [input.type, button.textContent, button.getAttribute('aria-label')];
      const other = () => [nodes[otherInputId].type, nodes[otherButtonId].textContent];

      assert.equal(button.type, 'button'); // Any other type would send the form.
      assert.deepEqual(state(), ['password', 'Show', `Show ${label}`]);
      button.click();
      assert.deepEqual(state(), ['text', 'Hide', `Hide ${label}`]);
      assert.deepEqual(other(), ['password', 'Show']);
      nodes[otherButtonId].click();
      button.click();
      assert.deepEqual(state(), ['password', 'Show', `Show ${label}`]);
      assert.deepEqual(other(), ['text', 'Hide']);
    });
  }
}

test('passwords that differ are still refused before anything is sent', async () => {
  globalThis.fetch = () => assert.fail('nothing may be sent');
  for (const res of [
    await apiAuthService.signUp({ fullName: 'Ada Customer', email: 'ada@example.test', password: 'first password', confirmPassword: 'other password', acceptTerms: true }),
    await apiAuthService.resetPassword({ token: 'x', password: 'first password', confirmPassword: 'other password' }),
  ]) {
    assert.equal(res.ok, false);
    assert.deepEqual(res.error.fieldErrors, { confirmPassword: 'Passwords do not match.' });
  }
});
