import { z } from 'zod';
import { pageOf, pageQuery } from '../../lib/pagination.ts';
import { quantity } from '../inventory/inventory.schemas.ts';
import { STORAGE_KEY } from '../media/image-storage.ts';

const MAX_PRICE_KOBO = 100_000_000_000; // ₦1 billion

const flag = z.enum(['true', 'false']).transform((v) => v === 'true');
// Half of an emoji is valid JavaScript text, but PostgreSQL refuses it in jsonb.
const text = (max: number) =>
  z.string().trim().max(max, `Use ${max} characters or fewer.`).refine((v) => v.isWellFormed(), 'This contains a broken character.');
const name = (max: number) => z.string('Enter a name.').trim().min(2, 'Enter at least 2 characters.').max(max, `Use ${max} characters or fewer.`);
const slug = z
  .string()
  .trim()
  .max(200, 'Use 200 characters or fewer.')
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single hyphens.');
const httpsUrl = z.url({ protocol: /^https$/, error: 'Enter an https:// address.' }).max(2000);

const priceKobo = z
  .int('Enter the price in whole kobo.')
  .min(1, 'Enter a price above 0.')
  .max(MAX_PRICE_KOBO, 'This price is too high.');
const compareAtPriceKobo = priceKobo.nullable();
const sku = z
  .string()
  .trim()
  .toUpperCase()
  .max(64, 'Use 64 characters or fewer.')
  .regex(/^[A-Z0-9][A-Z0-9._-]*$/, 'Use letters, numbers, dots, hyphens and underscores.');

/** One spelling for text that looks the same, so "UK  8" cannot sit beside "UK 8". */
const optionLabel = z.string().trim().normalize('NFC').overwrite((v) => v.replace(/ +/g, ' ')).max(50, 'Use 50 characters or fewer.');
/** Option names and values, e.g. "Size" and "UK 10 / EU 44". */
const optionText = optionLabel
  .min(1, 'Enter a value.')
  .regex(/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,&/()+"'-]*$/u, 'Use letters, numbers and simple punctuation.');
const hasNoRepeats = (values: string[]) => new Set(values.map((v) => v.toLowerCase())).size === values.length;

const optionDefinitions = z
  .array(
    z.strictObject({
      name: optionText,
      values: z.array(optionText).min(1, 'Add at least one value.').max(50).refine(hasNoRepeats, 'Values must be different.'),
    }),
  )
  .max(5, 'Use 5 options or fewer.')
  .refine((options) => hasNoRepeats(options.map((o) => o.name)), 'Option names must be different.');
const optionValues = z.record(optionLabel, optionLabel);

const specs = z.array(z.strictObject({ label: text(80).min(1), value: text(300).min(1) })).max(50);

/** Array order is display order; the first image is the primary one. */
const images = z
  .array(
    z
      .strictObject({
        id: z.uuid().optional(),
        url: httpsUrl.optional(),
        storageKey: z.string().regex(STORAGE_KEY).optional(),
        alt: text(300).default(''),
      })
      .refine((i) => [i.id, i.url, i.storageKey].filter((v) => v !== undefined).length === 1, {
        message: 'Send exactly one of id, url or storageKey.',
      }),
  )
  .max(20, 'Use 20 images or fewer.');

const stockNotEditable = z.never('Change stock with a stock adjustment, so it is recorded.').optional();

/** What the administrator was looking at. If it has changed since, nothing is saved. Left out: no check. */
const version = z.int().min(1).optional();

const details = {
  name: name(200),
  slug: slug.optional(),
  shortDescription: text(300).optional(),
  description: text(10_000).optional(),
  categoryId: z.uuid('Select a category.'),
  status: z.enum(['draft', 'active', 'archived']).optional(),
  isFeatured: z.boolean().optional(),
  isNew: z.boolean().optional(),
  imageFit: z.enum(['cover', 'contain']).optional(),
  specs: specs.optional(),
  images: images.optional(),
};

const newVariant = z.strictObject({
  options: optionValues.default({}),
  sku: sku.optional(),
  priceKobo,
  compareAtPriceKobo: compareAtPriceKobo.optional(),
  stockQty: quantity.default(0),
  lowStockThreshold: quantity.default(5),
  isActive: z.boolean().default(true),
});

/** Either `variants`, or the simple fields for a product with no options. */
export const createProductBody = z
  .strictObject({
    ...details,
    options: optionDefinitions.default([]),
    variants: z.array(newVariant).min(1, 'Add at least one variant.').max(200).optional(),
    sku: sku.optional(),
    priceKobo: priceKobo.optional(),
    compareAtPriceKobo: compareAtPriceKobo.optional(),
    stockQty: quantity.optional(),
    lowStockThreshold: quantity.optional(),
  })
  .superRefine((v, ctx) => {
    const simple = ['sku', 'priceKobo', 'compareAtPriceKobo', 'stockQty', 'lowStockThreshold'] as const;
    if (v.variants) {
      for (const field of simple) {
        if (v[field] !== undefined) ctx.addIssue({ code: 'custom', path: [field], message: 'Set this on each variant.' });
      }
    } else if (v.options.length > 0) {
      ctx.addIssue({ code: 'custom', path: ['variants'], message: 'Add a variant for each combination you sell.' });
    } else if (v.priceKobo === undefined) {
      ctx.addIssue({ code: 'custom', path: ['priceKobo'], message: 'Enter a price.' });
    }
  });

/** SKU and price fields apply only to a product with a single default variant. */
export const updateProductBody = z.strictObject({
  ...details,
  name: details.name.optional(),
  categoryId: details.categoryId.optional(),
  sku: sku.optional(),
  priceKobo: priceKobo.optional(),
  compareAtPriceKobo: compareAtPriceKobo.optional(),
  lowStockThreshold: quantity.optional(),
  stockQty: stockNotEditable,
  version,
});

/** With an `id`, fields left out keep their value. Without one, it is a new variant. */
const variantEdit = z
  .strictObject({
    id: z.uuid().optional(),
    options: optionValues.optional(),
    sku: sku.optional(),
    priceKobo: priceKobo.optional(),
    compareAtPriceKobo: compareAtPriceKobo.optional(),
    stockQty: quantity.optional(),
    lowStockThreshold: quantity.optional(),
    imageId: z.uuid().nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.id !== undefined && v.stockQty !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['stockQty'], message: 'Change stock with a stock adjustment, so it is recorded.' });
    }
    if (v.id === undefined && v.priceKobo === undefined) {
      ctx.addIssue({ code: 'custom', path: ['priceKobo'], message: 'Enter a price.' });
    }
  });

