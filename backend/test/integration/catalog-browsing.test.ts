import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { loadSampleCatalogue, toProductInput } from '../../src/cli/sample-catalogue.ts';
import { productPageResponse, productResponse } from '../../src/modules/catalog/catalog.schemas.ts';
import { createHarness } from './harness.ts';
import { createProduct, setUpAdmin, tshirt } from './catalog-fixtures.ts';

const h = await createHarness('browsing');
after(() => h.close());
const admin = await setUpAdmin(h);
const visitor = h.client();
const sample = await loadSampleCatalogue();
const categoryIds = new Map<string, string>();

interface Listed { id: string; name: string; slug: string; priceKobo: number; categorySlug: string; stockQty: number }
const list = async (query = '') => {
  const res = await visitor.get(`/products?pageSize=100${query}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.items as Listed[];
};
const names = async (query: string) => (await list(query)).map((p) => p.name);

before(async () => {
  for (const { id, name, slug, description, imageUrl, sortOrder } of sample.categories) {
    const res = await admin.post('/admin/categories', { name, slug, description, imageUrl, sortOrder });
    categoryIds.set(id, res.body.data.id);
  }
  for (const product of sample.products) {
    const created = await createProduct(admin, categoryIds.get(product.categoryId) ?? '', toProductInput(product, categoryIds.get(product.categoryId) ?? ''));
    await h.db.updateTable('products').set({ created_at: new Date(product.createdAt) }).where('id', '=', created.id).execute();
  }
});

test('every existing sample product keeps its current frontend shape and values', async () => {
  for (const original of sample.products) {
    const { data } = (await visitor.get(`/products/${String(original.slug)}`)).body;
    productResponse.parse(data);
    for (const [field, value] of Object.entries(original)) {
      if (['id', 'categoryId', 'updatedAt', 'createdAt'].includes(field)) continue; // Assigned by the database.
      const strip = (images: object[]) => images.map((image) => ({ ...image, id: undefined }));
      if (field === 'images') assert.deepEqual(strip(data.images), strip(original.images));
      else assert.deepEqual(data[field], value, `${String(original.sku)} ${field}`);
    }
    assert.equal(new Date(data.createdAt).getTime(), new Date(original.createdAt).getTime());
  }
});

test('categories list active ones in order, counting only products on sale', async () => {
  const { data } = (await visitor.get('/categories')).body;
  assert.deepEqual(data.map((c: { slug: string }) => c.slug), sample.categories.map((c) => c.slug));
  assert.ok(data.every((c: { productCount: number }) => c.productCount === 2));
});

test('search covers name, category, SKU and summary, and treats wildcards literally', async () => {
  assert.deepEqual(await names('&search=HEADPHONES'), ['Wireless Over-Ear Noise-Cancelling Headphones']);
  assert.equal((await names('&search=beauty')).length, 2);
  assert.equal((await names('&search=vyr-spt')).length, 2);
  assert.deepEqual(await names('&search=linen%20shade'), ['Ceramic Base Warm Table Lamp']);
  assert.deepEqual(await names('&search=%25'), []);
  assert.deepEqual(await names('&search=_'), []);
  assert.deepEqual(await names(`&search=${encodeURIComponent("' OR 1=1 --")}`), []);
});

test('filters combine', async () => {
  assert.ok((await list('&categorySlug=electronics')).every((p) => p.categorySlug === 'electronics'));
  assert.deepEqual(await names('&categorySlug=nothing-here'), []);
  const priced = await list('&minPriceKobo=1000000&maxPriceKobo=1500000');
  assert.ok(priced.length > 0 && priced.every((p) => p.priceKobo >= 1_000_000 && p.priceKobo <= 1_500_000));
  assert.equal((await list('&inStockOnly=true')).length, sample.products.filter((p) => Number(p.stockQty) > 0).length);
  assert.equal((await list('&featured=true')).length, sample.products.filter((p) => p.isFeatured).length);
  assert.equal((await list('&isNew=true')).length, sample.products.filter((p) => p.isNew).length);
  assert.deepEqual(await names('&categorySlug=electronics&inStockOnly=true'), ['Wireless Over-Ear Noise-Cancelling Headphones']);
});

test('sorting', async () => {
  const prices = (await list('&sort=price_asc')).map((p) => p.priceKobo);
  assert.deepEqual(prices, [...prices].sort((a, b) => a - b));
  assert.deepEqual((await list('&sort=price_desc')).map((p) => p.priceKobo), [...prices].reverse());
  const byDate = [...sample.products].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((p) => p.slug);
  assert.deepEqual((await list('&sort=newest')).map((p) => p.slug), byDate);
  assert.equal((await names('&sort=name_asc'))[0], 'Ceramic Base Warm Table Lamp');
});

test('pages do not overlap, and a page past the end shows the last one', async () => {
  const seen = new Set<string>();
  for (const page of [1, 2, 3]) {
    const { data } = (await visitor.get(`/products?pageSize=5&page=${page}`)).body;
    productPageResponse.parse(data);
    assert.deepEqual([data.total, data.totalPages, data.page], [12, 3, page]);
    for (const item of data.items) seen.add(item.id);
  }
  assert.equal(seen.size, 12);
  assert.equal((await visitor.get('/products?pageSize=5&page=99')).body.data.page, 3);
  for (const bad of ['page=0', 'page=x', 'pageSize=101', 'sort=random', 'minPriceKobo=-1', 'maxPriceKobo=', 'status=draft', 'inStockOnly=maybe']) {
    assert.equal((await visitor.get(`/products?${bad}`)).status, 400, bad);
  }
});

test('related products put the same category first and exclude the product', async () => {
  const product = (await visitor.get('/products/wireless-over-ear-headphones')).body.data;
  const related = (await visitor.get(`/products/${product.id}/related?limit=3`)).body.data as Listed[];
  assert.equal(related.length, 3);
  assert.equal(related[0]?.categorySlug, 'electronics');
  assert.ok(related.every((p) => p.id !== product.id));
});

test('customers never see drafts, archived products or inactive variants', async () => {
  const categoryId = categoryIds.get('cat-2') ?? '';
  const shirt = tshirt();
  const secret = shirt.variants[0]!;
  const product = await createProduct(admin, categoryId, { ...shirt, variants: shirt.variants.map((v, i) => ({ ...v, isActive: ![0, 3].includes(i) })) });
  const seen = (await visitor.get(`/products/${product.slug}`)).body.data;
  assert.ok(!JSON.stringify(seen).includes(secret.sku));
  assert.deepEqual(seen.options[0].values, ['Medium', 'Large'], 'Small is not on sale in any colour');
  assert.deepEqual(await names(`&search=${secret.sku}`), [], 'and cannot be found by its SKU');
  assert.equal((await admin.get(`/admin/products?search=${secret.sku}`)).body.data.total, 1);

  for (const status of ['draft', 'archived']) {
    assert.equal((await admin.patch(`/admin/products/${product.id}`, { status })).status, 200);
    assert.equal((await visitor.get(`/products/${product.slug}`)).status, 404, status);
    assert.equal((await visitor.get(`/products/${product.id}/related`)).status, 404, status);
    assert.ok(!(await list()).some((p) => p.id === product.id), status);
    assert.equal((await admin.get(`/admin/products?status=${status}`)).body.data.total, 1);
  }
  await admin.patch(`/admin/products/${product.id}`, { status: 'active' });
  assert.ok((await list()).some((p) => p.id === product.id), 'an archived product can be restored');
  await admin.patch(`/admin/products/${product.id}`, { status: 'archived' });
});

test('price and stock filters must be met by the same variant', async () => {
  const product = await createProduct(admin, categoryIds.get('cat-2') ?? '', {
    options: [{ name: 'Size', values: ['S', 'L'] }],
    variants: [{ options: { Size: 'S' }, priceKobo: 5_000, stockQty: 0 }, { options: { Size: 'L' }, priceKobo: 9_000, stockQty: 2 }],
  });
  const has = async (query: string) => (await list(query)).some((p) => p.id === product.id);
  assert.equal(await has('&maxPriceKobo=6000'), true);
  assert.equal(await has('&maxPriceKobo=6000&inStockOnly=true'), false, 'the cheap size is sold out');
  assert.equal(await has('&maxPriceKobo=9000&inStockOnly=true'), true);
  assert.equal(await has('&minPriceKobo=8000&maxPriceKobo=9500'), true);
  assert.equal(await has('&minPriceKobo=6000&maxPriceKobo=8000'), false);
});

test('admin stock filters put each product in exactly one group', async () => {
  const totals = [];
  for (const stock of ['in_stock', 'low_stock', 'out_of_stock']) totals.push((await admin.get(`/admin/products?stock=${stock}`)).body.data.total);
  const all = (await admin.get('/admin/products')).body.data.total;
  assert.equal(totals.reduce((a, b) => a + b, 0), all);
  assert.ok(totals.every((n) => n > 0));
});

test('category management', async () => {
  const created = (await admin.post('/admin/categories', { name: 'Garden & Outdoors' })).body.data;
  assert.deepEqual([created.slug, created.sortOrder, created.imageUrl], ['garden-outdoors', 7, null]);
  assert.equal((await admin.post('/admin/categories', { name: 'Garden Outdoors' })).status, 409);
  assert.equal((await admin.post('/admin/categories', { name: 'X' })).status, 400);

  const edited = await admin.patch(`/admin/categories/${created.id}`, { name: 'Garden', isActive: false });
  assert.deepEqual([edited.body.data.name, edited.body.data.slug], ['Garden', 'garden-outdoors']);
  const visible = (await visitor.get('/categories')).body.data as { id: string }[];
  assert.ok(!visible.some((c) => c.id === created.id));
  assert.ok((await admin.get('/admin/categories')).body.data.some((c: { id: string }) => c.id === created.id));

  assert.equal((await admin.delete(`/admin/categories/${categoryIds.get('cat-1')}`)).status, 409, 'still in use');
  assert.equal((await admin.delete(`/admin/categories/${created.id}`)).status, 200);
  assert.equal((await admin.delete(`/admin/categories/${created.id}`)).status, 404);
  assert.equal((await admin.patch(`/admin/categories/${created.id}`, { name: 'Gone' })).status, 404);
});
