import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { after, test } from 'node:test';
import sharp from 'sharp';
import { testEnv } from '../helpers.ts';
import { createHarness } from './harness.ts';
import { createCategory, createProduct, setUpAdmin, tshirt, unique } from './catalog-fixtures.ts';

const h = await createHarness('products');
after(() => h.close());
const admin = await setUpAdmin(h);
const category = await createCategory(admin);
const visitor = h.client();

test('a product without options has one default variant', async () => {
  const mug = await createProduct(admin, category.id, { name: 'Ceramic Mug', sku: 'mug-001', compareAtPriceKobo: 150_000 });
  assert.equal(mug.slug, 'ceramic-mug');
  assert.equal(mug.sku, 'MUG-001');
  assert.deepEqual(mug.options, []);
  assert.equal(mug.variants.length, 1);
  assert.deepEqual(mug.variants[0].options, {});
  assert.deepEqual([mug.priceKobo, mug.compareAtPriceKobo, mug.stockQty], [100_000, 150_000, 10]);
  assert.equal(mug.priceVaries, false);
});

test('products can have sizes, colours, both, or any other option', async () => {
  const sizes = await createProduct(admin, category.id, {
    options: [{ name: 'Size', values: ['UK 8', 'UK 9.5'] }],
    variants: ['UK 8', 'UK 9.5'].map((Size) => ({ options: { Size }, priceKobo: 500_000 })),
  });
  assert.equal(sizes.variants.length, 2);

  const colours = await createProduct(admin, category.id, {
    options: [{ name: 'Colour', values: ['Forest Green', 'Off-White'] }],
    variants: [{ options: { Colour: 'Forest Green' }, priceKobo: 500_000 }, { options: { Colour: 'Off-White' }, priceKobo: 500_000 }],
  });
  assert.equal(colours.variants[1].options.Colour, 'Off-White');

  const both = await createProduct(admin, category.id, tshirt());
  assert.equal(both.variants.length, 6);
  assert.equal(both.stockQty, 30);
  assert.equal(new Set(both.variants.map((v: { sku: string }) => v.sku)).size, 6);

  const other = await createProduct(admin, category.id, {
    options: [{ name: 'Capacity', values: ['500 ml', '1 L'] }, { name: 'Material', values: ['Steel'] }, { name: 'Lid', values: ['Flip'] }],
    variants: [{ options: { Lid: 'Flip', Material: 'Steel', Capacity: '1 L' }, priceKobo: 700_000 }],
  });
  assert.deepEqual(other.variants[0].options, { Capacity: '1 L', Material: 'Steel', Lid: 'Flip' });
});

test('variant options must match the product definition', async () => {
  const bad = [
    { Size: 'Small' },
    { Size: 'Small', Colour: 'Purple' },
    { Size: 'small', Colour: 'Black' },
    { Size: 'Small', Colour: 'Black', Material: 'Wool' },
    {},
  ];
  for (const options of bad) {
    const res = await admin.post('/admin/products', { ...tshirt(), categoryId: category.id, variants: [{ options, priceKobo: 1 }] });
    assert.equal(res.status, 400, JSON.stringify(options));
    assert.ok(res.body.error.fieldErrors['variants.0.options']);
  }
  const missing = await admin.post('/admin/products', { name: 'No variants', categoryId: category.id, options: [{ name: 'Size', values: ['S'] }] });
  assert.ok(missing.body.error.fieldErrors.variants);
  const repeated = await admin.post('/admin/products', { ...tshirt(), categoryId: category.id, options: [{ name: 'Size', values: ['S', 's'] }] });
  assert.equal(repeated.status, 400);
});

test('duplicate combinations are rejected by the API and by the database', async () => {
  const shirt = tshirt();
  const res = await admin.post('/admin/products', { ...shirt, categoryId: category.id, variants: [...shirt.variants, { ...shirt.variants[0], sku: unique('DUP') }] });
  assert.equal(res.status, 400);
  assert.match(res.body.error.fieldErrors['variants.6.options'], /Small \/ Black is listed twice/);

  const saved = await createProduct(admin, category.id, tshirt());
  const insert = (options: object, productId = saved.id) =>
    h.db.insertInto('product_variants').values({ product_id: productId, sku: unique('RAW'), options: JSON.stringify(options), price_kobo: 1, compare_at_price_kobo: null, image_id: null }).execute();
  await assert.rejects(insert({ Colour: 'BLACK', Size: 'small' }), /product_variants_options_key/);
  const mug = await createProduct(admin, category.id);
  await assert.rejects(insert({}, mug.id), /product_variants_options_key/, 'a second default variant');
});

