import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { Router } from 'express';
import { sql } from 'kysely';
import { OPERATIONS } from '../../src/http/openapi.ts';
import { createAdminRouter } from '../../src/modules/admin.routes.ts';
import { testImages } from '../helpers.ts';
import { createHarness } from './harness.ts';
import { createCategory, createProduct, setUpAdmin, tshirt } from './catalog-fixtures.ts';

const h = await createHarness('inventory');
after(() => h.close());
const admin = await setUpAdmin(h);
const category = await createCategory(admin);

/** Every route in a router and the routers mounted in it, in OpenAPI form. */
function adminRoutes(router: Router): string[] {
  return router.stack.flatMap((layer) => {
    if (layer.route) {
      const path = `/admin${layer.route.path.replace(/:(\w+)/g, '{$1}')}`;
      return layer.route.stack.flatMap((handler) => (handler.method ? [`${handler.method} ${path}`] : []));
    }
    return 'stack' in layer.handle ? adminRoutes(layer.handle as unknown as Router) : [];
  }).filter((route, index, all) => all.indexOf(route) === index);
}

async function variantWithStock(stockQty: number): Promise<string> {
  return (await createProduct(admin, category.id, { stockQty })).variants[0].id;
}
const adjust = (variantId: string, body: object) => admin.post(`/admin/variants/${variantId}/stock-adjustments`, { reason: 'Stock count', ...body });
const history = async (variantId: string) => (await admin.get(`/admin/inventory/movements?variantId=${variantId}&pageSize=100`)).body.data;
const stockOf = async (variantId: string) =>
  (await h.db.selectFrom('product_variants').select('on_hand_qty').where('id', '=', variantId).executeTakeFirstOrThrow()).on_hand_qty;

test('adding, subtracting and setting stock are each recorded in full', async () => {
  const id = await variantWithStock(10);
  assert.deepEqual((await adjust(id, { mode: 'add', amount: 5, reason: 'Restock from supplier' })).body.data.stockQty, 15);
  assert.equal((await adjust(id, { mode: 'subtract', amount: 3, reason: 'Damaged' })).body.data.stockQty, 12);
  assert.equal((await adjust(id, { mode: 'set', amount: 20, expectedQty: 12, reason: 'Recount' })).body.data.stockQty, 20);

  const { items, total } = await history(id);
  assert.equal(total, 4);
  assert.deepEqual(
    items.map((m: Record<string, unknown>) => [m.kind, m.delta, m.qtyBefore, m.qtyAfter, m.reason]),
    [
      ['correction', 8, 12, 20, 'Recount'],
      ['reduction', -3, 15, 12, 'Damaged'],
      ['addition', 5, 10, 15, 'Restock from supplier'],
      ['initial', 10, 0, 10, 'Opening stock'],
    ],
  );
  const me = (await admin.get('/me')).body.data;
  assert.ok(items.every((m: { actor: object }) => JSON.stringify(m.actor) === JSON.stringify({ id: me.id, fullName: me.fullName })));
});

test('invalid adjustments change nothing', async () => {
  const id = await variantWithStock(5);
  const cases: [object, number][] = [
    [{ mode: 'subtract', amount: 6 }, 409],
    [{ mode: 'add', amount: 0 }, 400],
    [{ mode: 'add', amount: -1 }, 400],
    [{ mode: 'add', amount: 1.5 }, 400],
    [{ mode: 'add', amount: '1' }, 400],
    [{ mode: 'add', amount: 1_000_000 }, 400],
    [{ mode: 'remove', amount: 1 }, 400],
    [{ mode: 'add', amount: 1, reason: '  ' }, 400],
    [{ mode: 'add', amount: 1, reason: undefined }, 400],
    [{ mode: 'set', amount: 3 }, 400],
    [{ mode: 'set', amount: 3, expectedQty: 4 }, 409],
    [{ mode: 'set', amount: 5, expectedQty: 5 }, 400],
    [{ mode: 'add', amount: 1, actorId: 'someone-else' }, 400],
  ];
  for (const [body, status] of cases) assert.equal((await adjust(id, body)).status, status, JSON.stringify(body));
  assert.equal(await stockOf(id), 5);
  assert.equal((await history(id)).total, 1);
  assert.equal((await adjust('00000000-0000-4000-8000-000000000000', { mode: 'add', amount: 1 })).status, 404);
});

