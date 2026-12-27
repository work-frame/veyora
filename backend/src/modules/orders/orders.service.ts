import { sql } from 'kysely';
import type { Database } from '../../db/pool.ts';
import { runTransaction } from '../../db/transaction.ts';
import { AppError } from '../../lib/errors.ts';
import type { Logger } from '../../lib/logger.ts';
import { applyToOrder } from './order-stock.ts';
import { orderNotFound } from './orders.reader.ts';

/** Cancelling an order that is already cancelled succeeds and changes nothing. */
export async function cancelOwnOrder(db: Database, userId: string, orderId: string): Promise<void> {
  await runTransaction(db, async (tx) => {
    const order = await tx
      .selectFrom('orders')
      .select('status')
      .where('id', '=', orderId)
      .where('user_id', '=', userId)
      .forUpdate()
      .executeTakeFirst();
    if (!order) throw orderNotFound();
    if (order.status === 'cancelled') return;
    if (!(await applyToOrder(tx, orderId, 'cancelledByCustomer', userId))) {
      throw new AppError('CONFLICT', 'This order can no longer be cancelled here. Please contact us.');
    }
  });
}

/**
 * Cancels overdue unpaid orders and returns their stock. Any number of these may
 * run at once: each order is checked again under its lock, by the database's
 * clock, and one that something else is using is left for the next run.
 */
export async function expireOverdueOrders(db: Database, logger: Logger): Promise<number> {
  const overdue = (tx: Database) =>
    tx
      .selectFrom('orders')
      .select('id')
      .where('status', '=', 'pending')
      .where('payment_status', 'in', ['unpaid', 'pending', 'failed'])
      .where('expires_at', '<=', sql<Date>`now()`);
  let expired = 0;
  for (const { id } of await overdue(db).orderBy('expires_at').execute()) {
    try {
      const done = await runTransaction(db, async (tx) => {
        const order = await overdue(tx).where('id', '=', id).forUpdate().skipLocked().executeTakeFirst();
        return order !== undefined && (await applyToOrder(tx, id, 'expired', null));
      });
      if (done) expired += 1;
    } catch (err) {
      // One failing order must not keep the others' stock reserved.
      logger.error({ err, orderId: id }, 'Could not expire an order');
    }
  }
  return expired;
}