/** The complete set of variants. Anything left out is removed. */
export const replaceVariantsBody = z.strictObject({
  options: optionDefinitions,
  variants: z.array(variantEdit).min(1, 'Add at least one variant.').max(200, 'Use 200 variants or fewer.'),
  version,
});

export const createCategoryBody = z.strictObject({
  name: name(80),
  slug: slug.optional(),
  description: text(500).default(''),
  imageUrl: httpsUrl.nullable().default(null),
  sortOrder: z.int().min(1).max(10_000).optional(),
  isActive: z.boolean().default(true),
});
export const updateCategoryBody = z.strictObject({
  name: name(80).optional(),
  slug: slug.optional(),
  description: text(500).optional(),
  imageUrl: httpsUrl.nullable().optional(),
  sortOrder: z.int().min(1).max(10_000).optional(),
  isActive: z.boolean().optional(),
  version,
});

const search = z.string().trim().max(200).default('');

/** Not z.coerce, which reads an empty value as 0 and would hide every product. */
const priceFilter = z.string().regex(/^\d{1,12}$/, 'Enter a whole number of kobo.').transform(Number);

export const productsQuery = z.strictObject({
  ...pageQuery,
  search,
  categorySlug: z.string().max(200).default(''),
  minPriceKobo: priceFilter.optional(),
  maxPriceKobo: priceFilter.optional(),
  inStockOnly: flag.default(false),
  featured: flag.default(false),
  isNew: flag.default(false),
  sort: z.enum(['featured', 'newest', 'price_asc', 'price_desc', 'name_asc']).default('featured'),
});

export const adminProductsQuery = z.strictObject({
  ...pageQuery,
  search,
  categoryId: z.uuid().optional(),
  status: z.enum(['draft', 'active', 'archived']).optional(),
  stock: z.enum(['in_stock', 'low_stock', 'out_of_stock']).optional(),
});

export const relatedQuery = z.strictObject({ limit: z.coerce.number().int().min(1).max(12).default(4) });

// ---- Responses ----

export const categoryResponse = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  description: z.string(),
  imageUrl: z.string().nullable(),
  sortOrder: z.int(),
  isActive: z.boolean(),
  productCount: z.int(),
  /** Only for administrators. */
  version: z.int().optional(),
});

const variantResponse = z.object({
  id: z.uuid(),
  sku: z.string(),
  options: z.record(z.string(), z.string()),
  priceKobo: z.int(),
  compareAtPriceKobo: z.int().nullable(),
  stockQty: z.int(),
  lowStockThreshold: z.int(),
  imageId: z.uuid().nullable(),
  isActive: z.boolean(),
});

/** The existing frontend product shape, plus the variant fields at the end. */
export const productResponse = z.object({
  id: z.uuid(),
  sku: z.string(),
  name: z.string(),
  slug: z.string(),
  shortDescription: z.string(),
  description: z.string(),
  categoryId: z.uuid(),
  categoryName: z.string(),
  categorySlug: z.string(),
  priceKobo: z.int(),
  compareAtPriceKobo: z.int().nullable(),
  stockQty: z.int(),
  lowStockThreshold: z.int(),
  status: z.enum(['draft', 'active', 'archived']),
  isFeatured: z.boolean(),
  isNew: z.boolean(),
  imageFit: z.enum(['cover', 'contain']),
  images: z.array(z.object({ id: z.uuid(), url: z.string(), alt: z.string(), isPrimary: z.boolean(), sortOrder: z.int() })),
  specs: z.array(z.object({ label: z.string(), value: z.string() })),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  priceVaries: z.boolean(),
  options: z.array(z.object({ name: z.string(), values: z.array(z.string()) })),
  variants: z.array(variantResponse),
  /** Only for administrators. */
  version: z.int().optional(),
});
export type ProductResponse = z.infer<typeof productResponse>;

export const productPageResponse = pageOf(productResponse);
export const deleteProductResponse = z.object({ outcome: z.enum(['deleted', 'archived']) });
