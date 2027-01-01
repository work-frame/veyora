import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import { AppError } from '../../src/lib/errors.ts';
import { STORAGE_KEY } from '../../src/modules/media/image-storage.ts';
import { createSupabaseImageStorage, prepareImageBucket } from '../../src/modules/media/supabase-image-storage.ts';

const SECRET = 'sb_secret_0123456789abcdef';

async function fakeSupabase(t: TestContext, answer: (req: IncomingMessage) => number) {
  const seen: { line: string; headers: IncomingMessage['headers']; body: Buffer }[] = [];
  const server = createServer(async (req, res) => {
    const body = Buffer.concat(await req.toArray());
    seen.push({ line: `${req.method} ${req.url}`, headers: req.headers, body });
    res.writeHead(answer(req)).end(req.method === 'HEAD' ? undefined : '{"message":"reason"}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { seen, url, storage: (secretKey = SECRET) => createSupabaseImageStorage({ url, secretKey, bucket: 'pics' }) };
}

test('an upload gets a random name, its real type and a long cache life', async (t) => {
  const { seen, url, storage } = await fakeSupabase(t, () => 200);
  const key = await storage().save(Buffer.from('image'), 'jpg');
  assert.match(key, STORAGE_KEY);
  assert.equal(seen[0]?.line, `POST /storage/v1/object/pics/${key}`);
  assert.deepEqual(seen[0]?.body, Buffer.from('image'));
  const { apikey, authorization, 'content-type': type, 'cache-control': cache } = seen[0]?.headers ?? {};
  assert.deepEqual({ apikey, authorization, type, cache }, { apikey: SECRET, authorization: undefined, type: 'image/jpeg', cache: 'max-age=31536000' });
  assert.equal(storage().url(key), `${url}/storage/v1/object/public/pics/${key}`);

  await storage('eyJ.older.service-role-key').save(Buffer.from('x'), 'png');
  assert.equal(seen[1]?.headers.authorization, 'Bearer eyJ.older.service-role-key');
});

test('only our own names are looked up, and an outage is not a missing image', async (t) => {
  let status = 200;
  const { seen, storage } = await fakeSupabase(t, () => status);
  const key = '00000000-0000-4000-8000-000000000000.png';
  assert.equal(await storage().exists('../secrets.png'), false);
  assert.equal(seen.length, 0);
  assert.equal(await storage().exists(key), true);
  for (status of [400, 404]) assert.equal(await storage().exists(key), false);
  for (status of [401, 403, 500]) await assert.rejects(storage().exists(key), (err) => err instanceof AppError && err.status === 503);
});

test('a refused upload or an unreachable service fails without revealing the key or reason', async (t) => {
  const { storage } = await fakeSupabase(t, () => 403);
  const safe = (err: unknown) => {
    assert.ok(err instanceof AppError && err.status === 503);
    assert.ok(!err.message.includes('reason') && !String((err.cause as Error).stack).includes(SECRET));
    return true;
  };
  await assert.rejects(storage().save(Buffer.from('x'), 'png'), safe);
  await assert.rejects(createSupabaseImageStorage({ url: 'http://127.0.0.1:1', secretKey: SECRET, bucket: 'pics' }).save(Buffer.from('x'), 'png'), safe);
});

test('the bucket is created once and corrected afterwards', async (t) => {
  let exists = false;
  const { seen, url } = await fakeSupabase(t, (req) => (req.method === 'GET' && !exists ? 404 : 200));
  const settings = { url, secretKey: SECRET, bucket: 'pics' };
  assert.equal(await prepareImageBucket(settings), 'created');
  exists = true;
  assert.equal(await prepareImageBucket(settings), 'updated');
  const buckets = ['pics-removed', 'pics'];
  assert.deepEqual(seen.map((s) => s.line), [
    ...buckets.flatMap((b) => [`GET /storage/v1/bucket/${b}`, 'POST /storage/v1/bucket']), ...buckets.flatMap((b) => [`GET /storage/v1/bucket/${b}`, `PUT /storage/v1/bucket/${b}`]),
  ]);
  const created = seen.filter((s) => s.line.startsWith('POST')).map((s) => JSON.parse(String(s.body)));
  assert.deepEqual(created.map((b) => [b.id, b.public]), [['pics-removed', false], ['pics', true]], 'removed images are private');
  assert.deepEqual(created[1].allowed_mime_types, ['image/jpeg', 'image/png', 'image/webp']);
});

test('a backup reads files with the key, and puts them back under their old name', async (t) => {
  let status = 200;
  const { seen, storage } = await fakeSupabase(t, () => status);
  const key = '00000000-0000-4000-8000-000000000000.webp';
  assert.ok(await storage().read(key));
  await storage().putBack(key, Buffer.from('image'));
  assert.deepEqual(seen.map((s) => s.line), [`GET /storage/v1/object/pics/${key}`, `POST /storage/v1/object/pics/${key}`]);
  assert.equal(seen[1]?.headers['content-type'], 'image/webp');
  status = 404;
  assert.equal(await storage().read(key), null);
  status = 500;
  await assert.rejects(storage().read(key), (err) => err instanceof AppError && err.status === 503);
});
