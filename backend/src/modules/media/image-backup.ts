import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Database } from '../../db/pool.ts';
import { detectImageType, STORAGE_KEY, type ImageStorage } from './image-storage.ts';
import { usedImages } from './unused-images.ts';

export interface ImageBackupReport {
  /** Images that products, categories and orders use. */
  used: number;
  saved: number;
  /** Used, but gone from the storage: only an earlier backup can bring them back. */
  missing: string[];
}

const isImage = (key: string, data: Buffer) => detectImageType(data) === key.split('.')[1];

/** Saves what the folder lacks. Names are never reused and files never change, so nothing is fetched twice or deleted. */
export async function backUpImages(db: Database, images: ImageStorage, folder: string): Promise<ImageBackupReport> {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const have = new Set(await readdir(folder));
  const used = [...(await usedImages(db))].filter((key) => STORAGE_KEY.test(key)).sort();
  const report: ImageBackupReport = { used: used.length, saved: 0, missing: [] };
  for (const key of used) {
    if (have.has(key)) continue;
    const data = await images.read(key);
    if (!data || !isImage(key, data)) {
      report.missing.push(key);
      continue;
    }
    // Under a temporary name, so that an interrupted download is never mistaken for a good one.
    await writeFile(join(folder, `${key}.part`), data, { mode: 0o600 });
    await rename(join(folder, `${key}.part`), join(folder, key));
    report.saved += 1;
  }
  return report;
}

/** Puts back images that the database uses and the storage lacks. Replaces and deletes nothing. */
export async function restoreImages(db: Database, images: ImageStorage, folder: string): Promise<ImageBackupReport> {
  const have = new Set(await readdir(folder));
  const used = [...(await usedImages(db))].filter((key) => STORAGE_KEY.test(key)).sort();
  const report: ImageBackupReport = { used: used.length, saved: 0, missing: [] };
  for (const key of used) {
    if (await images.exists(key)) continue;
    const data = have.has(key) ? await readFile(join(folder, key)) : null;
    if (!data || !isImage(key, data)) {
      report.missing.push(key);
      continue;
    }
    await images.putBack(key, data);
    report.saved += 1;
  }
  return report;
}
