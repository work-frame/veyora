import { z } from 'zod';
import { NIGERIAN_STATES } from '../../lib/nigerian-states.ts';
import { email, fullName, isNigerianMobile } from '../auth/auth.schemas.ts';
import { idempotencyKey } from '../cart/cart.schemas.ts';

const id = (message: string) => z.uuid(message).toLowerCase();
const text = (min: number, max: number, message: string) =>
  z.string(message).trim().min(min, message).max(max, `Use ${max} characters or fewer.`);

export const quoteBody = z
  .strictObject({ areaId: id('Choose a delivery area.').optional(), methodId: id('Choose a delivery method.').optional() })
  .refine((q) => !q.methodId || q.areaId, { path: ['areaId'], message: 'Choose a delivery area.' });

/** Never a price, fee, name or total: unknown fields are refused. */
export const placeOrderBody = z.strictObject({
  contact: z.strictObject({
    fullName,
    /** Required for guests. For a signed-in customer it is always the account's. */
    email: email.optional(),
    phone: text(1, 30, 'Enter a valid Nigerian phone number.').refine(isNigerianMobile, 'Enter a valid Nigerian phone number.'),
  }),
  shippingAddress: z.strictObject({
    street: text(5, 200, 'Enter the street address.'),
    landmark: z.string().trim().max(200, 'Use 200 characters or fewer.').default(''),
    city: text(2, 100, 'Enter city or town.'),
    state: z.enum(NIGERIAN_STATES, 'Select a state.'),
  }),
  areaId: id('Choose a delivery area.'),
  methodId: id('Choose a delivery method.'),
  paymentMethodId: z.string('Choose how to pay.').min(1, 'Choose how to pay.').max(40, 'Choose how to pay.'),
  customerNote: z.string().trim().max(500, 'Use 500 characters or fewer.').default(''),
  quoteId: z.string('Check the total first.').regex(/^[0-9a-f]{64}$/, 'Check the total first.'),
});
export type PlaceOrderInput = z.output<typeof placeOrderBody>;

export const placeOrderHeaders = z.object({ 'idempotency-key': idempotencyKey });

export const quoteResponse = z.strictObject({
  items: z.array(
    z.strictObject({
      variantId: z.uuid(),
      name: z.string(),
      sku: z.string(),
      options: z.record(z.string(), z.string()),
      imageUrl: z.string().nullable(),
      quantity: z.int(),
      /** Null when the item is no longer sold. */
      unitPriceKobo: z.int().nullable(),
      lineTotalKobo: z.int().nullable(),
    }),
  ),
  /** Only the items that can be bought as they are. */
  subtotalKobo: z.int(),
  /** What the chosen area offers. */
  deliveryOptions: z.array(
    z.strictObject({ methodId: z.uuid(), name: z.string(), description: z.string(), feeKobo: z.int(), minDays: z.int(), maxDays: z.int() }),
  ),
  delivery: z
    .strictObject({
      areaId: z.uuid(), areaName: z.string(), areaCovers: z.string(), state: z.string(),
      methodId: z.uuid(), name: z.string(), description: z.string(), feeKobo: z.int(), minDays: z.int(), maxDays: z.int(),
    })
    .nullable(),
  /** Empty while ordering is switched off. */
  paymentMethods: z.array(z.strictObject({ id: z.string(), name: z.string(), payOnDelivery: z.boolean() })),
  problems: z.array(
    z.strictObject({
      reason: z.enum(['empty_cart', 'unavailable', 'out_of_stock', 'insufficient_stock', 'area_not_served', 'method_not_offered']),
      variantId: z.uuid().nullable(),
      message: z.string(),
    }),
  ),
  /** Both null until delivery is chosen, or while there is a problem. */
  totalKobo: z.int().nullable(),
  quoteId: z.string().nullable(),
});
export type QuoteResponse = z.infer<typeof quoteResponse>;
