import type { Env } from '../../config/env.ts';
import { createDiskImageCleaner, createDiskImageStorage, type ImageCleaner, type ImageStorage } from './image-storage.ts';
import { createSupabaseImageCleaner, createSupabaseImageStorage, type SupabaseStorageSettings } from './supabase-image-storage.ts';

type StorageEnv = Pick<Env, 'SUPABASE_URL' | 'SUPABASE_SECRET_KEY' | 'SUPABASE_IMAGE_BUCKET' | 'UPLOAD_DIR' | 'PUBLIC_ORIGIN'>;

export function supabaseSettings(env: StorageEnv): SupabaseStorageSettings | null {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return null;
  return { url: env.SUPABASE_URL, secretKey: env.SUPABASE_SECRET_KEY, bucket: env.SUPABASE_IMAGE_BUCKET };
}

/** Supabase Storage if it is configured, otherwise UPLOAD_DIR. */
export function createImageStorage(env: StorageEnv): ImageStorage {
  const supabase = supabaseSettings(env);
  return supabase ? createSupabaseImageStorage(supabase) : createDiskImageStorage(env.UPLOAD_DIR, env.PUBLIC_ORIGIN);
}

export function createImageCleaner(env: StorageEnv): ImageCleaner {
  const supabase = supabaseSettings(env);
  return supabase ? createSupabaseImageCleaner(supabase) : createDiskImageCleaner(env.UPLOAD_DIR);
}
