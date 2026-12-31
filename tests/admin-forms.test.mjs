import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { isOutdated } from '../js/components/admin-form.js';
import { combine, fits } from '../js/components/variant-editor.js';
import { slugify } from '../js/core/url.js';
import { koboToNairaText, parseNairaToKobo } from '../js/core/validators.js';

test('naira become exact kobo, and anything unclear is refused', () => {
  const amounts = { '15000': 1_500_000, '15,000': 1_500_000, '₦1,234,567.5': 123_456_750, '8.29': 829, '0.05': 5, '1.10': 110, '0': 0, ' 20 ': 2000 };
  for (const [text, kobo] of Object.entries(amounts)) assert.equal(parseNairaToKobo(text), kobo, text);
  for (const text of ['', 'abc', '-1', '1.234', '1,50', '1,2345', '1e5', '15 000', '1..2', '.5']) assert.equal(parseNairaToKobo(text), null, text);
  for (const kobo of [0, 5, 829, 110, 1_500_000, 99_999_999_999]) assert.equal(parseNairaToKobo(koboToNairaText(kobo)), kobo);
  assert.equal(koboToNairaText(undefined), '');
});

test('options make every combination once', () => {
  const options = [{ name: 'Size', values: ['S', 'M'] }, { name: 'Colour', values: ['Black', 'White, matt'] }];
  assert.deepEqual(combine(options), [
    { Size: 'S', Colour: 'Black' }, { Size: 'S', Colour: 'White, matt' }, { Size: 'M', Colour: 'Black' }, { Size: 'M', Colour: 'White, matt' },
  ]);
  assert.deepEqual(combine([]), [{}], 'a product without options has one version');
  assert.ok(fits({ Colour: 'Black', Size: 'S' }, options));
  for (const other of [{}, { Size: 'S' }, { Size: 'L', Colour: 'Black' }, { Size: 'S', Colour: 'Black', Fit: 'Slim' }]) assert.ok(!fits(other, options), JSON.stringify(other));
});

test('only a conflict about a version means that the page is outdated', () => {
  const conflict = (name) => ({ code: 'CONFLICT', fieldErrors: { [name]: 'x' } });
  for (const name of ['version', 'rates.0.version', 'states.3.version']) assert.ok(isOutdated(conflict(name)), name);
  for (const error of [conflict('name'), conflict('status'), { code: 'CONFLICT' }, { code: 'VALIDATION_ERROR', fieldErrors: { version: 'x' } }, undefined]) assert.ok(!isOutdated(error));
});

test('slugs suit the API', () => {
  assert.equal(slugify('  Café & Co. — "Mug" 2 '), 'caf-co-mug-2');
  assert.equal(slugify('!!!'), '');
});

test('no admin page sends a payment status or uses mock data', async () => {
  for (const file of ['admin-overview', 'admin/products', 'admin/product-form', 'admin/categories', 'admin/inventory', 'admin/orders', 'admin/order', 'admin/delivery']) {
    const source = await readFile(new URL(`../js/pages/${file}.page.js`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\/mock\//, file);
    if (file !== 'admin/orders') assert.doesNotMatch(source, /paymentStatus:/, `${file}: only the list filters by it`);
  }
});
