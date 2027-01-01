import { z } from 'zod';
import { email } from '../auth/auth.schemas.ts';
import { pageOf, pageQuery } from '../../lib/pagination.ts';

const status = z.enum(['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'returned']);

export const listOrdersQuery = z.strictObject({ ...pageQuery, status: status.optional() });
export const cancelOrderBody = z.strictObject({ confirm: z.literal(true, 'Confirm that you want to cancel this order.') });

/** Anything that is not a token gets the same answer as one that does not work. */
const token = z.string('This link is incomplete.').min(1, 'This link is incomplete.').max(200, 'This link is incomplete.');
export const linkBody = z.strictObject({ token });
export const cancelConfirmBody = z.strictObject({ token, confirm: z.literal(true, 'Confirm that you want to cancel this order.') });
export const requestLinkBody = z.strictObject({
  orderNumber: z.string('Enter the order number.').trim().toUpperCase().min(1, 'Enter the order number.').max(40, 'Enter the order number.'),
  email,
});

export const acceptedResponse = z.strictObject({ message: z.string() });
export const cancelledResponse = z.strictObject({ orderNumber: z.string(), status: z.literal('cancelled') });
/** No name, address or contact details: a cancellation link is not a view link. */
export const cancelCheckResponse = z.strictObject({
  orderNumber: z.string(),
  createdAt: z.iso.datetime(),
  itemCount: z.int(),
  totalKobo: z.int(),
  items: z.array(z.strictObject({ name: z.string(), options: z.record(z.string(), z.string()), quantity: z.int() })),
});

/** Names follow the existing order pages. Everything is the order's own copy, not today's catalogue. */
export const orderResponse = z.strictObject({
  id: z.uuid(),
  orderNumber: z.string(),
  status,
  paymentStatus: z.enum(['unpaid', 'pending', 'failed', 'paid', 'refund_due', 'refund_pending', 'refunded']),
  cancelReason: z.enum(['customer', 'administrator', 'expired', 'provider_refund']).nullable(),
  canCancel: z.boolean(),
  customerName: z.string(),
  customerEmail: z.string(),
  customerPhone: z.string(),
  shippingAddressSnapshot: z.strictObject({
    recipientName: z.string(), phone: z.string(), street: z.string(), landmark: z.string(), city: z.string(), state: z.string(),
  }),
  customerNote: z.string().nullable(),
  paymentMethod: z.string(),
  /** With paymentStatus `unpaid`: the total is due when the parcel arrives. */
  payOnDelivery: z.boolean(),
  /** Placed on a development server: nothing was paid or will be delivered. */
  isTestOrder: z.boolean(),
  /** Unpaid after this, the order is cancelled. */
  expiresAt: z.iso.datetime().nullable(),
  deliveryMethod: z.string(),
  delivery: z.strictObject({ areaName: z.string(), areaCovers: z.string(), description: z.string(), minDays: z.int(), maxDays: z.int() }),
  /** Both null until the shop has entered them. */
  carrierName: z.string().nullable(),
  trackingNumber: z.string().nullable(),
  /** Changes agreed after ordering, oldest first, beside the original terms. The fee never changes. */
  deliveryArrangements: z.array(
    z.strictObject({
      type: z.enum(['redirection', 'new_attempt', 'outside_area', 'estimate']),
      newAddress: z.strictObject({ street: z.string(), landmark: z.string(), city: z.string(), state: z.string() }).nullable(),
      minDays: z.int(),
      maxDays: z.int(),
      createdAt: z.iso.datetime(),
    }),
  ),
  subtotalKobo: z.int(),
  deliveryFeeKobo: z.int(),
  totalKobo: z.int(),
  itemCount: z.int(),
  items: z.array(
    z.strictObject({
      productId: z.uuid(),
      variantId: z.uuid(),
      sku: z.string(),
      nameSnapshot: z.string(),
      options: z.record(z.string(), z.string()),
      imageUrlSnapshot: z.string().nullable(),
      unitPriceKobo: z.int(),
      quantity: z.int(),
      lineTotalKobo: z.int(),
    }),
  ),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type OrderResponse = z.infer<typeof orderResponse>;
export const orderPage = pageOf(orderResponse);
