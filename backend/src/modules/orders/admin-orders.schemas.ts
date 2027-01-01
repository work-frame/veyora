import { z } from 'zod';
import { NIGERIAN_STATES } from '../../lib/nigerian-states.ts';
import { pageOf, pageQuery } from '../../lib/pagination.ts';
import { email, isNigerianMobile } from '../auth/auth.schemas.ts';
import { orderResponse } from './orders.schemas.ts';

const orderStatus = orderResponse.shape.status;
const paymentStatus = orderResponse.shape.paymentStatus;

const text = (min: number, max: number, message: string) =>
  z.string(message).trim().min(min, message).max(max, `Use ${max} characters or fewer.`);
const reason = text(3, 300, 'Give a reason.');
/** The version the administrator was looking at. Refused if the order has changed since. */
const version = z.int('Send the version of the order you are looking at.').min(1);
const id = z.uuid().toLowerCase();

export const adminOrdersQuery = z.strictObject({
  ...pageQuery,
  /** Part of the order number, name or email address. */
  search: z.string().trim().max(200).default(''),
  status: orderStatus.optional(),
  paymentStatus: paymentStatus.optional(),
  /** Only orders with an email that could not be sent. */
  emailFailed: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  sort: z.enum(['newest', 'oldest']).default('newest'),
});

/** Ends the order without a sale, so a person must say why and confirm it. */
const isFinal = (status: string) => status === 'cancelled' || status === 'returned';

