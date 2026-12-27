import { z } from 'zod';

/** Together these keep every total an exact JavaScript number, even at the highest price. */
export const MAX_QUANTITY = 999;
export const MAX_LINES = 50;

const quantity = z
  .int('Enter a whole number.')
  .min(1, 'Enter 1 or more.')
  .max(MAX_QUANTITY, `Enter ${MAX_QUANTITY} or less.`);

const KEY_RULE = 'Idempotency-Key must be 1 to 100 letters, numbers, hyphens or underscores.';
export const idempotencyKey = z.string(KEY_RULE).regex(/^[\w-]{1,100}$/, KEY_RULE);

export const addItemBody = z.strictObject({ variantId: z.uuid('Choose a product.'), quantity: quantity.default(1) });
export const updateItemBody = z.strictObject({ quantity });
export const addItemHeaders = z.object({
  'idempotency-key': idempotencyKey.optional(),
});

const itemStatus = z.enum(['available', 'insufficient_stock', 'out_of_stock', 'unavailable']);

export const cartResponse = z.strictObject({
  items: z.array(
    z.strictObject({
      /** Same as variantId: a variant appears once in a cart. */
      id: z.uuid(),
      variantId: z.uuid(),
      productId: z.uuid(),
      slug: z.string(),
      name: z.string(),
      categoryName: z.string(),
      sku: z.string(),
      options: z.record(z.string(), z.string()),
      imageUrl: z.string().nullable(),
      imageAlt: z.string(),
      quantity: z.int(),
      /** Null when the item is no longer sold. */
      unitPriceKobo: z.int().nullable(),
      compareAtPriceKobo: z.int().nullable(),
      lineTotalKobo: z.int().nullable(),
      stockQty: z.int(),
      status: itemStatus,
      isAvailable: z.boolean(),
      priceChanged: z.boolean(),
      priceWhenAddedKobo: z.int(),
    }),
  ),
  itemCount: z.int(),
  /** Only the items that can be bought as they are. */
  subtotalKobo: z.int(),
  hasUnavailableItems: z.boolean(),
  canMergeGuestCart: z.boolean(),
});
export type CartResponse = z.infer<typeof cartResponse>;

export const mergeResponse = z.strictObject({
  cart: cartResponse,
  adjustments: z.array(
    z.strictObject({
      variantId: z.uuid(),
      name: z.string(),
      options: z.record(z.string(), z.string()),
      reason: z.enum(['unavailable', 'out_of_stock', 'limited_stock', 'quantity_limit', 'cart_full']),
      /** What the two carts held together, and what the cart holds now. */
      requestedQuantity: z.int(),
      quantity: z.int(),
    }),
  ),
});
export type MergeResponse = z.infer<typeof mergeResponse>;
