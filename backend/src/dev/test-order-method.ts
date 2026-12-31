import type { Env } from '../config/env.ts';
import type { PaymentMethod } from '../modules/orders/payment-methods.ts';
import { TEST_ORDER_METHOD_ID } from '../modules/orders/test-orders.ts';

/**
 * Follows the existing rules for orders that are not paid in advance: "unpaid"
 * from start to finish, and accepted by an administrator. No rule is relaxed.
 */
const TEST_ORDER: PaymentMethod = {
  id: TEST_ORDER_METHOD_ID,
  name: 'Test order – no payment taken',
  payOnDelivery: true,
  expiresAfterMinutes: null,
};

/** Query parameters are refused because they can name another host. */
function isLocal(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const { hostname, search } = new URL(address);
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostname) && search === '';
}

/** Real mail servers listen on ports below 1024, also on this computer. A mail catcher does not. */
const isMailCatcher = (address: string) => isLocal(address) && Number(new URL(address).port) >= 1024;

/**
 * Nothing unless ALLOW_TEST_ORDERS is set. If it is set and anything looks
 * unlike a development computer, this throws, so that the server does not start.
 * `nodeEnv` is the variable itself: the default would hide that it is missing.
 */
export function testOrderMethods(
  env: Pick<Env, 'ALLOW_TEST_ORDERS' | 'NODE_ENV' | 'PUBLIC_ORIGIN' | 'DATABASE_URL' | 'SMTP_URL'>, nodeEnv: string | undefined,
): PaymentMethod[] {
  if (!env.ALLOW_TEST_ORDERS) return [];
  const problems = [
    env.NODE_ENV === 'development' && nodeEnv === 'development' ? null : 'NODE_ENV must be set to development',
    isLocal(env.PUBLIC_ORIGIN) ? null : 'PUBLIC_ORIGIN must be on this computer',
    isLocal(env.DATABASE_URL) ? null : 'DATABASE_URL must be on this computer, without parameters',
    isMailCatcher(env.SMTP_URL) ? null : 'SMTP_URL must be a mail catcher on this computer',
  ].filter((p) => p !== null);
  if (problems.length > 0) throw new Error(`ALLOW_TEST_ORDERS is refused:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  return [TEST_ORDER];
}
