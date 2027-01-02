import { sql } from 'kysely';
import type { Database } from '../../db/pool.ts';
import type { OrderRow } from '../../db/schema.ts';

/**
 * How test orders and demonstration fees are recognised, here so that the real
 * server can refuse them. What offers them is in src/dev, outside the build.
 */
export const TEST_ORDER_METHOD_ID = 'test_order';
/** Starts the name of every demonstration area and method, so customers see it wherever the fee is shown. */
export const DEMO_PREFIX = 'DEMO ';

export const isTestOrder = (order: Pick<OrderRow, 'payment_method'>) => order.payment_method === TEST_ORDER_METHOD_ID;

/**
 * A database that ever held demonstration data must never serve real customers.
 * The delivery history cannot be edited, so renaming or switching off a
 * demonstration fee does not hide it.
 *
 * `acceptsDemoDelivery` is for the staging shop under review: see config/env.ts. Test orders are refused there too.
 */
export async function assertNoTestData(db: Database, { acceptsDemoDelivery = false } = {}): Promise<void> {
  const { rows } = await sql<{ orders: boolean; delivery: boolean }>`
    SELECT EXISTS (SELECT 1 FROM orders WHERE payment_method = ${TEST_ORDER_METHOD_ID}) AS orders,
      EXISTS (SELECT 1 FROM delivery_changes WHERE entity IN ('area', 'method') AND starts_with(new_value ->> 'name', ${DEMO_PREFIX})) AS delivery`.execute(db);
  if (rows[0]?.orders || (rows[0]?.delivery && !acceptsDemoDelivery)) {
    throw new Error('This database holds test orders or demonstration delivery fees. Use npm run dev with ALLOW_TEST_ORDERS=true for it, and a clean database for the real shop.');
  }
}
