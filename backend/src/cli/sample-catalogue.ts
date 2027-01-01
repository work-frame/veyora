import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type { Database } from '../db/pool.ts';
import { parseInput } from '../http/validate.ts';
import { createCategoryBody, createProductBody } from '../modules/catalog/catalog.schemas.ts';
import { createCategoryService } from '../modules/catalog/categories.service.ts';
import { createProductWriter } from '../modules/catalog/product-writer.ts';
import type { ImageStorage } from '../modules/media/image-storage.ts';

export interface SampleCategory {
  id: string;
  name: string;
  slug: string;
  description: string;
  imageUrl: string;
  sortOrder: number;
  isActive: boolean;
}

export interface SampleProduct {
  id: string;
  categoryId: string;
  createdAt: string;
  images: { url: string; alt: string }[];
  [field: string]: unknown;
}

/** Reads the frontend's own fixtures, so there is one copy of the sample data. */
export async function loadSampleCatalogue(): Promise<{ categories: SampleCategory[]; products: SampleProduct[] }> {
  const mockDir = fileURLToPath(new URL('../../../js/mock/', import.meta.url));
  const { MOCK_CATEGORIES } = await import(join(mockDir, 'categories.mock.js'));
  const { MOCK_PRODUCTS } = await import(join(mockDir, 'products.mock.js'));
  return { categories: MOCK_CATEGORIES, products: MOCK_PRODUCTS };
}

const PRODUCT_FIELDS = [
  'name', 'slug', 'shortDescription', 'description', 'sku', 'priceKobo', 'compareAtPriceKobo', 'stockQty',
  'lowStockThreshold', 'status', 'isFeatured', 'isNew', 'imageFit', 'specs',
];

export function toProductInput(product: SampleProduct, categoryId: string): object {
  return {
    ...Object.fromEntries(PRODUCT_FIELDS.map((field) => [field, product[field]])),
    categoryId,
    images: product.images.map(({ url, alt }) => ({ url, alt })),
  };
}

/** Saves it through the same rules as an administrator's own products. For an empty catalogue. */
export async function saveSampleCatalogue(db: Database, images: ImageStorage, adminId: string): Promise<{ categories: SampleCategory[]; products: SampleProduct[]; categoryIds: Map<string, string> }> {
  const sample = await loadSampleCatalogue();
  const categories = createCategoryService(db);
  const products = createProductWriter(db, images);
  const categoryIds = new Map<string, string>(); // By the sample's own ID.
  for (const { id, name, slug, description, imageUrl, sortOrder, isActive } of sample.categories) {
    const input = parseInput(createCategoryBody, { name, slug, description, imageUrl, sortOrder, isActive });
    categoryIds.set(id, (await categories.create(input)).id);
  }
  for (const product of sample.products) {
    const input = parseInput(createProductBody, toProductInput(product, categoryIds.get(product.categoryId) ?? ''));
    const id = await products.create(input, adminId);
    await db.updateTable('products').set({ created_at: new Date(product.createdAt) }).where('id', '=', id).execute();
  }
  return { ...sample, categoryIds };
}