test('option values that look the same count as the same', async () => {
  const withSizes = (values: string[], variantValues = values) =>
    admin.post('/admin/products', {
      name: unique('Spelling'), categoryId: category.id,
      options: [{ name: 'Size', values }], variants: variantValues.map((Size) => ({ options: { Size }, priceKobo: 1000 })),
    });
  assert.equal((await withSizes(['UK 8', 'UK  8'])).status, 400, 'double space');
  assert.equal((await withSizes(['Caf\u00e9', 'Cafe\u0301'])).status, 400, 'composed and decomposed accents');
  const cleaned = await withSizes(['UK  8'], [' UK 8 ']);
  assert.equal(cleaned.body.data?.variants[0].options.Size, 'UK 8', JSON.stringify(cleaned.body));
  const yoruba = await withSizes(['\u1eb9\u0301w\u00e0']);
  assert.equal(yoruba.status, 201, 'letters that need a combining mark');
});

test('duplicate SKUs are rejected within a product and across the shop, ignoring case', async () => {
  const shirt = tshirt();
  const within = await admin.post('/admin/products', { ...shirt, categoryId: category.id, variants: shirt.variants.map((v) => ({ ...v, sku: 'SAME' })) });
  assert.equal(within.status, 400);

  const taken = await createProduct(admin, category.id, { sku: 'TAKEN-1' });
  await assert.rejects(
    h.db.insertInto('product_variants').values({ product_id: taken.id, sku: 'taken-1', options: '{"Size":"S"}', price_kobo: 1, compare_at_price_kobo: null, image_id: null }).execute(),
    /product_variants_sku_key/,
    'the database ignores case too',
  );
  const across = await admin.post('/admin/products', { name: 'Copy', categoryId: category.id, priceKobo: 1000, sku: 'taken-1' });
  assert.equal(across.status, 409);
  assert.ok(across.body.error.fieldErrors.sku);

  const race = await Promise.all(Array.from({ length: 4 }, () =>
    admin.post('/admin/products', { name: unique('Race'), categoryId: category.id, priceKobo: 1000, sku: 'RACE-SKU' })));
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 409, 409, 409]);
});

test('a failed creation leaves nothing behind', async () => {
  const name = unique('Half Made');
  const res = await admin.post('/admin/products', { ...tshirt({ name }), categoryId: category.id, variants: [
    { options: { Size: 'Small', Colour: 'Black' }, priceKobo: 1000, stockQty: 5 },
    { options: { Size: 'Large', Colour: 'Black' }, priceKobo: 1000, sku: 'TAKEN-1' },
  ] });
  assert.equal(res.status, 409);
  assert.equal((await h.db.selectFrom('products').select('id').where('name', '=', name).execute()).length, 0);
});

test('variants have their own prices, and the product shows the lowest on sale', async () => {
  const shirt = tshirt();
  const product = await createProduct(admin, category.id, {
    ...shirt,
    variants: shirt.variants.map((v, i) => ({ ...v, priceKobo: 1_000_000 + i * 50_000, compareAtPriceKobo: i === 1 ? 2_000_000 : null, isActive: i !== 0 })),
  });
  const seen = (await visitor.get(`/products/${product.slug}`)).body.data;
  assert.equal(seen.priceKobo, 1_050_000, 'the inactive, cheaper variant is ignored');
  assert.equal(seen.compareAtPriceKobo, 2_000_000);
  assert.equal(seen.priceVaries, true);
  assert.equal(seen.variants.length, 5);
  assert.equal(seen.stockQty, 25);

  for (const prices of [{ priceKobo: 0 }, { priceKobo: -5 }, { priceKobo: 10.5 }, { priceKobo: 1000, compareAtPriceKobo: 1000 }, { priceKobo: '1000' }]) {
    const res = await admin.post('/admin/products', { name: 'Bad price', categoryId: category.id, ...prices });
    assert.equal(res.status, 400, JSON.stringify(prices));
  }
});

