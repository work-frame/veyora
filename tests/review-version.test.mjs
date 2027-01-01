import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { CONFIG } from '../js/config.js';
import { createReviewAlert, forReview, initReviewNotice, isReviewVersion } from '../js/components/review-notice.js';

const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');

test('without a notice, the wording of the real shop returns and nothing is added', (t) => {
  const nodes = [{ textContent: 'demo', dataset: { shopText: 'You pay when your parcel arrives.' } }, { textContent: 'demo', dataset: { shopText: 'Pay on delivery' } }];
  globalThis.document = { querySelectorAll: (selector) => (selector === '[data-shop-text]' ? nodes : assert.fail(selector)) };
  t.after(() => delete globalThis.document);
  initReviewNotice(null);
  assert.deepEqual(nodes.map((node) => node.textContent), ['You pay when your parcel arrives.', 'Pay on delivery']);
  assert.equal(createReviewAlert(null), null);
});

test('one setting decides which wording is used', () => {
  assert.equal(isReviewVersion, CONFIG.reviewNotice !== null);
  assert.equal(forReview('demo', 'shop'), isReviewVersion ? 'demo' : 'shop');
});

test('registration promises no delivery, in either wording', async () => {
  const html = await read('register.html');
  assert.doesNotMatch(html, /checkout to delivery|follow every order/i);
  assert.match(html, /data-shop-text="Save delivery addresses and see the status of your orders\.">Save sample addresses and see the status of your demo orders\. Nothing is charged or delivered\.</);
});

test('home and about keep both wordings', async () => {
  const wordings = [...`${await read('index.html')}${await read('about.html')}`.matchAll(/data-shop-text="([^"]+)">([^<]+)</g)];
  assert.ok(wordings.length >= 9);
  for (const [, shop, review] of wordings) assert.notEqual(shop, review);
});

test('the administration has no notice and shows payments as they are recorded', async () => {
  const shared = ['admin-shell.js', 'admin-form.js'].map((file) => `js/components/${file}`);
  const pages = (await readdir(new URL('js/pages/admin/', root))).map((file) => `js/pages/admin/${file}`);
  for (const file of [...shared, ...pages]) assert.doesNotMatch(await read(file), /review-notice|forReview|createCustomerPaymentBadge/, file);
});
