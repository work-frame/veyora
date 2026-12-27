import type { Database } from '../../db/pool.ts';
import { runTransaction } from '../../db/transaction.ts';
import { AppError } from '../../lib/errors.ts';
import { endCancelLinks, lockOrderByLink } from './order-access.ts';
import { queueEventEmail } from './order-emails.ts';
import { applyToOrder } from './order-stock.ts';
import { customerCanCancel } from './orders.reader.ts';

const TOO_LATE = 'This order can no longer be cancelled here. Please contact us.';

/** Both must match. Orders of accounts are left out: their owners sign in. */
export const findGuestOrder = async (db: Database, { orderNumber, email }: { orderNumber: string; email: string }): Promise<string | null> =>
  (await db.selectFrom('orders').select('id').where('order_number', '=', orderNumber).where('customer_email', '=', email).where('user_id', 'is', null).executeTakeFirst())?.id ?? null;

/** Records the request and that a link is due. Any earlier cancellation link ends now. */
export async function requestGuestCancellation(db: Database, orderId: string): Promise<void> {
  await runTransaction(db, async (tx) => {
    const order = await tx.selectFrom('orders').selectAll().where('id', '=', orderId).forUpdate().executeTakeFirstOrThrow();
    if (!customerCanCancel(order)) throw new AppError('CONFLICT', TOO_LATE);
    await endCancelLinks(tx, orderId);
    // Emails of earlier requests that are still waiting would bring a link nobody expects any more.
    await tx
      .updateTable('order_emails')
      .set({ status: 'skipped', finished_at: new Date() })
      .where('order_id', '=', orderId)
      .where('kind', '=', 'cancel_link')
      .where('status', '=', 'due')
      .execute();
    const event = await tx
      .insertInto('order_events')
      .values({ order_id: orderId, kind: 'cancel_requested', actor_kind: 'guest', actor_user_id: null })
      .returning('id')
      .executeTakeFirstOrThrow();
    await queueEventEmail(tx, orderId, 'cancel_link', event.id);
  });
}

/** Works once: the link ends in the same transaction as the order. Null if the link does not work. */
export function cancelByLink(db: Database, token: string): Promise<string | null> {
  return runTransaction(db, async (tx) => {
    const link = await lockOrderByLink(tx, token, 'cancel_link');
    if (!link) return null;
    if (!(await applyToOrder(tx, link.orderId, 'cancelledByCustomer', null))) throw new AppError('CONFLICT', TOO_LATE);
    return (await tx.selectFrom('orders').select('order_number').where('id', '=', link.orderId).executeTakeFirstOrThrow()).order_number;
  });
}
