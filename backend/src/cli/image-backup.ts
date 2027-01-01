/**
 * Saves the product images that the database uses into a folder, which a database backup does not include:
 *
 *   npm run storage:backup -- --folder <folder outside the repository>
 *   npm run storage:backup -- --folder <folder> --restore     puts back what the storage lacks
 */
import { parseArgs } from 'node:util';
import { parseEnv } from '../config/env.ts';
import { createDatabase } from '../db/pool.ts';
import { AppError } from '../lib/errors.ts';
import { createLogger } from '../lib/logger.ts';
import { createImageStorage } from '../modules/media/create-image-storage.ts';
import { backUpImages, restoreImages } from '../modules/media/image-backup.ts';

const env = parseEnv(process.env);
const db = createDatabase(env, createLogger(env));
try {
  const { values } = parseArgs({ options: { folder: { type: 'string' }, restore: { type: 'boolean', default: false } } });
  if (!values.folder) throw new AppError('VALIDATION_ERROR', '--folder is required.');
  const report = await (values.restore ? restoreImages : backUpImages)(db, createImageStorage(env), values.folder);
  console.log(`${report.used} images in use, ${report.saved} ${values.restore ? 'put back' : 'newly saved'}, ${report.missing.length} missing.`);
  for (const key of report.missing) console.error(`  missing: ${key}`);
  if (report.missing.length > 0) process.exitCode = 1;
} catch (err) {
  if (!(err instanceof AppError)) throw err;
  console.error(err.cause instanceof Error ? err.cause.message : err.message);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
