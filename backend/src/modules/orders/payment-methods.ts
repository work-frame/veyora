/** How a customer can pay. Chosen by the owner (D6). */
export interface PaymentMethod {
  id: string;
  name: string;
  /** Paid when the parcel arrives. An administrator accepts the order first, and records the payment afterwards. */
  payOnDelivery: boolean;
  /** How long an unpaid order holds its stock (D11). Null only for pay on delivery. */
  expiresAfterMinutes: number | null;
}

/**
 * What the shop offers. On purpose this is not a setting: a method is added only
 * once it is approved and everything it needs is built. Online payment is not (Phase 6).
 */
export const PAYMENT_METHODS: readonly PaymentMethod[] = [
  // Approved by the owner on 2026-12-31.
  { id: 'pay_on_delivery', name: 'Pay on delivery', payOnDelivery: true, expiresAfterMinutes: null },
];
