import { isDeepStrictEqual } from 'node:util';
import { sql } from 'kysely';
import type { z } from 'zod';
import { translateViolations } from '../../db/constraints.ts';
import { lockVariants } from '../../db/locks.ts';
import type { Database } from '../../db/pool.ts';
import type { ProductRow, VariantRow } from '../../db/schema.ts';
import { runTransaction } from '../../db/transaction.ts';
import { AppError } from '../../lib/errors.ts';
import { changeStock } from '../inventory/inventory.service.ts';
import type { ImageStorage } from '../media/image-storage.ts';
import type { createProductBody, replaceVariantsBody, updateProductBody } from './catalog.schemas.ts';
import { generateSku, slugFrom } from './slugs.ts';
import { assertNoDuplicates, assertOptionsMatch, assertPrices } from './variant-rules.ts';

type ImageInput = NonNullable<z.output<typeof updateProductBody>['images']>;

/** Races and clashes with other products surface here, whatever was checked first. */
const VIOLATIONS = {
  products_slug_key: { field: 'slug', message: 'Another product already uses this web address.' },
  product_variants_sku_key: { field: 'sku', message: 'Another product or variant already uses this SKU.' },
  product_variants_options_key: { field: 'variants', message: 'Two variants have the same options.' },
  product_variants_image_fkey: { field: 'variants', message: 'A variant can only use an image from its own product.' },
  products_category_id_fkey: { field: 'categoryId', message: 'Select a valid category.' },
};

const notFound = () => new AppError('NOT_FOUND', 'Product not found.');

