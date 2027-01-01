/**
 * Loads the frontend's sample catalogue into an empty development database.
 * The products are fictional, so this refuses to run in production.
 */
import { parseEnv } from '../config/env.ts';
import { createDatabase } from '../db/pool.ts';
import { AppError } from '../lib/errors.ts';
import { createLogger } from '../lib/logger.ts';
import { saveSampleCatalogue } from './sample-catalogue.ts';
import { createImageStorage } from '../modules/media/create-image-storage.ts';

const env = parseEnv(process.env);
const db = createDatabase(env, createLogger(env));
try {
  if (env.NODE_ENV === 'production') throw new AppError('FORBIDDEN', 'Sample products must not be loaded in production.');
  const admin = await db.selectFrom('users').select('id').where('role', '=', 'admin').executeTakeFirst();
  if (!admin) throw new AppError('CONFLICT', 'Create an admin first (npm run admin:create): opening stock is recorded under their name.');
  if (await db.selectFrom('categories').select('id').executeTakeFirst()) {
    throw new AppError('CONFLICT', 'The catalogue is not empty, so nothing was loaded.');
  }

  const sample = await saveSampleCatalogue(db, createImageStorage(env), admin.id);
  console.log(`Loaded ${sample.categories.length} categories and ${sample.products.length} sample products.`);
} catch (err) {
  if (!(err instanceof AppError)) throw err;
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
