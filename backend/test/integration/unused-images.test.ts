import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { sql } from 'kysely';
import { createDatabase } from '../../src/db/pool.ts';
import { createDiskImageCleaner, createDiskImageStorage, type ImageCleaner } from '../../src/modules/media/image-storage.ts';
import { cleanUpImages, IMAGE_COLUMNS } from '../../src/modules/media/unused-images.ts';
import { silentLogger } from '../helpers.ts';
import { setUpShop } from './checkout-fixtures.ts';
import { asApiRole, createHarness } from './harness.ts';

const h = await createHarness('unused_images');
const directory = mkdtempSync(join(tmpdir(), 'veyora-images-'));
const api = createDatabase({ DATABASE_URL: asApiRole(h.databaseUrl), DATABASE_POOL_MAX: 2 }, silentLogger);
after(async () => {
  await api.destroy();
  await h.close();
  for (const path of [directory, `${directory}-removed`]) rmSync(path, { recursive: true, force: true });
});
const shop = await setUpShop(h);
const storage = createDiskImageStorage(directory, 'http://veyora.test');
const cleaner = createDiskImageCleaner(directory);
const DAY = 24 * 60 * 60_000;
const upload = async (ageDays = 8) => {
  const key = await storage.save(Buffer.from('image'), 'png');
  utimesSync(join(directory, key), new Date(), new Date(Date.now() - ageDays * DAY));
  return key;
};
const run = (options: object = {}, images: ImageCleaner = cleaner) => cleanUpImages(api, images, { apply: true, settleMs: 0, ...options });
const here = () => readdirSync(directory).filter((f) => f.endsWith('.png')).sort();

test('an image is kept wherever it is used: products, addresses, categories and past orders', async () => {
  const keys = { byKey: await upload(), byAddress: await upload(), category: await upload(), ordered: await upload(), orderedByAddress: await upload(), recent: await upload(6), unused: await upload(), } as const;
  const { productId } = await shop.variant();
  await sql`INSERT INTO product_images (product_id, storage_key, alt, sort_order) VALUES (${productId}, ${keys.byKey}, '', 0)`.execute(h.db);
  await sql`INSERT INTO product_images (product_id, url, alt, sort_order) VALUES (${productId}, ${`https://shop.example/media/${keys.byAddress}?w=300`}, '', 1)`.execute(h.db);
  await sql`UPDATE categories SET image_url = ${`https://abc.supabase.co/storage/v1/object/public/product-images/${keys.category}`} WHERE id = ${shop.category.id}`.execute(h.db);
  // Ordered, and then removed from its product: the order still shows it.
  for (const [column, value] of [['storage_key', keys.ordered], ['url', `https://shop.example/media/${keys.orderedByAddress}`]] as const) {
    const item = await shop.variant();
    await sql`INSERT INTO product_images (product_id, ${sql.ref(column)}, alt, sort_order) VALUES (${item.productId}, ${value}, '', 0)`.execute(h.db);
    await shop.buy(h.client(), { [item.id]: 1 }, { paymentMethodId: 'pay_on_delivery' });
    await sql`DELETE FROM product_images WHERE product_id = ${item.productId}`.execute(h.db);
  }

  const report = await run({ apply: false });
  assert.deepEqual([report.stored, report.unused, report.removed], [7, [keys.unused], []]);
  assert.equal(here().length, 7, 'reporting changes nothing');

  assert.deepEqual((await run()).removed, [keys.unused]);
  assert.deepEqual(here(), Object.values(keys).filter((k) => k !== keys.unused).sort());
  const [removed] = await cleaner.listRemoved();
  assert.equal(removed?.key, keys.unused);
  await cleaner.restore(keys.unused, removed?.day ?? '');
  assert.ok(await storage.exists(keys.unused), 'a mistake can be undone');
});

test('an image that is used at the same moment comes back', async () => {
  const key = await upload();
  const { productId } = await shop.variant();
  const racing: ImageCleaner = {
    ...cleaner,
    async remove(k, day) {
      await cleaner.remove(k, day);
      if (k === key) await sql`INSERT INTO product_images (product_id, storage_key, alt, sort_order) VALUES (${productId}, ${key}, '', 0)`.execute(h.db);
    },
  };
  const report = await run({}, racing);
  assert.deepEqual(report.restored, [key]);
  assert.ok(await storage.exists(key));
});

test('what was set aside is erased only after 30 days', async () => {
  const key = await upload();
  const start = new Date();
  await run({ now: start });
  const later = (days: number) => run({ now: new Date(start.getTime() + days * DAY), allowMany: true });
  assert.equal((await later(29)).erased, 0);
  assert.ok((await cleaner.listRemoved()).some((r) => r.key === key));
  assert.ok((await later(32)).erased >= 1);
  assert.ok(!(await cleaner.listRemoved()).some((r) => r.key === key));
});

test('it stops when most images look unused, as with the wrong database', async () => {
  for (let i = 0; i < 12; i += 1) await upload();
  const before = here();
  await assert.rejects(run(), /look unused.*belong together/);
  assert.deepEqual(here(), before);
});

test('no column that holds an image is forgotten', async () => {
  const { rows } = await sql<{ place: string }>`
    SELECT table_name || '.' || column_name AS place FROM information_schema.columns
    WHERE table_schema = 'public' AND data_type = 'text' AND (column_name ~ 'image|storage_key|photo|picture|url') ORDER BY 1`.execute(h.db);
  const known = Object.entries(IMAGE_COLUMNS).flatMap(([table, columns]) => columns.map((c) => `${table}.${c}`));
  assert.deepEqual(rows.map((r) => r.place).filter((p) => p !== 'products.image_fit'), known.sort());
});
