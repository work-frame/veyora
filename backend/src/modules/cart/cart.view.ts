import { sql } from 'kysely';
import type { Database } from '../../db/pool.ts';
import type { ImageStorage } from '../media/image-storage.ts';
import type { CartResponse } from './cart.schemas.ts';

type Item = CartResponse['items'][number];

export function statusOf(row: { on_sale: boolean; available_qty: number; quantity: number }): Item['status'] {
  if (!row.on_sale) return 'unavailable';
  if (row.available_qty === 0) return 'out_of_stock';
  return row.available_qty < row.quantity ? 'insufficient_stock' : 'available';
}

/** The cart's lines with the catalogue as it is now, in the order they were added. */
export const loadCartLines = (db: Database, cartId: string) =>
  db
    .selectFrom('cart_items as i')
    .innerJoin('product_variants as v', 'v.id', 'i.variant_id')
    .innerJoin('products as p', 'p.id', 'v.product_id')
    .innerJoin('categories as c', 'c.id', 'p.category_id')
    .leftJoinLateral(
      (eb) =>
        eb
          .selectFrom('product_images as pi')
          .select(['pi.url', 'pi.storage_key', 'pi.alt'])
          .whereRef('pi.product_id', '=', 'p.id')
          // The variant's own image if it has one, otherwise the primary image.
          .orderBy(sql`pi.id IS NOT DISTINCT FROM v.image_id`, 'desc')
          .orderBy('pi.sort_order')
          .limit(1)
          .as('image'),
      (join) => join.onTrue(),
    )
    .select([
      'i.quantity', 'i.price_when_added_kobo', 'v.id', 'v.product_id', 'v.sku', 'v.options', 'v.price_kobo',
      'v.compare_at_price_kobo', 'v.available_qty', 'p.slug', 'p.name', 'c.name as category_name',
      'image.url', 'image.storage_key', 'image.alt',
      sql<boolean>`p.status = 'active' AND v.is_active`.as('on_sale'),
    ])
    .where('i.cart_id', '=', cartId)
    .orderBy('i.created_at')
    .orderBy('v.id')
    .execute();

export type CartLine = Awaited<ReturnType<typeof loadCartLines>>[number];

/** Everything except the quantity comes from the catalogue as it is now. */
export async function viewCart(
  db: Database,
  images: ImageStorage,
  cartId: string | null,
  canMergeGuestCart = false,
): Promise<CartResponse> {
  const rows = cartId ? await loadCartLines(db, cartId) : [];

  const items = rows.map((row): Item => {
    const status = statusOf(row);
    // Prices and stock of products no longer on sale are not customers' business.
    const price = row.on_sale ? row.price_kobo : null;
    return {
      id: row.id,
      variantId: row.id,
      productId: row.product_id,
      slug: row.slug,
      name: row.name,
      categoryName: row.category_name,
      sku: row.sku,
      options: row.options,
      imageUrl: row.storage_key ? images.url(row.storage_key) : row.url,
      imageAlt: row.alt || row.name,
      quantity: row.quantity,
      unitPriceKobo: price,
      compareAtPriceKobo: row.on_sale ? row.compare_at_price_kobo : null,
      lineTotalKobo: price === null ? null : price * row.quantity,
      stockQty: row.on_sale ? row.available_qty : 0,
      status,
      isAvailable: status === 'available',
      priceChanged: price !== null && price !== row.price_when_added_kobo,
      priceWhenAddedKobo: row.price_when_added_kobo,
    };
  });

  return {
    items,
    itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
    subtotalKobo: items.reduce((sum, item) => sum + (item.isAvailable ? (item.lineTotalKobo ?? 0) : 0), 0),
    hasUnavailableItems: items.some((item) => !item.isAvailable),
    canMergeGuestCart,
  };
}
