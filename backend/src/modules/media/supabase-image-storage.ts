import { randomUUID } from 'node:crypto';
import { AppError } from '../../lib/errors.ts';
import { STORAGE_KEY, type ImageCleaner, type ImageStorage, type ImageType } from './image-storage.ts';

const TIMEOUT_MS = 15_000;
const CONTENT_TYPE = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;
/** Uploads are at most 2 MB, but a PNG can grow a little when it is written again. */
const MAX_BYTES = 5 * 1024 * 1024;

export interface SupabaseStorageSettings {
  url: string;
  /** A server-side key. It bypasses every storage policy, so it never leaves this process. */
  secretKey: string;
  bucket: string;
}

const unavailable = (cause: unknown) =>
  new AppError('SERVICE_UNAVAILABLE', 'Images cannot be stored right now. Please try again.', undefined, { cause });

function createClient({ url, secretKey }: SupabaseStorageSettings) {
  // New keys (sb_secret_...) are not tokens and go in `apikey` only; the older service_role key is needed in both.
  const auth: Record<string, string> = { apikey: secretKey, ...(secretKey.startsWith('sb_') ? {} : { authorization: `Bearer ${secretKey}` }) };
  return async (method: string, path: string, body?: Buffer | object, headers: Record<string, string> = {}): Promise<Response> => {
    try {
      return await fetch(`${url}/storage/v1${path}`, {
        method,
        headers: { ...auth, ...(body && !Buffer.isBuffer(body) ? { 'content-type': 'application/json' } : {}), ...headers },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        ...(body ? { body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body) } : {}),
      });
    } catch (err) {
      throw unavailable(err);
    }
  };
}

/** The answer of the storage service, for the log. It never contains the key. */
const failure = async (what: string, res: Response) =>
  unavailable(new Error(`Supabase Storage: ${what} answered ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`));

/** Images are public, like the shop itself, and browsers load them directly from Supabase. Only this server can add them. */
export function createSupabaseImageStorage(settings: SupabaseStorageSettings): ImageStorage {
  const call = createClient(settings);
  const { url, bucket } = settings;
  const upload = async (key: string, data: Buffer, type: ImageType) => {
    const res = await call('POST', `/object/${bucket}/${key}`, data, {
      'content-type': CONTENT_TYPE[type],
      'cache-control': 'max-age=31536000', // Names are never reused.
    });
    if (!res.ok) throw await failure('upload', res);
  };
  return {
    async save(data, type) {
      const key = `${randomUUID()}.${type}`;
      await upload(key, data, type);
      return key;
    },
    async read(key) {
      const res = await call('GET', `/object/${bucket}/${key}`);
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      if (res.status === 400 || res.status === 404) return null; // As in exists().
      throw await failure('download', res);
    },
    putBack: (key, data) => upload(key, data, key.split('.')[1] as ImageType),
    async exists(key) {
      if (!STORAGE_KEY.test(key)) return false;
      const res = await call('HEAD', `/object/${bucket}/${key}`);
      if (res.ok) return true;
      // A missing file is reported as 400 or 404, depending on the version.
      if (res.status === 400 || res.status === 404) return false;
      throw await failure('lookup', res);
    },
    url: (key) => `${url}/storage/v1/object/public/${bucket}/${key}`,
  };
}

/** Removed images move to a second, private bucket. */
const removedBucket = (settings: SupabaseStorageSettings) => `${settings.bucket}-removed`;

export function createSupabaseImageCleaner(settings: SupabaseStorageSettings): ImageCleaner {
  const call = createClient(settings);
  const PAGE = 1000;
  /** Files have an ID, and folders none. */
  async function entries(bucket: string, prefix = ''): Promise<{ name: string; id: string | null; created_at: string | null }[]> {
    const found = [];
    for (let offset = 0; ; offset += PAGE) {
      const res = await call('POST', `/object/list/${bucket}`, { prefix, limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
      if (!res.ok) throw await failure('listing', res);
      const page = (await res.json()) as { name: string; id: string | null; created_at: string | null }[];
      found.push(...page);
      if (page.length < PAGE) return found;
    }
  }
  async function move(from: string, source: string, to: string, destination: string): Promise<void> {
    const res = await call('POST', '/object/move', { bucketId: from, sourceKey: source, destinationBucket: to, destinationKey: destination });
    if (!res.ok) throw await failure('move', res);
  }
  const removed = removedBucket(settings);
  return {
    list: async () =>
      (await entries(settings.bucket)).flatMap((e) => (e.id && e.created_at && STORAGE_KEY.test(e.name) ? [{ key: e.name, createdAt: new Date(e.created_at) }] : [])),
    remove: (key, day) => move(settings.bucket, key, removed, `${day}/${key}`),
    restore: (key, day) => move(removed, `${day}/${key}`, settings.bucket, key),
    async listRemoved() {
      const days = (await entries(removed)).filter((e) => !e.id && /^\d{4}-\d{2}-\d{2}$/.test(e.name)).map((e) => e.name);
      const all = [];
      for (const day of days) all.push(...(await entries(removed, day)).filter((e) => STORAGE_KEY.test(e.name)).map((e) => ({ key: e.name, day })));
      return all;
    },
    async erase(key, day) {
      const res = await call('DELETE', `/object/${removed}/${day}/${key}`);
      if (!res.ok) throw await failure('erasing', res);
    },
  };
}

/** Creates the buckets, or corrects the settings of existing ones. Safe to repeat. */
export async function prepareImageBucket(settings: SupabaseStorageSettings): Promise<'created' | 'updated'> {
  const call = createClient(settings);
  await prepareBucket(call, removedBucket(settings), false);
  return prepareBucket(call, settings.bucket, true);
}

async function prepareBucket(call: ReturnType<typeof createClient>, bucket: string, isPublic: boolean): Promise<'created' | 'updated'> {
  const rules = { public: isPublic, file_size_limit: MAX_BYTES, allowed_mime_types: Object.values(CONTENT_TYPE) };
  const existing = await call('GET', `/bucket/${bucket}`);
  if (existing.ok) {
    const res = await call('PUT', `/bucket/${bucket}`, rules);
    if (!res.ok) throw await failure('bucket update', res);
    return 'updated';
  }
  if (existing.status !== 400 && existing.status !== 404) throw await failure('bucket lookup', existing);
  const res = await call('POST', '/bucket', { id: bucket, name: bucket, ...rules });
  if (!res.ok) throw await failure('bucket creation', res);
  return 'created';
}
