import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { sql } from 'kysely';
import sharp from 'sharp';
import { createDiskImageStorage } from '../../src/modules/media/image-storage.ts';
import { backUpImages, restoreImages } from '../../src/modules/media/image-backup.ts';
import { setUpShop } from './checkout-fixtures.ts';
import { createHarness } from './harness.ts';

const h = await createHarness('image_backup');
const root = mkdtempSync(join(tmpdir(), 'veyora-backup-'));
after(async () => { await h.close(); rmSync(root, { recursive: true, force: true }); });

test('used images are saved once, missing ones are named, and lost ones can be put back', async () => {
  const shop = await setUpShop(h);
  const storage = createDiskImageStorage(join(root, 'shop'), 'http://veyora.test');
  const folder = join(root, 'backup');
  const picture = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#123' } }).png().toBuffer();
  const [first, second, unused] = [await storage.save(picture, 'png'), await storage.save(picture, 'png'), await storage.save(picture, 'png')];
  const gone = '00000000-0000-4000-8000-00000000dead.png';
  const { productId } = await shop.variant();
  for (const [i, key] of [first, second, gone].entries()) await sql`INSERT INTO product_images (product_id, storage_key, alt, sort_order) VALUES (${productId}, ${key}, '', ${i})`.execute(h.db);

  assert.deepEqual(await backUpImages(h.db, storage, folder), { used: 3, saved: 2, missing: [gone] });
  assert.deepEqual(readdirSync(folder).sort(), [first, second].sort());
  assert.deepEqual(readFileSync(join(folder, first)), picture);
  assert.deepEqual(await backUpImages(h.db, storage, folder), { used: 3, saved: 0, missing: [gone] });

  rmSync(join(root, 'shop', first));
  rmSync(join(root, 'shop', second));
  writeFileSync(join(folder, second), 'damaged');
  assert.deepEqual(await restoreImages(h.db, storage, folder), { used: 3, saved: 1, missing: [second, gone].sort() }, 'a damaged copy is not put back');
  assert.deepEqual(await storage.read(first), picture);
  assert.equal(await storage.exists(unused), true);
});
