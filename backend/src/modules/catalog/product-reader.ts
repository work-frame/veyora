import { sql } from 'kysely';
import type { z } from 'zod';
import type { Database } from '../../db/pool.ts';
import type { ProductImageRow, ProductRow, VariantRow } from '../../db/schema.ts';
import { containsPattern, paginate, type Page } from '../../lib/pagination.ts';
import type { ImageStorage } from '../media/image-storage.ts';
import type { adminProductsQuery, ProductResponse, productsQuery } from './catalog.schemas.ts';

type Audience = 'customer' | 'admin';
type ProductWithCategory = ProductRow & { category_name: string; category_slug: string };

function toResponse(
  product: ProductWithCategory,
  images: ProductImageRow[],
  allVariants: VariantRow[],
  audience: Audience,
  storage: ImageStorage,
): ProductResponse {
  const active = allVariants.filter((v) => v.is_active);
  const variants = audience === 'admin' ? allVariants : active;
  // Product-level price and SKU describe the cheapest variant on sale.
  const sellable = active.length > 0 ? active : allVariants;
  const lead = sellable.reduce((best, v) => (v.price_kobo < best.price_kobo ? v : best));
  // Customers are not offered values that no variant on sale has.
  const options =
    audience === 'admin'
      ? product.options
      : product.options.map((o) => ({ name: o.name, values: o.values.filter((value) => active.some((v) => v.options[o.name] === value)) }));

  return {
    id: product.id,
    sku: lead.sku,
    name: product.name,
    slug: product.slug,
    shortDescription: product.short_description,
    description: product.description,
    categoryId: product.category_id,
    categoryName: product.category_name,
    categorySlug: product.category_slug,
    priceKobo: lead.price_kobo,
    compareAtPriceKobo: lead.compare_at_price_kobo,
    stockQty: sellable.reduce((sum, v) => sum + v.available_qty, 0),
    lowStockThreshold: Math.max(...sellable.map((v) => v.low_stock_threshold)),
    status: product.status,
    isFeatured: product.is_featured,
    isNew: product.is_new,
    imageFit: product.image_fit,
    images: images.map((image, index) => ({
      id: image.id,
      url: image.storage_key ? storage.url(image.storage_key) : (image.url ?? ''),
      alt: image.alt,
      isPrimary: index === 0,
      sortOrder: index + 1,
    })),
    specs: product.specs,
    createdAt: product.created_at.toISOString(),
    updatedAt: product.updated_at.toISOString(),
    priceVaries: sellable.some((v) => v.price_kobo !== lead.price_kobo),
    options,
    variants: variants.map((v) => ({
      id: v.id,
      sku: v.sku,
      options: v.options,
      priceKobo: v.price_kobo,
      compareAtPriceKobo: v.compare_at_price_kobo,
      stockQty: v.available_qty,
      lowStockThreshold: v.low_stock_threshold,
      imageId: v.image_id,
      isActive: v.is_active,
    })),
    ...(audience === 'admin' ? { version: product.version } : {}),
  };
}