test('simultaneous reductions never oversell', async () => {
  const id = await variantWithStock(10);
  const results = await Promise.all(Array.from({ length: 25 }, () => adjust(id, { mode: 'subtract', amount: 1 })));
  assert.equal(results.filter((r) => r.status === 201).length, 10);
  assert.equal(results.filter((r) => r.status === 409 && r.body.error.code === 'OUT_OF_STOCK').length, 15);
  assert.equal(await stockOf(id), 0);
});

test('simultaneous mixed changes lose nothing, and the history is an unbroken chain', async () => {
  const id = await variantWithStock(100);
  await Promise.all(Array.from({ length: 30 }, (_, i) => adjust(id, { mode: i % 3 === 0 ? 'subtract' : 'add', amount: i + 1 })));
  const expected = 100 + Array.from({ length: 30 }, (_, i) => (i % 3 === 0 ? -(i + 1) : i + 1)).reduce((a, b) => a + b, 0);
  assert.equal(await stockOf(id), expected);

  const oldestFirst = (await history(id)).items.reverse() as { qtyBefore: number; qtyAfter: number }[];
  assert.equal(oldestFirst.length, 31);
  oldestFirst.reduce((previous, m) => {
    assert.equal(m.qtyBefore, previous);
    return m.qtyAfter;
  }, 0);
});

test('two admins setting the same count: the second is told, not overwritten', async () => {
  const id = await variantWithStock(10);
  const results = await Promise.all([15, 16].map((amount) => adjust(id, { mode: 'set', amount, expectedQty: 10 })));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  assert.match(results.find((r) => r.status === 409)?.body.error.message, /Stock changed to 1[56]/);
});

test('editing a product while stock moves does not undo the stock change', async () => {
  const product = await createProduct(admin, category.id, tshirt());
  const variants = product.variants as { id: string }[];
  await Promise.all([
    ...variants.map((v) => adjust(v.id, { mode: 'add', amount: 7 })),
    admin.put(`/admin/products/${product.id}/variants`, { options: product.options, variants: variants.map((v) => ({ id: v.id, priceKobo: 999 })) }),
    admin.patch(`/admin/products/${product.id}`, { name: 'Edited meanwhile' }),
  ]);
  const saved = (await admin.get(`/admin/products/${product.id}`)).body.data;
  assert.ok(saved.variants.every((v: { stockQty: number; priceKobo: number }) => v.stockQty === 12 && v.priceKobo === 999));
});

test('stock and its movement are saved together or not at all', async () => {
  const id = await variantWithStock(10);
  await sql`CREATE FUNCTION fail_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated failure'; END $$`.execute(h.db);
  await sql`CREATE TRIGGER fail_insert BEFORE INSERT ON inventory_movements FOR EACH ROW EXECUTE FUNCTION fail_insert()`.execute(h.db);
  const res = await adjust(id, { mode: 'add', amount: 5 });
  await sql`DROP TRIGGER fail_insert ON inventory_movements`.execute(h.db);
  assert.equal(res.status, 500);
  assert.equal(await stockOf(id), 10);
});

test('the database itself refuses negative stock and edited history', async () => {
  const id = await variantWithStock(1);
  await assert.rejects(h.db.updateTable('product_variants').set({ on_hand_qty: -1 }).where('id', '=', id).execute(), /stock_not_negative/);
  await assert.rejects(h.db.updateTable('inventory_movements').set({ reason: 'Rewritten' }).where('variant_id', '=', id).execute(), /append-only/);
  await assert.rejects(h.db.deleteFrom('inventory_movements').where('variant_id', '=', id).execute(), /append-only/);
  await assert.rejects(sql`TRUNCATE inventory_movements`.execute(h.db), /append-only/);
  await assert.rejects(sql`TRUNCATE products CASCADE`.execute(h.db), /append-only/);
});

