import assert from 'node:assert/strict';
import type { Client, Harness, Reply } from './harness.ts';

let sequence = 0;
/** A short value that is unique within a test file. */
export const unique = (prefix: string) => `${prefix}-${(sequence += 1)}`;

export async function setUpAdmin(h: Harness): Promise<Client> {
  await h.createUser('admin@example.test', 'admin');
  return h.signIn('admin@example.test');
}

export async function createCategory(admin: Client, name = unique('Category')): Promise<{ id: string; slug: string }> {
  const res = await admin.post('/admin/categories', { name });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}

/** Creates a product, defaulting to a published one with a single variant. */
export async function createProduct(admin: Client, categoryId: string, extra: object = {}): Promise<Reply['body']> {
  const simple = 'variants' in extra ? {} : { priceKobo: 100_000, stockQty: 10 };
  const res = await admin.post('/admin/products', { name: unique('Product'), categoryId, status: 'active', ...simple, ...extra });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}

const SIZES = ['Small', 'Medium', 'Large'];
const COLOURS = ['Black', 'White'];

/** The brief's Classic T-Shirt: six combinations of size and colour. */
export const tshirt = (extra: object = {}) => ({
  name: unique('Classic T-Shirt'),
  options: [{ name: 'Size', values: SIZES }, { name: 'Colour', values: COLOURS }],
  variants: COLOURS.flatMap((Colour) =>
    SIZES.map((Size) => ({ options: { Size, Colour }, sku: unique(`TEE-${Size[0]}-${Colour[0]}`), priceKobo: 1_100_000, stockQty: 5 }))),
  ...extra,
});