export function createProductReader(db: Database, storage: ImageStorage) {
  async function assemble(products: ProductWithCategory[], audience: Audience): Promise<ProductResponse[]> {
    if (products.length === 0) return [];
    const ids = products.map((p) => p.id);
    const [images, variants] = await Promise.all([
      db.selectFrom('product_images').selectAll().where('product_id', 'in', ids).orderBy('sort_order').execute(),
      db.selectFrom('product_variants').selectAll().where('product_id', 'in', ids).orderBy('sort_order').orderBy('id').execute(),
    ]);
    const imagesOf = Map.groupBy(images, (i) => i.product_id);
    const variantsOf = Map.groupBy(variants, (v) => v.product_id);
    return products.flatMap((p) => {
      const own = variantsOf.get(p.id) ?? [];
      const visible = audience === 'admin' ? own.length > 0 : own.some((v) => v.is_active);
      return visible ? [toResponse(p, imagesOf.get(p.id) ?? [], own, audience, storage)] : [];
    });
  }

  const all = () => db.selectFrom('products as p').innerJoin('categories as c', 'c.id', 'p.category_id');

  /** The one definition of what customers may see. */
  const onSale = () =>
    all()
      .where('p.status', '=', 'active')
      .where((eb) =>
        eb.exists(
          eb.selectFrom('product_variants as v').select('v.id').whereRef('v.product_id', '=', 'p.id').where('v.is_active', '=', true),
        ),
      );

  type Query = ReturnType<typeof all>;
  const withCategory = (query: Query) => query.selectAll('p').select(['c.name as category_name', 'c.slug as category_slug']);
  const count = async (query: Query) => (await query.select(sql<number>`count(*)`.as('n')).executeTakeFirstOrThrow()).n;

  function matchingText(query: Query, search: string, audience: Audience): Query {
    if (!search) return query;
    const pattern = containsPattern(search);
    return query.where((eb) => {
      const variant = eb
        .selectFrom('product_variants as v')
        .select('v.id')
        .whereRef('v.product_id', '=', 'p.id')
        .where(sql`v.sku::text`, 'ilike', pattern);
      return eb.or([
        eb('p.name', 'ilike', pattern),
        eb('c.name', 'ilike', pattern),
        eb('p.short_description', 'ilike', pattern),
        // Hidden SKUs must not be discoverable by searching for them.
        eb.exists(audience === 'admin' ? variant : variant.where('v.is_active', '=', true)),
      ]);
    });
  }

  const lowestPrice = sql<number>`(SELECT min(v.price_kobo) FROM product_variants v WHERE v.product_id = p.id AND v.is_active)`;

  return {
    async listOnSale(query: z.output<typeof productsQuery>): Promise<Page<ProductResponse>> {
      let matching = matchingText(onSale(), query.search, 'customer');
      if (query.categorySlug) matching = matching.where('c.slug', '=', query.categorySlug);
      if (query.featured) matching = matching.where('p.is_featured', '=', true);
      if (query.isNew) matching = matching.where('p.is_new', '=', true);
      const { minPriceKobo: min, maxPriceKobo: max, inStockOnly } = query;
      if (min !== undefined || max !== undefined || inStockOnly) {
        // One variant must satisfy all of these together: a sold-out cheap size
        // does not make a product "in stock under ₦5,000".
        matching = matching.where((eb) => {
          let variant = eb
            .selectFrom('product_variants as v')
            .select('v.id')
            .whereRef('v.product_id', '=', 'p.id')
            .where('v.is_active', '=', true);
          if (min !== undefined) variant = variant.where('v.price_kobo', '>=', min);
          if (max !== undefined) variant = variant.where('v.price_kobo', '<=', max);
          if (inStockOnly) variant = variant.where('v.available_qty', '>', 0);
          return eb.exists(variant);
        });
      }

      const page = await paginate(query, () => count(matching), (limit, offset) => {
        let rows = withCategory(matching);
        if (query.sort === 'price_asc') rows = rows.orderBy(lowestPrice, 'asc');
        else if (query.sort === 'price_desc') rows = rows.orderBy(lowestPrice, 'desc');
        else if (query.sort === 'name_asc') rows = rows.orderBy('p.name');
        else if (query.sort === 'featured') rows = rows.orderBy('p.is_featured', 'desc');
        return rows.orderBy('p.created_at', 'desc').orderBy('p.id').limit(limit).offset(offset).execute();
      });
      return { ...page, items: await assemble(page.items, 'customer') };
    },

    async findOnSale(slug: string): Promise<ProductResponse | null> {
      const rows = await withCategory(onSale()).where('p.slug', '=', slug).execute();
      return (await assemble(rows, 'customer'))[0] ?? null;
    },

    /** Same category first, then newest from elsewhere. Null if the product is not on sale. */
    async listRelated(id: string, limit: number): Promise<ProductResponse[] | null> {
      const product = await onSale().select('p.category_id').where('p.id', '=', id).executeTakeFirst();
      if (!product) return null;
      const rows = await withCategory(onSale())
        .where('p.id', '<>', id)
        .orderBy((eb) => eb('p.category_id', '=', product.category_id), 'desc')
        .orderBy('p.created_at', 'desc')
        .orderBy('p.id')
        .limit(limit)
        .execute();
      return assemble(rows, 'customer');
    },

    async listForAdmin(query: z.output<typeof adminProductsQuery>): Promise<Page<ProductResponse>> {
      let matching = matchingText(all(), query.search, 'admin');
      if (query.categoryId) matching = matching.where('p.category_id', '=', query.categoryId);
      if (query.status) matching = matching.where('p.status', '=', query.status);
      if (query.stock) {
        // Every product falls into exactly one group.
        const any = (condition: string) =>
          sql<boolean>`EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.is_active AND ${sql.raw(condition)})`;
        const inStock = any('v.available_qty > 0');
        const low = any('v.available_qty <= v.low_stock_threshold');
        if (query.stock === 'out_of_stock') matching = matching.where(sql<boolean>`NOT ${inStock}`);
        if (query.stock === 'low_stock') matching = matching.where(sql<boolean>`${inStock} AND ${low}`);
        if (query.stock === 'in_stock') matching = matching.where(sql<boolean>`${inStock} AND NOT ${low}`);
      }
      const page = await paginate(query, () => count(matching), (limit, offset) =>
        withCategory(matching).orderBy('p.updated_at', 'desc').orderBy('p.id').limit(limit).offset(offset).execute());
      return { ...page, items: await assemble(page.items, 'admin') };
    },

    async findForAdmin(id: string): Promise<ProductResponse | null> {
      const rows = await withCategory(all()).where('p.id', '=', id).execute();
      return (await assemble(rows, 'admin'))[0] ?? null;
    },
  };
}
