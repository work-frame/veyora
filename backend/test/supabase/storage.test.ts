/**
 * Against a real Supabase project, local or staging: npm run test:supabase
 * Needs SUPABASE_URL and SUPABASE_SECRET_KEY, and for the last test also
 * SUPABASE_PUBLISHABLE_KEY. Uses buckets of its own and leaves them empty.
 */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { AppError } from '../../src/lib/errors.ts';
import { cleanImage } from '../../src/modules/media/clean-image.ts';
import { createSupabaseImageCleaner, createSupabaseImageStorage, prepareImageBucket } from '../../src/modules/media/supabase-image-storage.ts';

const { SUPABASE_URL: url = '', SUPABASE_SECRET_KEY: secretKey = '', SUPABASE_PUBLISHABLE_KEY: publicKey = '' } = process.env;
if (!url || !secretKey) throw new Error('Set SUPABASE_URL and SUPABASE_SECRET_KEY.');
const settings = { url, secretKey, bucket: 'veyora-self-test' };
const storage = createSupabaseImageStorage(settings);
const cleaner = createSupabaseImageCleaner(settings);
const DAY = '2026-01-01';
const picture = async () => sharp({ create: { width: 40, height: 50, channels: 3, background: '#0a7d4f' } }).withExif({ IFD0: { Make: 'SecretPhone' } }).jpeg().toBuffer();
const upload = async () => {
  const image = await cleanImage(await picture());
  return { ...image, key: await storage.save(image.data, image.type) };
};
/** Past any cache in front of the storage. */
const fetchPublic = (key: string) => fetch(`${storage.url(key)}?t=${Date.now()}${Math.random()}`);

before(async () => {
  await prepareImageBucket(settings);
  assert.equal(await prepareImageBucket(settings), 'updated', 'it can be repeated');
});
after(async () => {
  for (const { key } of await cleaner.list()) await cleaner.remove(key, DAY);
  for (const { key, day } of await cleaner.listRemoved()) await cleaner.erase(key, day);
});

test('an uploaded image is public, unchanged, typed and cached', async () => {
  const { key, data } = await upload();
  assert.equal(await storage.exists(key), true);
  const res = await fetch(storage.url(key));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.match(res.headers.get('cache-control') ?? '', /max-age=31536000/);
  const body = Buffer.from(await res.arrayBuffer());
  assert.deepEqual(body, data);
  assert.ok(!body.includes('SecretPhone'));
  assert.equal(await storage.exists('00000000-0000-4000-8000-000000000000.png'), false);
});

test('a removed image is no longer public, can be restored, and can be erased', async () => {
  const { key } = await upload();
  assert.ok((await cleaner.list()).some((i) => i.key === key && Math.abs(Date.now() - i.createdAt.getTime()) < 10 * 60_000));
  await cleaner.remove(key, DAY);
  assert.equal(await storage.exists(key), false);
  assert.notEqual((await fetchPublic(key)).status, 200);
  assert.notEqual((await fetch(`${url}/storage/v1/object/public/${settings.bucket}-removed/${DAY}/${key}`)).status, 200, 'the second bucket is private');
  assert.ok((await cleaner.listRemoved()).some((r) => r.key === key && r.day === DAY));
  await cleaner.restore(key, DAY);
  assert.equal((await fetchPublic(key)).status, 200);
  await cleaner.remove(key, DAY);
  await cleaner.erase(key, DAY);
  assert.ok(!(await cleaner.listRemoved()).some((r) => r.key === key));
});

test('the bucket itself refuses other kinds of files and large ones', async () => {
  const send = (type: string, body: Uint8Array<ArrayBuffer>) =>
    fetch(`${url}/storage/v1/object/${settings.bucket}/self-test-${Math.random()}`, {
      method: 'POST', body, headers: { apikey: secretKey, ...(secretKey.startsWith('sb_') ? {} : { authorization: `Bearer ${secretKey}` }), 'content-type': type },
    });
  assert.ok(!(await send('text/html', new TextEncoder().encode('<script>'))).ok);
  assert.ok(!(await send('image/svg+xml', new TextEncoder().encode('<svg/>'))).ok);
  assert.ok(!(await send('image/png', new Uint8Array(6 * 1024 * 1024))).ok);
});

test('a wrong key fails safely, without revealing it', async () => {
  for (const wrong of ['sb_secret_wrong_0123456789abcdef', 'eyJhbGciOiJIUzI1NiJ9.wrong.key']) {
    const broken = createSupabaseImageStorage({ ...settings, secretKey: wrong });
    await assert.rejects(broken.save(await picture(), 'jpg'), (err) => err instanceof AppError && err.status === 503 && !`${err.message}${(err.cause as Error).message}`.includes(wrong));
  }
});

test('visitors can only look at an image they know the address of', { skip: publicKey ? false : 'SUPABASE_PUBLISHABLE_KEY is not set' }, async () => {
  const { key } = await upload();
  const auth = { apikey: publicKey, ...(publicKey.startsWith('sb_') ? {} : { authorization: `Bearer ${publicKey}` }) };
  const at = `${url}/storage/v1/object`;
  const added = await fetch(`${at}/${settings.bucket}/visitor.png`, { method: 'POST', headers: { ...auth, 'content-type': 'image/png' }, body: new Uint8Array([1]) });
  assert.ok(!added.ok, 'cannot add');
  const changed = await fetch(`${at}/${settings.bucket}/${key}`, { method: 'PUT', headers: { ...auth, 'content-type': 'image/png' }, body: new Uint8Array([1]) });
  assert.ok(!changed.ok, 'cannot replace');
  await fetch(`${at}/${settings.bucket}/${key}`, { method: 'DELETE', headers: auth });
  assert.equal(await storage.exists(key), true, 'cannot delete');
  const listed = await fetch(`${at}/list/${settings.bucket}`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: '{"prefix":""}' });
  assert.ok(!listed.ok || ((await listed.json()) as unknown[]).length === 0, 'cannot list');
});
