/** How a customer can pay. Chosen by the owner (D6), and usable only once the payment code exists. */
export interface PaymentMethod {
  id: string;
  name: string;
  /** Paid in cash at the door, after an administrator accepts the order. */
  payOnDelivery: boolean;
  /** How long an unpaid order holds its stock (D11). Null only for pay on delivery. */
  expiresAfterMinutes: number | null;
}

/**
 * Empty until a method is approved and built (Phase 6), so no order can be
 * placed. On purpose this is not a setting: no configuration can switch it on.
 */
export const PAYMENT_METHODS: readonly PaymentMethod[] = [];
