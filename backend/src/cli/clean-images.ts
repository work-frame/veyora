/**
 * Lists uploaded images that nothing uses:
 *
 *   npm run storage:cleanup
 *   npm run storage:cleanup -- --apply      sets them aside for 30 days, then erases them
 */
import { parseArgs } from 'node:util';
import { parseEnv } from '../config/env.ts';
import { createDatabase } from '../db/pool.ts';
import { AppError } from '../lib/errors.ts';
import { createLogger } from '../lib/logger.ts';
import { createImageCleaner } from '../modules/media/create-image-storage.ts';
import { cleanUpImages } from '../modules/media/unused-images.ts';

const env = parseEnv(process.env);
const db = createDatabase(env, createLogger(env));
try {
  const { values } = parseArgs({ options: { apply: { type: 'boolean', default: false }, 'allow-many': { type: 'boolean', default: false } } });
  const report = await cleanUpImages(db, createImageCleaner(env), { apply: values.apply, allowMany: values['allow-many'] });
  console.log(`${report.stored} images stored, ${report.unused.length} unused for more than 7 days.`);
  for (const key of report.unused) console.log(`  ${key}`);
  if (values.apply) console.log(`Set aside: ${report.removed.length}. Kept, because they are used after all: ${report.restored.length}. Erased after 30 days: ${report.erased}.`);
  else if (report.unused.length > 0) console.log('Nothing was changed. Add --apply to set them aside.');
} catch (err) {
  if (!(err instanceof AppError)) throw err;
  console.error(err.cause instanceof Error ? err.cause.message : err.message);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