/** The payment status is never set here: see recordPaymentBody. */
export const changeStatusBody = z
  .strictObject({
    status: z.enum(['confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'returned'], 'Choose a status.'),
    version,
    reason: reason.optional(),
    confirm: z.literal(true, 'Confirm this. It cannot be undone.').optional(),
  })
  .refine((v) => !isFinal(v.status) || v.reason, { path: ['reason'], message: 'Give a reason.' })
  .refine((v) => !isFinal(v.status) || v.confirm, { path: ['confirm'], message: 'Confirm this. It cannot be undone.' })
  .refine((v) => isFinal(v.status) || (v.reason === undefined && v.confirm === undefined), { path: ['reason'], message: 'Only a cancelled or returned order has a reason. Use a note instead.' });

/** Pay on delivery only. The amount is typed, so that a wrong one is noticed: it must be the total of the order. */
export const recordPaymentBody = z.strictObject({
  amountKobo: z.int('Enter the amount received.').min(1, 'Enter the amount received.').max(1_000_000_000_000_000, 'Enter the amount received.'),
  /** How it reached the shop, such as the courier's reference. */
  note: text(3, 300, 'Say how the money was received.'),
  confirm: z.literal(true, 'Confirm that the shop has received the money.'),
  version,
});

/** Every item of the order, also those of which nothing can be sold again. */
export const restockBody = z
  .strictObject({
    items: z
      .array(z.strictObject({ variantId: id, quantity: z.int('Enter a whole number.').min(0, 'Enter 0 or more.').max(999, 'Enter a smaller number.') }))
      .min(1)
      .max(100)
      .refine((items) => new Set(items.map((i) => i.variantId)).size === items.length, 'Each item can be listed once.')
      .refine((items) => items.some((i) => i.quantity > 0), 'Enter at least one unit. If nothing can be sold again, add a note instead.'),
    note: text(3, 300, 'Say who checked the goods, or in what state they are.'),
    version,
  });

const dispatchText = (message: string) => text(2, 100, message).nullable();
export const dispatchDetailsBody = z.strictObject({
  carrierName: dispatchText('Enter the carrier\'s name.'),
  trackingNumber: dispatchText('Enter the tracking number.'),
  version,
});

/** D28. There is no field for the state, area or fee: those never change. */
export const correctAddressBody = z
  .strictObject({
    street: text(5, 200, 'Enter the street address.').optional(),
    landmark: z.string().trim().max(200, 'Use 200 characters or fewer.').optional(),
    city: text(2, 100, 'Enter city or town.').optional(),
    phone: text(1, 30, 'Enter a valid Nigerian phone number.').refine(isNigerianMobile, 'Enter a valid Nigerian phone number.').optional(),
    requestedByCustomer: z.literal(true, 'An address can be corrected only at the customer\'s request.'),
    /** Software cannot judge this, so a person must. */
    withinDeliveryArea: z.literal(true, 'The corrected address must be in the delivery area of the order. Otherwise record a revised arrangement, or cancel the order.'),
    reason,
    version,
  })
  .refine((v) => [v.street, v.landmark, v.city, v.phone].some((f) => f !== undefined), { path: ['street'], message: 'Enter what to correct.' });

export const correctEmailBody = z.strictObject({ email, reason, version });
export const noteBody = z.strictObject({ note: text(3, 500, 'Enter a note.') });
export const endAccessBody = z.strictObject({ reason });
export const resendEmailBody = z.strictObject({ emailId: id });

const days = z.int('Enter a whole number of days.').min(1, 'Enter 1 or more.').max(365, 'Enter 365 or less.');
const estimate = z.strictObject({ minDays: days, maxDays: days }).refine((e) => e.minDays <= e.maxDays, { path: ['maxDays'], message: 'Must not be less than the shortest.' });
const newAddress = z.strictObject({
  street: text(5, 200, 'Enter the street address.'),
  landmark: z.string().trim().max(200, 'Use 200 characters or fewer.').default(''),
  city: text(2, 100, 'Enter city or town.'),
  state: z.enum(NIGERIAN_STATES, 'Select a state.'),
});

/** D22. There is no field for a fee: it never changes, and the shop bears any extra cost. */
export const arrangementBody = z
  .strictObject({
    type: z.enum(['redirection', 'new_attempt', 'outside_area', 'estimate'], 'Choose what changes.'),
    reason,
    newAddress: newAddress.optional(),
    /** In working days after the order was confirmed, like the original (D23). Required even if unchanged. */
    revisedEstimate: estimate,
    /** Who at the courier confirmed the new address, and when. */
    courierConfirmation: text(3, 300, 'Say who at the courier confirmed this, and when.').optional(),
    customer: z.strictObject({
      answer: z.enum(['agreed', 'informed', 'declined', 'no_answer'], 'Say what the customer answered.'),
      contactedAt: z.iso.datetime({ offset: true, error: 'Say when the customer was contacted.' }),
      contactedBy: z.enum(['phone', 'email'], 'Say how the customer was contacted.'),
      /** What the customer said, or how you tried to reach them. */
      summary: text(3, 500, 'Say what the customer said.'),
    }),
    version,
  })
  .refine((v) => v.type !== 'redirection' || v.newAddress, { path: ['newAddress'], message: 'Enter the new address.' })
  .refine((v) => !v.newAddress || v.type === 'redirection' || v.type === 'outside_area', { path: ['newAddress'], message: 'This kind of change keeps the address.' })
  .refine((v) => v.type !== 'redirection' || v.courierConfirmation, { path: ['courierConfirmation'], message: 'The courier must confirm the new address first.' })
  .refine((v) => !v.newAddress || v.customer.answer !== 'informed', { path: ['customer', 'answer'], message: 'The customer must agree to a new address.' });

const actor = z.strictObject({ kind: z.enum(['customer', 'guest', 'administrator', 'system']), id: z.uuid().nullable(), fullName: z.string().nullable() });

export const adminOrderSummary = z.strictObject({
  id: z.uuid(),
  orderNumber: z.string(),
  status: orderStatus,
  paymentStatus,
  customerName: z.string(),
  customerEmail: z.string(),
  isGuest: z.boolean(),
  isTestOrder: z.boolean(),
  payOnDelivery: z.boolean(),
  itemCount: z.int(),
  totalKobo: z.int(),
  hasFailedEmail: z.boolean(),
  createdAt: z.iso.datetime(),
});
export const adminOrderPage = pageOf(adminOrderSummary);

export const adminOrderResponse = orderResponse.extend({
  version: z.int(),
  userId: z.uuid().nullable(),
  /** Delivered on a promise to pay, and the money is not recorded yet. */
  canRecordPayment: z.boolean(),
  /** Returned, and its units have not been added to the stock yet. */
  canRestock: z.boolean(),
  /** What the order's status can be changed to now. */
  nextStatuses: z.array(changeStatusBody.shape.status),
  /** For guest orders: links and browsers that can open it now. Never the tokens. */
  guestAccess: z.strictObject({ links: z.int(), browsers: z.int() }).nullable(),
  history: z.array(
    z.strictObject({
      id: z.uuid(),
      kind: z.enum(['placed', 'status', 'payment', 'cancel_requested', 'dispatch_details', 'address_corrected', 'email_corrected', 'arrangement', 'note', 'access_ended', 'email_resent', 'restocked']),
      from: z.string().nullable(),
      to: z.string().nullable(),
      note: z.string(),
      details: z.record(z.string(), z.unknown()).nullable(),
      actor,
      createdAt: z.iso.datetime(),
    }),
  ),
  emails: z.array(
    z.strictObject({
      id: z.uuid(),
      kind: z.enum(['order_received', 'order_cancelled', 'cancel_link', 'order_link', 'order_shipped', 'delivery_changed', 'order_returned', 'shop_new_order']),
      status: z.enum(['due', 'sent', 'failed', 'skipped']),
      attempts: z.int(),
      lastError: z.string().nullable(),
      canResend: z.boolean(),
      createdAt: z.iso.datetime(),
      finishedAt: z.iso.datetime().nullable(),
    }),
  ),
});
export type AdminOrderResponse = z.infer<typeof adminOrderResponse>;