test('editing changes only what is sent, and never stock', async () => {
  const product = await createProduct(admin, category.id, { description: 'Original', specs: [{ label: 'Weight', value: '1 kg' }] });
  const res = await admin.patch(`/admin/products/${product.id}`, { name: 'Renamed', priceKobo: 250_000, isFeatured: true });
  assert.equal(res.status, 200);
  const { name, priceKobo, isFeatured, description, slug, specs, stockQty } = res.body.data;
  assert.deepEqual({ name, priceKobo, isFeatured, description, slug, specs, stockQty },
    { name: 'Renamed', priceKobo: 250_000, isFeatured: true, description: 'Original', slug: product.slug, specs: product.specs, stockQty: 10 });

  const stock = await admin.patch(`/admin/products/${product.id}`, { stockQty: 999 });
  assert.equal(stock.status, 400);
  assert.match(stock.body.error.fieldErrors.stockQty, /stock adjustment/);
  const priceAboveCompare = await admin.patch(`/admin/products/${product.id}`, { compareAtPriceKobo: 200_000 });
  assert.equal(priceAboveCompare.status, 400, 'checked against the saved price');

  const shirt = await createProduct(admin, category.id, tshirt());
  assert.equal((await admin.patch(`/admin/products/${shirt.id}`, { priceKobo: 5 })).status, 400, 'ambiguous for several variants');
  assert.equal((await admin.patch(`/admin/products/${product.id}`, { categoryId: product.id })).status, 409);
  assert.equal((await admin.patch(`/admin/products/${category.id}`, { name: 'Ghost' })).status, 404);
  assert.equal((await admin.patch('/admin/products/not-an-id', { name: 'Ghost' })).status, 404);
});

