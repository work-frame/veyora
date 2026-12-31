/**
 * Creates the public bucket for product images in Supabase Storage, or corrects
 * its settings. Needs SUPABASE_URL and SUPABASE_SECRET_KEY. Safe to repeat.
 */
import { parseEnv } from '../config/env.ts';
import { AppError } from '../lib/errors.ts';
import { supabaseSettings } from '../modules/media/create-image-storage.ts';
import { prepareImageBucket } from '../modules/media/supabase-image-storage.ts';

try {
  const settings = supabaseSettings(parseEnv(process.env));
  if (!settings) throw new AppError('VALIDATION_ERROR', 'SUPABASE_URL and SUPABASE_SECRET_KEY are not set.');
  console.log(`Bucket "${settings.bucket}" ${await prepareImageBucket(settings)}.`);
} catch (err) {
  if (!(err instanceof AppError)) throw err;
  console.error(err.cause instanceof Error ? err.cause.message : err.message);
  process.exitCode = 1;
}
