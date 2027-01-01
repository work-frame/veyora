import { randomUUID } from 'node:crypto';
import { access, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export type ImageType = 'jpg' | 'png' | 'webp';

/**
 * Where uploaded images live. Replace this with an object-storage version
 * without touching the catalogue: the database stores only the key.
 */
export interface ImageStorage {
  save(data: Buffer, type: ImageType): Promise<string>;
  exists(key: string): Promise<boolean>;
  /** For backups: the file, or null if it is missing, and putting one back under its old name. */
  read(key: string): Promise<Buffer | null>;
  putBack(key: string, data: Buffer): Promise<void>;
  url(key: string): string;
}

/**
 * Only for cleaning up (unused-images.ts). A removed image can be brought back
 * until it is erased. `day` is when it was removed, as 2026-12-31.
 */
export interface ImageCleaner {
  list(): Promise<{ key: string; createdAt: Date }[]>;
  remove(key: string, day: string): Promise<void>;
  restore(key: string, day: string): Promise<void>;
  listRemoved(): Promise<{ key: string; day: string }[]>;
  erase(key: string, day: string): Promise<void>;
}

export const STORAGE_KEY = /^[0-9a-f-]{36}\.(jpg|png|webp)$/;

/** Reads the type from the content, because names and headers can lie. */
export function detectImageType(data: Buffer): ImageType | null {
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg';
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Removed files go to a folder beside the uploads, so they are no longer served. */
export function createDiskImageCleaner(directory: string): ImageCleaner {
  const root = resolve(directory);
  const removed = `${root}-removed`;
  const names = (path: string) => readdir(path).catch((err: NodeJS.ErrnoException) => (err.code === 'ENOENT' ? [] : Promise.reject(err)));
  return {
    async list() {
      const keys = (await names(root)).filter((name) => STORAGE_KEY.test(name));
      return Promise.all(keys.map(async (key) => ({ key, createdAt: (await stat(join(root, key))).mtime })));
    },
    async remove(key, day) {
      await mkdir(join(removed, day), { recursive: true });
      await rename(join(root, key), join(removed, day, key));
    },
    restore: (key, day) => rename(join(removed, day, key), join(root, key)),
    async listRemoved() {
      const days = (await names(removed)).filter((day) => DAY.test(day));
      return (await Promise.all(days.map(async (day) => (await names(join(removed, day))).filter((key) => STORAGE_KEY.test(key)).map((key) => ({ key, day }))))).flat();
    },
    erase: (key, day) => rm(join(removed, day, key)),
  };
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
    read: (key) => readFile(join(root, key)).catch((err: NodeJS.ErrnoException) => (err.code === 'ENOENT' ? null : Promise.reject(err))),
    async putBack(key, data) {
      await mkdir(root, { recursive: true });
      await writeFile(join(root, key), data, { flag: 'wx' });
    },
    url: (key) => `${publicOrigin}/media/${key}`,
  };
}
