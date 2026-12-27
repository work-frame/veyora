import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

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
