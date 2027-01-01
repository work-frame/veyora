import { sql } from 'kysely';
import type { Database } from '../../db/pool.ts';
import { AppError } from '../../lib/errors.ts';
import type { ImageCleaner } from './image-storage.ts';

const DAY_MS = 24 * 60 * 60_000;
/** Protects images uploaded for a product that is not saved yet. */
const MIN_AGE_DAYS = 7;
/** Longer than the oldest backup in use, so that a restored database finds its images. */
const KEEP_REMOVED_DAYS = 30;
/** The server gives up a transaction after 10 to 15 seconds. */
const SETTLE_MS = 20_000;

/**
 * Every place that can name an uploaded image, by key or by address. A new column
 * must be added here; a test compares this list with the database.
 */
export const IMAGE_COLUMNS = {
  product_images: ['storage_key', 'url'],
  order_items: ['image_storage_key', 'image_url'],
  categories: ['image_url'],
} as const;

export async function usedImages(db: Database): Promise<Set<string>> {
  const columns = Object.entries(IMAGE_COLUMNS).flatMap(([table, names]) => names.map((name) => sql`SELECT ${sql.ref(name)} AS place FROM ${sql.table(table)} WHERE ${sql.ref(name)} IS NOT NULL`));
  const { rows } = await sql<{ key: string }>`
    SELECT DISTINCT found[1] AS key FROM (${sql.join(columns, sql` UNION ALL `)}) AS places, regexp_matches(place, '([0-9a-f-]{36}\\.(?:jpg|png|webp))', 'g') AS found`.execute(db);
  return new Set(rows.map((r) => r.key));
}

export interface CleanUpReport {
  stored: number;
  unused: string[];
  /** Removed now. Empty without `apply`. */
  removed: string[];
  /** In use after all: a product was saved at the same moment. */
  restored: string[];
  erased: number;
}

/**
 * Finds images that nothing uses. With `apply` it sets them aside, where they stay
 * for 30 days, and erases what was set aside before that. Without, it only reports.
 */
export async function cleanUpImages(
  db: Database, images: ImageCleaner, { apply, allowMany = false, now = new Date(), settleMs = SETTLE_MS }: { apply: boolean; allowMany?: boolean; now?: Date; settleMs?: number },
): Promise<CleanUpReport> {
  // Files first: an image uploaded and used in between is then not in the list.
  const stored = await images.list();
  const used = await usedImages(db);
  const old = stored.filter((image) => now.getTime() - image.createdAt.getTime() > MIN_AGE_DAYS * DAY_MS);
  const unused = old.filter((image) => !used.has(image.key)).map((image) => image.key);
  const report: CleanUpReport = { stored: stored.length, unused, removed: [], restored: [], erased: 0 };
  if (!apply) return report;

  // The likely cause is not a tidy shop but the wrong database, such as staging's with the real images.
  if (!allowMany && unused.length > 5 && unused.length > stored.length / 2) {
    throw new AppError('CONFLICT', `${unused.length} of ${stored.length} images look unused. Check that DATABASE_URL and the image storage belong together. If this is right, add --allow-many.`);
  }
  const day = now.toISOString().slice(0, 10);
  for (const key of unused) {
    await images.remove(key, day);
    report.removed.push(key);
  }
  if (report.removed.length > 0) {
    // Someone may have been saving a product with one of them.
    await new Promise((resolve) => setTimeout(resolve, settleMs));
    const usedNow = await usedImages(db);
    report.restored = report.removed.filter((key) => usedNow.has(key));
    for (const key of report.restored) await images.restore(key, day);
    report.removed = report.removed.filter((key) => !usedNow.has(key));
  }
  const stillUsed = await usedImages(db);
  for (const { key, day: removedOn } of await images.listRemoved()) {
    if (now.getTime() - Date.parse(removedOn) <= KEEP_REMOVED_DAYS * DAY_MS || stillUsed.has(key)) continue;
    await images.erase(key, removedOn);
    report.erased += 1;
  }
  return report;
}
