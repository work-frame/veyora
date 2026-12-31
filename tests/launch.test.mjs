import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { findProblems } from '../deploy/check-launch.mjs';
import { getContactDetails } from '../js/components/contact-details.js';

const ready = { contact: { email: 'help@shop.ng', phone: null, address: null, hours: null }, announcement: null, register: '<span>I accept the terms</span>' };

test('the launch check finds what was written for the preview', () => {
  assert.deepEqual(findProblems(ready), []);
  assert.equal(findProblems({ ...ready, contact: { email: null, phone: null } }).length, 1);
  assert.equal(findProblems({ ...ready, contact: { email: 'support@veyora.example' } }).length, 1);
  assert.equal(findProblems({ ...ready, announcement: 'Preview: samples' }).length, 1);
  assert.equal(findProblems({ ...ready, register: 'this is a preview storefront' }).length, 1);
});

test('only contact details that exist are shown, and can be opened', () => {
  assert.deepEqual(getContactDetails({ email: null, phone: null, address: null, hours: null }), []);
  assert.deepEqual(getContactDetails({ email: 'help@shop.ng', phone: '+234 803 123 4567', address: null, hours: 'Weekdays' }).map((d) => [d.label, d.href]), [['Email', 'mailto:help@shop.ng'], ['Phone', 'tel:+2348031234567'], ['Hours', null]]);
});

test('no public page has invented contact details, links to the administration or offers online payment', async () => {
  const root = new URL('../', import.meta.url);
  const pages = (await readdir(root)).filter((f) => f.endsWith('.html') && f !== 'design-system.html');
  for (const file of [...pages, 'js/components/footer.js', 'js/pages/contact.page.js', 'js/config.js']) {
    const text = await readFile(new URL(file, root), 'utf8');
    assert.doesNotMatch(text, /veyora\.example|\bTBD\b|000 000|framework-free|paystack/i, file);
    if (file.endsWith('.html')) assert.doesNotMatch(text, /href="[^"]*admin\//, file);
  }
});
