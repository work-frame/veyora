import { z } from 'zod';
import { pageOf, pageQuery } from '../../lib/pagination.ts';

export const MAX_STOCK = 1_000_000;

export const quantity = z
  .int('Enter a whole number.')
  .min(0, 'Enter 0 or more.')
  .max(MAX_STOCK, `Enter ${MAX_STOCK.toLocaleString('en')} or less.`);

export const adjustStockBody = z
  .strictObject({
    mode: z.enum(['add', 'subtract', 'set'], 'Choose add, subtract or set.'),
    amount: quantity,
    reason: z.string('Give a reason.').trim().min(3, 'Give a reason.').max(300, 'Use 300 characters or fewer.'),
    /** The quantity on hand the admin was looking at. Refused if stock has since changed. */
    expectedQty: quantity.optional(),
  })
  .refine((v) => v.mode !== 'set' || v.expectedQty !== undefined, {
    path: ['expectedQty'],
    message: 'Send the current quantity when setting an exact amount.',
  })
  .refine((v) => v.mode === 'set' || v.amount > 0, { path: ['amount'], message: 'Enter 1 or more.' });

export const inventoryQuery = z.strictObject({
  ...pageQuery,
  search: z.string().trim().max(200).default(''),
  filter: z.enum(['all', 'low', 'out', 'ok']).default('all'),
  includeInactive: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
});

export const movementsQuery = z.strictObject({
  ...pageQuery,
  variantId: z.uuid().optional(),
  productId: z.uuid().optional(),
});

const options = z.record(z.string(), z.string());

export const stockItemResponse = z.object({
  variantId: z.uuid(),
  productId: z.uuid(),
  productName: z.string(),
  productStatus: z.enum(['draft', 'active', 'archived']),
  sku: z.string(),
  options,
  /** Available: on hand less both reserved figures. */
  stockQty: z.int(),
  onHandQty: z.int(),
  reservedUnpaid: z.int(),
  reservedToDispatch: z.int(),
  lowStockThreshold: z.int(),
  stockStatus: z.enum(['ok', 'low', 'out']),
  isActive: z.boolean(),
  updatedAt: z.iso.datetime(),
});

export const inventoryReportResponse = pageOf(stockItemResponse).extend({
  summary: z.object({ trackedSkus: z.int(), totalUnits: z.int(), lowStockCount: z.int(), outOfStockCount: z.int() }),
});

export const movementResponse = z.object({
  id: z.uuid(),
  variantId: z.uuid(),
  productId: z.uuid(),
  productName: z.string(),
  sku: z.string(),
  options,
  kind: z.enum(['initial', 'addition', 'reduction', 'correction', 'order_reserved', 'order_released', 'sale', 'order_returned']),
  /** On hand. */
  delta: z.int(),
  qtyBefore: z.int(),
  qtyAfter: z.int(),
  reservedDelta: z.int(),
  reservedBefore: z.int(),
  reservedAfter: z.int(),
  reason: z.string(),
  /** Null for changes made by an order without an administrator. */
  actor: z.object({ id: z.uuid(), fullName: z.string() }).nullable(),
  createdAt: z.iso.datetime(),
});

export const adjustmentResponse = z.object({
  variantId: z.uuid(),
  sku: z.string(),
  /** On hand. */
  qtyBefore: z.int(),
  qtyAfter: z.int(),
  /** Available. */
  stockQty: z.int(),
});