test('the report counts, filters and searches variants', async () => {
  const own = await createCategory(admin);
  const product = await createProduct(admin, own.id, {
    name: 'Reported Shoe',
    options: [{ name: 'Size', values: ['40', '41', '42'] }],
    variants: [
      { options: { Size: '40' }, sku: 'SHOE-40', priceKobo: 1000, stockQty: 0 },
      { options: { Size: '41' }, sku: 'SHOE-41', priceKobo: 1000, stockQty: 5, lowStockThreshold: 5 },
      { options: { Size: '42' }, sku: 'SHOE-42', priceKobo: 1000, stockQty: 6, lowStockThreshold: 5 },
    ],
  });
  const report = async (query: string) => (await admin.get(`/admin/inventory?pageSize=100&${query}`)).body.data;
  const skus = (data: { items: { sku: string }[] }) => data.items.map((i) => i.sku);
  assert.deepEqual(skus(await report('search=reported')), ['SHOE-40', 'SHOE-41', 'SHOE-42']);
  assert.deepEqual(skus(await report('search=shoe&filter=out')), ['SHOE-40']);
  assert.deepEqual(skus(await report('search=shoe&filter=low')), ['SHOE-41']);
  assert.deepEqual(skus(await report('search=shoe&filter=ok')), ['SHOE-42']);

  const before = (await report('')).summary;
  const { rows } = await sql<{ n: number; units: number }>`SELECT count(*) AS n, sum(on_hand_qty) AS units FROM product_variants`.execute(h.db);
  assert.deepEqual([before.trackedSkus, before.totalUnits], [rows[0]?.n, rows[0]?.units]);
  assert.equal(before.outOfStockCount, (await report('filter=out')).total);
  assert.equal(before.lowStockCount, (await report('filter=low')).total);

  await admin.patch(`/admin/products/${product.id}`, { status: 'archived' });
  assert.equal((await report('search=shoe')).total, 0, 'archived products do not raise alerts');
  assert.equal((await report('search=shoe&includeInactive=true')).total, 3);
  assert.equal((await report('')).summary.trackedSkus, before.trackedSkus - 3);
});

test('every admin operation refuses visitors and customers, and changes nothing', async () => {
  const product = await createProduct(admin, category.id);
  const variantId = product.variants[0].id;
  await h.createUser('shopper@example.test');
  const customer = await h.signIn('shopper@example.test');
  const operations = OPERATIONS.filter((op) => op.access === 'admin');
  // An admin route missing from the documented list would escape this test.
  const registered = adminRoutes(createAdminRouter(h.db, testImages, { sendDue: async () => 0, sendSoon: () => {} }));
  assert.deepEqual(operations.map((op) => `${op.method} ${op.path}`).sort(), registered.sort());
  for (const op of operations) {
    const target = op.path.includes('/variants/{id}') ? variantId : op.path.includes('categories') ? category.id : product.id;
    const path = op.path.replace('{id}', target);
    const body = op.method === 'get' ? undefined : { mode: 'add', amount: 1, reason: 'Unauthorised', name: 'Hacked', status: 'archived' };
    assert.equal((await h.client().request(op.method.toUpperCase(), path, body)).status, 401, `visitor ${op.method} ${path}`);
    assert.equal((await customer.request(op.method.toUpperCase(), path, body)).status, 403, `customer ${op.method} ${path}`);
  }
  const now = (await admin.get(`/admin/products/${product.id}`)).body.data;
  assert.deepEqual(now, product);
});

test('every variant\'s stock equals the sum of its movements', async () => {
  const { rows } = await sql`
    SELECT v.sku FROM product_variants v LEFT JOIN inventory_movements m ON m.variant_id = v.id
    GROUP BY v.id HAVING v.on_hand_qty <> coalesce(sum(m.delta), 0)`.execute(h.db);
  assert.deepEqual(rows, []);
});