export function createProductWriter(db: Database, storage: ImageStorage) {
  const inTransaction = <T>(run: (tx: Database) => Promise<T>) =>
    translateViolations(VIOLATIONS, () => runTransaction(db, run));

  /** Editing locks the product, so two edits of its variants cannot interleave. */
  async function lockProduct(tx: Database, id: string, seenVersion?: number): Promise<ProductRow> {
    const product = await tx.selectFrom('products').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
    if (!product) throw notFound();
    if (seenVersion !== undefined && product.version !== seenVersion) {
      throw new AppError('CONFLICT', 'Someone else has changed this product since you opened it. Reload the page to see the current version, then make your changes again.');
    }
    return product;
  }

  async function assertSellable(tx: Database, productId: string): Promise<void> {
    const active = await tx
      .selectFrom('product_variants')
      .select('id')
      .where('product_id', '=', productId)
      .where('is_active', '=', true)
      .executeTakeFirst();
    if (!active) throw new AppError('CONFLICT', 'A published product needs at least one active variant.');
  }

  async function replaceImages(tx: Database, productId: string, images: ImageInput): Promise<void> {
    const kept = images.flatMap((i) => (i.id ? [i.id] : []));
    const existing = await tx.selectFrom('product_images').select('id').where('product_id', '=', productId).execute();
    const known = new Set(existing.map((i) => i.id));
    if (new Set(kept).size !== kept.length || kept.some((id) => !known.has(id))) {
      throw new AppError('VALIDATION_ERROR', 'An image does not belong to this product.', { images: 'An image does not belong to this product.' });
    }
    const removed = [...known].filter((id) => !kept.includes(id));
    if (removed.length > 0) await tx.deleteFrom('product_images').where('id', 'in', removed).execute();

    for (const [index, image] of images.entries()) {
      if (image.id) {
        await tx.updateTable('product_images').set({ alt: image.alt, sort_order: index }).where('id', '=', image.id).execute();
        continue;
      }
      if (image.storageKey && !(await storage.exists(image.storageKey))) {
        throw new AppError('VALIDATION_ERROR', 'Upload the image before using it.', { images: 'Upload the image before using it.' });
      }
      await tx
        .insertInto('product_images')
        .values({ product_id: productId, url: image.url ?? null, storage_key: image.storageKey ?? null, alt: image.alt, sort_order: index })
        .execute();
    }
  }

  interface NewVariant {
    sku: string;
    options: Record<string, string>;
    priceKobo: number;
    compareAtPriceKobo: number | null;
    stockQty: number;
    lowStockThreshold: number;
    imageId: string | null;
    isActive: boolean;
    sortOrder: number;
  }

  async function insertVariant(tx: Database, productId: string, actorId: string, variant: NewVariant): Promise<void> {
    const { id } = await tx
      .insertInto('product_variants')
      .values({
        product_id: productId,
        sku: variant.sku,
        options: JSON.stringify(variant.options),
        price_kobo: variant.priceKobo,
        compare_at_price_kobo: variant.compareAtPriceKobo,
        low_stock_threshold: variant.lowStockThreshold,
        image_id: variant.imageId,
        is_active: variant.isActive,
        sort_order: variant.sortOrder,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    // Starts at 0 so that opening stock is recorded like any other change.
    if (variant.stockQty > 0) {
      await changeStock(tx, { variantId: id, actorId, kind: 'initial', reason: 'Opening stock', next: () => variant.stockQty });
    }
  }

  const hasHistory = async (tx: Database, variantIds: string[]): Promise<Set<string>> => {
    if (variantIds.length === 0) return new Set();
    const rows = await tx
      .selectFrom('inventory_movements')
      .select('variant_id')
      .distinct()
      .where('variant_id', 'in', variantIds)
      .execute();
    return new Set(rows.map((r) => r.variant_id));
  };

  return {
    async create(input: z.output<typeof createProductBody>, actorId: string): Promise<string> {
      const source = input.variants ?? [
        {
          options: {},
          sku: input.sku,
          priceKobo: input.priceKobo as number, // Guaranteed by createProductBody.
          compareAtPriceKobo: input.compareAtPriceKobo,
          stockQty: input.stockQty ?? 0,
          lowStockThreshold: input.lowStockThreshold ?? 5,
          isActive: true,
        },
      ];
      const variants = source.map((variant, index): NewVariant => {
        const compareAtPriceKobo = variant.compareAtPriceKobo ?? null;
        assertOptionsMatch(input.options, variant.options, index);
        assertPrices(variant.priceKobo, compareAtPriceKobo, input.variants ? index : null);
        return { ...variant, sku: variant.sku ?? generateSku(), compareAtPriceKobo, imageId: null, sortOrder: index };
      });
      assertNoDuplicates(variants);

      return inTransaction(async (tx) => {
        const { id } = await tx
          .insertInto('products')
          .values({
            category_id: input.categoryId,
            name: input.name,
            slug: input.slug ?? slugFrom(input.name),
            short_description: input.shortDescription ?? '',
            description: input.description ?? '',
            status: input.status ?? 'draft',
            is_featured: input.isFeatured ?? false,
            is_new: input.isNew ?? false,
            image_fit: input.imageFit ?? 'cover',
            options: JSON.stringify(input.options),
            specs: JSON.stringify(input.specs ?? []),
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        if (input.images) await replaceImages(tx, id, input.images);
        for (const variant of variants) await insertVariant(tx, id, actorId, variant);
        if (input.status === 'active') await assertSellable(tx, id);
        return id;
      });
    },

    async update(id: string, input: z.output<typeof updateProductBody>): Promise<void> {
      await inTransaction(async (tx) => {
        const product = await lockProduct(tx, id, input.version);
        // Removing an image also updates the variants that use it.
        const existing = await lockVariants(tx, { productId: id }, 'change');

        const { sku, priceKobo, compareAtPriceKobo, lowStockThreshold } = input;
        if ([sku, priceKobo, compareAtPriceKobo, lowStockThreshold].some((v) => v !== undefined)) {
          // Retired variants from when the product had options may still exist.
          const variant = existing.find((v) => Object.keys(v.options).length === 0);
          if (!variant || product.options.length > 0) {
            throw new AppError('VALIDATION_ERROR', 'This product has several variants. Edit their prices and SKUs individually.');
          }
          const price = priceKobo ?? variant.price_kobo;
          const compareAt = compareAtPriceKobo === undefined ? variant.compare_at_price_kobo : compareAtPriceKobo;
          assertPrices(price, compareAt, null);
          await tx
            .updateTable('product_variants')
            .set({
              sku: sku ?? variant.sku,
              price_kobo: price,
              compare_at_price_kobo: compareAt,
              low_stock_threshold: lowStockThreshold ?? variant.low_stock_threshold,
            })
            .where('id', '=', variant.id)
            .execute();
        }

        if (input.images) await replaceImages(tx, id, input.images);
        await tx
          .updateTable('products')
          .set({
            name: input.name ?? product.name,
            slug: input.slug ?? product.slug,
            category_id: input.categoryId ?? product.category_id,
            short_description: input.shortDescription ?? product.short_description,
            description: input.description ?? product.description,
            status: input.status ?? product.status,
            is_featured: input.isFeatured ?? product.is_featured,
            is_new: input.isNew ?? product.is_new,
            image_fit: input.imageFit ?? product.image_fit,
            specs: JSON.stringify(input.specs ?? product.specs),
          })
          .where('id', '=', id)
          .execute();
        if (input.status === 'active') await assertSellable(tx, id);
      });
    },

    /** Never changes the stock of an existing variant. */
    async replaceVariants(id: string, input: z.output<typeof replaceVariantsBody>, actorId: string): Promise<void> {
      await inTransaction(async (tx) => {
        const product = await lockProduct(tx, id, input.version);
        // Locked so that stock cannot arrive between checking for history and deleting.
        const locked = await lockVariants(tx, { productId: id }, 'change');
        const existing = new Map(locked.map((v) => [v.id, v]));
        // Allows SKUs and options to be swapped between variants in one save.
        await sql`SET CONSTRAINTS product_variants_sku_key, product_variants_options_key DEFERRED`.execute(tx);

        const updates: { variant: VariantRow; index: number }[] = [];
        const inserts: NewVariant[] = [];
        const kept = new Set<string>();

        input.variants.forEach((item, index) => {
          if (item.id === undefined) {
            const variant: NewVariant = {
              sku: item.sku ?? generateSku(),
              options: item.options ?? {},
              priceKobo: item.priceKobo as number, // Guaranteed by replaceVariantsBody.
              compareAtPriceKobo: item.compareAtPriceKobo ?? null,
              stockQty: item.stockQty ?? 0,
              lowStockThreshold: item.lowStockThreshold ?? 5,
              imageId: item.imageId ?? null,
              isActive: item.isActive ?? true,
              sortOrder: index,
            };
            assertOptionsMatch(input.options, variant.options, index);
            assertPrices(variant.priceKobo, variant.compareAtPriceKobo, index);
            inserts.push(variant);
            return;
          }
          const current = existing.get(item.id);
          if (!current || kept.has(item.id)) {
            const message = 'This variant does not belong to the product, or is listed twice.';
            throw new AppError('VALIDATION_ERROR', message, { [`variants.${index}.id`]: message });
          }
          kept.add(item.id);
          const variant: VariantRow = {
            ...current,
            options: item.options ?? current.options,
            sku: item.sku ?? current.sku,
            price_kobo: item.priceKobo ?? current.price_kobo,
            compare_at_price_kobo: item.compareAtPriceKobo === undefined ? current.compare_at_price_kobo : item.compareAtPriceKobo,
            low_stock_threshold: item.lowStockThreshold ?? current.low_stock_threshold,
            image_id: item.imageId === undefined ? current.image_id : item.imageId,
            is_active: item.isActive ?? current.is_active,
          };
          // A retired variant may keep options the product no longer offers.
          const optionsChanged = !isDeepStrictEqual(variant.options, current.options);
          if (variant.is_active || optionsChanged) assertOptionsMatch(input.options, variant.options, index);
          assertPrices(variant.price_kobo, variant.compare_at_price_kobo, index);
          updates.push({ variant, index });
        });

        const missing = [...existing.keys()].filter((variantId) => !kept.has(variantId));
        const withHistory = await hasHistory(tx, missing);
        const retired = missing.flatMap((variantId) => (withHistory.has(variantId) ? [existing.get(variantId) as VariantRow] : []));
        assertNoDuplicates([...updates.map((u) => u.variant), ...inserts]);
        assertNotRetired([...updates.map((u) => u.variant), ...inserts], retired);

        const deletable = missing.filter((variantId) => !withHistory.has(variantId));
        if (deletable.length > 0) await tx.deleteFrom('product_variants').where('id', 'in', deletable).execute();
        if (retired.length > 0) {
          await tx.updateTable('product_variants').set({ is_active: false }).where('id', 'in', retired.map((v) => v.id)).execute();
        }
        for (const { variant, index } of updates) {
          await tx
            .updateTable('product_variants')
            .set({
              options: JSON.stringify(variant.options),
              sku: variant.sku,
              price_kobo: variant.price_kobo,
              compare_at_price_kobo: variant.compare_at_price_kobo,
              low_stock_threshold: variant.low_stock_threshold,
              image_id: variant.image_id,
              is_active: variant.is_active,
              sort_order: index,
            })
            .where('id', '=', variant.id)
            .execute();
        }
        for (const variant of inserts) await insertVariant(tx, id, actorId, variant);

        await tx.updateTable('products').set({ options: JSON.stringify(input.options) }).where('id', '=', id).execute();
        if (product.status === 'active') await assertSellable(tx, id);
        await sql`SET CONSTRAINTS ALL IMMEDIATE`.execute(tx);
      });
    },

    /** Deletes a product that never held stock; otherwise archives it to keep its history. */
    async remove(id: string): Promise<'deleted' | 'archived'> {
      return inTransaction(async (tx) => {
        await lockProduct(tx, id);
        // Locking the variants too stops stock being added during the check.
        const variants = await lockVariants(tx, { productId: id }, 'change');
        if ((await hasHistory(tx, variants.map((v) => v.id))).size > 0) {
          await tx.updateTable('products').set({ status: 'archived' }).where('id', '=', id).execute();
          return 'archived';
        }
        await tx.deleteFrom('products').where('id', '=', id).execute();
        return 'deleted';
      });
    },
  };
}

/** A removed variant with history still owns its SKU and options, so say how to bring it back. */
function assertNotRetired(variants: { sku: string; options: Record<string, string> }[], retired: VariantRow[]): void {
  for (const old of retired) {
    const clash = variants.some((v) => {
      const keys = Object.keys(old.options);
      return (
        v.sku.toLowerCase() === old.sku.toLowerCase() ||
        (keys.length === Object.keys(v.options).length &&
          keys.every((k) => v.options[k]?.toLowerCase() === old.options[k]?.toLowerCase()))
      );
    });
    if (clash) {
      throw new AppError('CONFLICT', `${old.sku} already exists and has stock history. Include its id to keep it, instead of replacing it.`);
    }
  }
}