test('a simple product can gain options without losing its stock', async () => {
  const product = await createProduct(admin, category.id, { sku: unique('GROW') });
  const original = product.variants[0];
  const res = await admin.put(`/admin/products/${product.id}/variants`, {
    options: [{ name: 'Size', values: ['Small', 'Large'] }],
    variants: [{ id: original.id, options: { Size: 'Small' } }, { options: { Size: 'Large' }, priceKobo: 120_000, stockQty: 3 }],
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const [small, large] = res.body.data.variants;
  assert.deepEqual([small.id, small.sku, small.stockQty, small.priceKobo], [original.id, original.sku, 10, 100_000]);
  assert.deepEqual([large.stockQty, large.priceKobo], [3, 120_000]);
});

test('a product that drops its options can be edited as a simple product again', async () => {
  const product = await createProduct(admin, category.id, {
    options: [{ name: 'Size', values: ['S'] }], variants: [{ options: { Size: 'S' }, priceKobo: 1000, stockQty: 2 }],
  });
  const url = `/admin/products/${product.id}`;
  assert.equal((await admin.put(`${url}/variants`, { options: [], variants: [{ priceKobo: 2000 }] })).status, 200);
  const priced = await admin.patch(url, { priceKobo: 3000 });
  assert.equal(priced.body.data?.priceKobo, 3000, JSON.stringify(priced.body));

  // Sending back exactly what the API returned, retired variant included, is accepted.
  const variants = priced.body.data.variants.map(({ stockQty: _, ...variant }: { stockQty: number }) => variant);
  const resent = await admin.put(`${url}/variants`, { options: [], variants });
  assert.equal(resent.status, 200, JSON.stringify(resent.body));
  assert.deepEqual(resent.body.data.variants.map((v: { isActive: boolean }) => v.isActive), priced.body.data.variants.map((v: { isActive: boolean }) => v.isActive));
  const revived = await admin.put(`${url}/variants`, { options: [], variants: variants.map((v: object) => ({ ...v, isActive: true })) });
  assert.equal(revived.status, 400, 'but it cannot be sold without its option');
});

test('variants can swap SKUs and options in one save', async () => {
  const product = await createProduct(admin, category.id, {
    options: [{ name: 'Colour', values: ['Red', 'Blue'] }],
    variants: [{ options: { Colour: 'Red' }, sku: unique('SW'), priceKobo: 1000 }, { options: { Colour: 'Blue' }, sku: unique('SW'), priceKobo: 1000 }],
  });
  const [red, blue] = product.variants;
  const res = await admin.put(`/admin/products/${product.id}/variants`, {
    options: product.options,
    variants: [{ id: red.id, options: { Colour: 'Blue' }, sku: blue.sku }, { id: blue.id, options: { Colour: 'Red' }, sku: red.sku }],
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.variants.map((v: { sku: string }) => v.sku), [blue.sku, red.sku]);
});

test('replacing variants keeps history and refuses unsafe edits', async () => {
  const product = await createProduct(admin, category.id, {
    options: [{ name: 'Size', values: ['S', 'M', 'L'] }],
    variants: [{ options: { Size: 'S' }, priceKobo: 1000, stockQty: 4 }, { options: { Size: 'M' }, priceKobo: 1000 }, { options: { Size: 'L' }, priceKobo: 1000 }],
  });
  const [s, m, l] = product.variants;
  const url = `/admin/products/${product.id}/variants`;

  const stock = await admin.put(url, { options: product.options, variants: [{ id: s.id, stockQty: 99 }] });
  assert.ok(stock.body.error.fieldErrors['variants.0.stockQty']);
  const foreign = await createProduct(admin, category.id);
  assert.equal((await admin.put(url, { options: product.options, variants: [{ id: foreign.variants[0].id, options: { Size: 'S' } }] })).status, 400);

  // S has stock history, so it is retired. M never did, so it is deleted.
  const res = await admin.put(url, { options: [{ name: 'Size', values: ['L'] }], variants: [{ id: l.id }] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const after = res.body.data.variants;
  assert.ok(!after.some((v: { id: string }) => v.id === m.id));
  const retired = after.find((v: { id: string }) => v.id === s.id);
  assert.deepEqual([retired.isActive, retired.stockQty], [false, 4]);
  const seen = (await visitor.get(`/products/${product.slug}`)).body.data;
  assert.deepEqual(seen.variants.map((v: { id: string }) => v.id), [l.id]);

  const clash = await admin.put(url, { options: product.options, variants: [{ id: l.id }, { options: { Size: 'S' }, priceKobo: 1000 }] });
  assert.equal(clash.status, 409);
  assert.match(clash.body.error.message, /Include its id/);
  const restored = await admin.put(url, { options: product.options, variants: [{ id: l.id }, { id: s.id, isActive: true }] });
  assert.equal(restored.status, 200, JSON.stringify(restored.body));

  const none = await admin.put(url, { options: product.options, variants: [{ id: l.id, isActive: false }, { id: s.id, isActive: false }] });
  assert.equal(none.status, 409, 'a published product needs something to sell');
});

test('images: order sets the primary, and a variant uses only its own product\'s images', async () => {
  const url = (n: number) => `https://images.example/${n}.jpg`;
  const product = await createProduct(admin, category.id, { images: [{ url: url(1), alt: 'One' }, { url: url(2), alt: 'Two' }] });
  const [one, two] = product.images;
  assert.deepEqual([one.isPrimary, two.isPrimary], [true, false]);

  const variantId = product.variants[0].id;
  const setImage = (imageId: string | null) => admin.put(`/admin/products/${product.id}/variants`, { options: [], variants: [{ id: variantId, imageId }] });
  assert.equal((await setImage(one.id)).body.data.variants[0].imageId, one.id);
  const foreign = await createProduct(admin, category.id, { images: [{ url: url(3), alt: '' }] });
  assert.equal((await setImage(foreign.images[0].id)).status, 409);

  const edited = await admin.patch(`/admin/products/${product.id}`, { images: [{ id: two.id, alt: 'Now first' }, { url: url(4), alt: 'New' }] });
  assert.deepEqual(edited.body.data.images.map((i: { alt: string; isPrimary: boolean }) => [i.alt, i.isPrimary]), [['Now first', true], ['New', false]]);
  assert.equal(edited.body.data.variants[0].imageId, null, 'its image was removed');
  assert.equal((await admin.patch(`/admin/products/${product.id}`, { images: [{ id: foreign.images[0].id }] })).status, 400);
  for (const bad of ['http://insecure.example/a.jpg', 'javascript:alert(1)', 'data:image/png;base64,AAAA', '../../etc/passwd']) {
    assert.equal((await admin.patch(`/admin/products/${product.id}`, { images: [{ url: bad }] })).status, 400, bad);
  }
});

const picture = () => sharp({ create: { width: 6, height: 4, channels: 3, background: '#0a7d4f' } });

test('an administrator is told when someone else changed the product or category first', async () => {
  const opened = await createProduct(admin, category.id);
  const { priceKobo, id } = opened.variants[0];
  assert.equal((await visitor.get(`/products/${opened.slug}`)).body.data.version, undefined, 'not shown to customers');
  const first = await admin.patch(`/admin/products/${opened.id}`, { priceKobo: priceKobo * 2, version: opened.version });
  assert.equal(first.status, 200);
  assert.ok(first.body.data.version > opened.version);

  const variants = { options: [], variants: [{ id, priceKobo: 1 }] };
  for (const late of [admin.patch(`/admin/products/${opened.id}`, { name: 'Too late', version: opened.version }), admin.put(`/admin/products/${opened.id}/variants`, { ...variants, version: opened.version })]) {
    const res = await late;
    assert.deepEqual([res.status, res.body.error.code], [409, 'CONFLICT']);
    assert.match(res.body.error.message, /Someone else has changed this product/);
  }
  const now = (await admin.get(`/admin/products/${opened.id}`)).body.data;
  assert.deepEqual([now.name, now.priceKobo, now.version], [opened.name, priceKobo * 2, first.body.data.version]);
  // Details and variants are saved one after the other, as the form does. A change of stock in between does not matter.
  const restock = await admin.post(`/admin/variants/${id}/stock-adjustments`, { mode: 'add', amount: 1, reason: 'Restock' });
  assert.equal(restock.body.data?.stockQty, 11, JSON.stringify(restock.body));
  const details = await admin.patch(`/admin/products/${opened.id}`, { name: 'In time', version: now.version });
  assert.equal((await admin.put(`/admin/products/${opened.id}/variants`, { ...variants, version: details.body.data.version })).status, 200);

  // At the same moment: one is saved, the other is told.
  const { version } = (await admin.get(`/admin/products/${opened.id}`)).body.data;
  const both = await Promise.all(['A', 'B'].map((n) => admin.patch(`/admin/products/${opened.id}`, { name: `Name ${n}`, version })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);

  const shelf = (await admin.post('/admin/categories', { name: unique('Shelf') })).body.data;
  assert.equal((await admin.patch(`/admin/categories/${shelf.id}`, { description: 'First', version: shelf.version })).status, 200);
  const late = await admin.patch(`/admin/categories/${shelf.id}`, { description: 'Second', version: shelf.version });
  assert.equal(late.status, 409);
  const listed = (await admin.get('/admin/categories')).body.data.find((c: { id: string }) => c.id === shelf.id);
  assert.equal(listed.description, 'First');
});

test('uploads are checked by content, stored under a random name, and served safely', async () => {
  const png = await picture().png().toBuffer();
  const res = await admin.upload('/admin/images', png, 'image/jpeg');
  assert.equal(res.status, 201);
  assert.match(res.body.data.storageKey, /^[0-9a-f-]{36}\.png$/, 'typed by content, not by the header');

  const product = await createProduct(admin, category.id, { images: [{ storageKey: res.body.data.storageKey, alt: 'Uploaded' }] });
  assert.equal(product.images[0].url, res.body.data.url);
  const served = await fetch(`${h.baseUrl}/media/${res.body.data.storageKey}`);
  assert.equal(served.headers.get('content-type'), 'image/png');
  assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
  assert.match(served.headers.get('cache-control') ?? '', /immutable/);
  const pixels = (data: Buffer) => sharp(data).raw().toBuffer();
  assert.deepEqual(await pixels(Buffer.from(await served.arrayBuffer())), await pixels(png));

  const html = Buffer.from('<script>alert(1)</script>');
  assert.equal((await admin.upload('/admin/images', html, 'image/png')).status, 400);
  assert.equal((await admin.upload('/admin/images', html, 'image/svg+xml')).status, 400);
  assert.equal((await admin.upload('/admin/images', Buffer.concat([png, Buffer.alloc(2 * 1024 * 1024)]), 'image/png')).status, 413);
  assert.equal((await admin.patch(`/admin/products/${product.id}`, { images: [{ storageKey: '00000000-0000-4000-8000-000000000000.png' }] })).status, 400);
});

test('the place and camera hidden in a phone photo are not published, and it stays upright', async () => {
  const photo = await picture().withExif({ IFD0: { Make: 'SecretPhone' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '6/1 27/1 0/1' } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  assert.ok(photo.includes('SecretPhone') && (await sharp(photo).metadata()).exif, 'the test photo really has metadata');
  const res = await admin.upload('/admin/images', photo, 'image/jpeg');
  assert.equal(res.status, 201);
  const published = Buffer.from(await (await fetch(`${h.baseUrl}/media/${res.body.data.storageKey}`)).arrayBuffer());
  const { exif, xmp, orientation, width, height } = await sharp(published).metadata();
  assert.deepEqual({ exif, xmp, orientation, width, height }, { exif: undefined, xmp: undefined, orientation: undefined, width: 4, height: 6 });
  assert.ok(!published.includes('SecretPhone'));

  const large = await sharp({ create: { width: 3000, height: 1500, channels: 3, background: '#fff' } }).webp().toBuffer();
  const { storageKey } = (await admin.upload('/admin/images', large, 'image/webp')).body.data;
  const shrunk = await sharp(Buffer.from(await (await fetch(`${h.baseUrl}/media/${storageKey}`)).arrayBuffer())).metadata();
  assert.deepEqual([shrunk.format, shrunk.width, shrunk.height], ['webp', 2000, 1000]);

  const pretender = Buffer.concat([photo.subarray(0, 3), Buffer.from('<script>alert(1)</script>')]);
  assert.equal((await admin.upload('/admin/images', pretender, 'image/jpeg')).status, 400);
});

test('only stored images are served, and nothing outside the upload directory', async () => {
  const inside = join(testEnv.UPLOAD_DIR, 'notes.html');
  writeFileSync(inside, 'private');
  // Raw requests: fetch would tidy the path before sending it.
  const status = (path: string) =>
    new Promise((done, fail) => {
      const { hostname, port } = new URL(h.baseUrl);
      request({ hostname, port, path }, (res) => res.resume().on('end', () => done(res.statusCode))).on('error', fail).end();
    });
  for (const path of ['notes.html', '', '../package.json', '%2e%2e/package.json', '..%2fpackage.json', '..%5cpackage.json', '%00.png']) {
    assert.equal(await status(`/media/${path}`), 404, path);
  }
  const product = await createProduct(admin, category.id);
  for (const storageKey of ['../../package.json', '/etc/passwd', '..%2fa.png']) {
    assert.equal((await admin.patch(`/admin/products/${product.id}`, { images: [{ storageKey }] })).status, 400, storageKey);
  }
});

test('removing an image never breaks another product that uses the same upload', async () => {
  const png = await picture().png().toBuffer();
  const { storageKey, url } = (await admin.upload('/admin/images', png, 'image/png')).body.data;
  const images = [{ storageKey }];
  const [edited, deleted, kept] = [
    await createProduct(admin, category.id, { images }), await createProduct(admin, category.id, { images, stockQty: 0 }), await createProduct(admin, category.id, { images }),
  ];
  assert.deepEqual((await admin.patch(`/admin/products/${edited.id}`, { images: [] })).body.data.images, []);
  assert.equal((await admin.delete(`/admin/products/${deleted.id}`)).body.data.outcome, 'deleted');
  assert.equal((await visitor.get(`/products/${kept.slug}`)).body.data.images[0].url, url);
  assert.equal((await fetch(`${h.baseUrl}/media/${storageKey}`)).status, 200);
});

test('deleting removes a product only if it never held stock', async () => {
  const unused = await createProduct(admin, category.id, { stockQty: 0 });
  assert.equal((await admin.delete(`/admin/products/${unused.id}`)).body.data.outcome, 'deleted');
  assert.equal((await admin.get(`/admin/products/${unused.id}`)).status, 404);

  const used = await createProduct(admin, category.id);
  assert.equal((await admin.delete(`/admin/products/${used.id}`)).body.data.outcome, 'archived');
  assert.equal((await admin.get(`/admin/products/${used.id}`)).body.data.status, 'archived');
  assert.equal((await visitor.get(`/products/${used.slug}`)).status, 404);
  assert.equal((await admin.delete(`/admin/products/${unused.id}`)).status, 404);
});

test('unusual text is stored safely or refused, never a server error', async () => {
  const name = `Robert'); DROP TABLE products;-- <b>"Ọjà" 👕`;
  const product = await createProduct(admin, category.id, { name, slug: unique('odd') });
  assert.equal(product.name, name);
  assert.equal((await admin.post('/admin/products', { name: 'bad\u0000name', categoryId: category.id, priceKobo: 1 })).status, 400);
  const brokenEmoji = await admin.patch(`/admin/products/${product.id}`, { specs: [{ label: 'Colour', value: 'Red \ud83d' }] });
  assert.equal(brokenEmoji.status, 400);
  assert.equal((await visitor.get('/products?search=%00')).status, 400);
  assert.equal((await visitor.get('/products/%00')).status, 400);
  const nonLatin = await admin.post('/admin/products', { name: '商品商品', categoryId: category.id, priceKobo: 1 });
  assert.ok(nonLatin.body.error.fieldErrors.slug);
});
