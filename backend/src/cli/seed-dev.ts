/**
 * Loads the frontend's sample catalogue into an empty development database.
 * The products are fictional, so this refuses to run in production.
 */
import { parseEnv } from '../config/env.ts';
import { createDatabase } from '../db/pool.ts';
import { parseInput } from '../http/validate.ts';
import { AppError } from '../lib/errors.ts';
import { createLogger } from '../lib/logger.ts';
import { createCategoryBody, createProductBody } from '../modules/catalog/catalog.schemas.ts';
import { createCategoryService } from '../modules/catalog/categories.service.ts';
import { loadSampleCatalogue, toProductInput } from './sample-catalogue.ts';
import { createProductWriter } from '../modules/catalog/product-writer.ts';
import { createDiskImageStorage } from '../modules/media/image-storage.ts';

const env = parseEnv(process.env);
const db = createDatabase(env, createLogger(env));
try {
  if (env.NODE_ENV === 'production') throw new AppError('FORBIDDEN', 'Sample products must not be loaded in production.');
  const admin = await db.selectFrom('users').select('id').where('role', '=', 'admin').executeTakeFirst();
  if (!admin) throw new AppError('CONFLICT', 'Create an admin first (npm run admin:create): opening stock is recorded under their name.');
  if (await db.selectFrom('categories').select('id').executeTakeFirst()) {
    throw new AppError('CONFLICT', 'The catalogue is not empty, so nothing was loaded.');
  }

  const sample = await loadSampleCatalogue();
  const categories = createCategoryService(db);
  const products = createProductWriter(db, createDiskImageStorage(env.UPLOAD_DIR, env.PUBLIC_ORIGIN));
  const categoryIds = new Map<string, string>();
  for (const { id, name, slug, description, imageUrl, sortOrder, isActive } of sample.categories) {
    const input = parseInput(createCategoryBody, { name, slug, description, imageUrl, sortOrder, isActive });
    categoryIds.set(id, (await categories.create(input)).id);
  }
  for (const product of sample.products) {
    const input = parseInput(createProductBody, toProductInput(product, categoryIds.get(product.categoryId) ?? ''));
    const id = await products.create(input, admin.id);
    await db.updateTable('products').set({ created_at: new Date(product.createdAt) }).where('id', '=', id).execute();
  }
  console.log(`Loaded ${sample.categories.length} categories and ${sample.products.length} sample products.`);
} catch (err) {
  if (!(err instanceof AppError)) throw err;
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
