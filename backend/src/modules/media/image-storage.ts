import { randomUUID } from 'node:crypto';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export type ImageType = 'jpg' | 'png' | 'webp';

/**
 * Where uploaded images live. Replace this with an object-storage version
 * without touching the catalogue: the database stores only the key.
 */
export interface ImageStorage {
  save(data: Buffer, type: ImageType): Promise<string>;
  exists(key: string): Promise<boolean>;
  url(key: string): string;
}

export const STORAGE_KEY = /^[0-9a-f-]{36}\.(jpg|png|webp)$/;

/** Reads the type from the content, because names and headers can lie. */
export function detectImageType(data: Buffer): ImageType | null {
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg';
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

export function createDiskImageStorage(directory: string, publicOrigin: string): ImageStorage {
  const root = resolve(directory);
  return {
    async save(data, type) {
      const key = `${randomUUID()}.${type}`;
      await mkdir(root, { recursive: true });
      await writeFile(join(root, key), data, { flag: 'wx' });
      return key;
    },
    async exists(key) {
      if (!STORAGE_KEY.test(key)) return false;
      return access(join(root, key)).then(() => true, () => false);
    },
    url: (key) => `${publicOrigin}/media/${key}`,
  };
}
