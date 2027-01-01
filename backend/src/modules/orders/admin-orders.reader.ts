import { sql, type Expression, type SqlBool } from 'kysely';
import type { z } from 'zod';
import type { Database } from '../../db/pool.ts';
import { containsPattern, paginate } from '../../lib/pagination.ts';
import type { ImageStorage } from '../media/image-storage.ts';
import type { adminOrderPage, AdminOrderResponse, adminOrdersQuery } from './admin-orders.schemas.ts';
import { canRecordPayment, nextStatuses } from './admin-orders.service.ts';
import { createOrderReader, orderNotFound } from './orders.reader.ts';
import { isTestOrder } from './test-orders.ts';

export function createAdminOrderReader(db: Database, images: ImageStorage) {
  return {
    async list(query: z.output<typeof adminOrdersQuery>): Promise<z.infer<typeof adminOrderPage>> {
      const failed = sql<boolean>`EXISTS (SELECT 1 FROM order_emails e WHERE e.order_id = o.id AND e.status = 'failed')`;
      const matching = db.selectFrom('orders as o').where((eb) => {
        const filters: Expression<SqlBool>[] = [];
        if (query.search) {
          const pattern = containsPattern(query.search);
          filters.push(eb.or([eb('o.order_number', 'ilike', pattern), eb('o.customer_name', 'ilike', pattern), eb(sql`o.customer_email::text`, 'ilike', pattern)]));
        }
        if (query.status) filters.push(eb('o.status', '=', query.status));
        if (query.paymentStatus) filters.push(eb('o.payment_status', '=', query.paymentStatus));
        if (query.emailFailed) filters.push(failed);
        return eb.and(filters);
      });
      const page = await paginate(
        query,
        async () => (await matching.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()).n,
        (limit, offset) =>
          matching
            .select(['o.id', 'o.order_number', 'o.status', 'o.payment_status', 'o.customer_name', 'o.customer_email', 'o.user_id', 'o.payment_method', 'o.pay_on_delivery', 'o.total_kobo', 'o.created_at'])
            .select(sql<number>`(SELECT sum(i.quantity) FROM order_items i WHERE i.order_id = o.id)`.as('item_count'))
            .select(failed.as('has_failed_email'))
            .orderBy('o.created_at', query.sort === 'oldest' ? 'asc' : 'desc')
            .orderBy('o.id')
            .limit(limit)
            .offset(offset)
            .execute(),
      );
      return {
        ...page,
        items: page.items.map((o) => ({
          id: o.id,
          orderNumber: o.order_number,
          status: o.status,
          paymentStatus: o.payment_status,
          customerName: o.customer_name,
          customerEmail: o.customer_email,
          isGuest: o.user_id === null,
          isTestOrder: isTestOrder(o),
          payOnDelivery: o.pay_on_delivery,
          itemCount: o.item_count,
          totalKobo: o.total_kobo,
          hasFailedEmail: o.has_failed_email,
          createdAt: o.created_at.toISOString(),
        })),
      };
    },

    /** Everything about one order, as it was at one moment. */
    get(id: string): Promise<AdminOrderResponse> {
      return db.transaction().setIsolationLevel('repeatable read').setAccessMode('read only').execute(async (tx) => {
        const row = await tx.selectFrom('orders').selectAll().where('id', '=', id).executeTakeFirst();
        if (!row) throw orderNotFound();
        const order = await createOrderReader(tx, images).get(id);
        const history = await tx
          .selectFrom('order_events as e')
          .leftJoin('users as u', 'u.id', 'e.actor_user_id')
          .selectAll('e')
          .select('u.full_name')
          .where('e.order_id', '=', id)
          .orderBy('e.created_at')
          .orderBy('e.id')
          .execute();
        const emails = await tx.selectFrom('order_emails').selectAll().where('order_id', '=', id).orderBy('created_at').orderBy('id').execute();
        const access = await tx
          .selectFrom('order_access')
          .select([sql<number>`count(*) FILTER (WHERE kind = 'view_link')`.as('links'), sql<number>`count(*) FILTER (WHERE kind = 'view_cookie')`.as('browsers')])
          .where('order_id', '=', id)
          .where('expires_at', '>', sql<Date>`now()`)
          .executeTakeFirstOrThrow();
        return {
          ...order,
          version: row.version,
          userId: row.user_id,
          canRecordPayment: canRecordPayment(row),
          canRestock: row.status === 'returned' && !history.some((e) => e.kind === 'restocked'),
          nextStatuses: nextStatuses(row),
          guestAccess: row.user_id ? null : access,
          history: history.map((e) => ({
            id: e.id,
            kind: e.kind,
            from: e.from_value,
            to: e.to_value,
            note: e.note,
            details: e.details,
            actor: { kind: e.actor_kind, id: e.actor_user_id, fullName: e.full_name },
            createdAt: e.created_at.toISOString(),
          })),
          emails: emails.map((e) => ({
            id: e.id,
            kind: e.kind,
            status: e.status,
            attempts: e.attempts,
            lastError: e.last_error,
            canResend: e.status === 'failed' && e.kind !== 'cancel_link',
            createdAt: e.created_at.toISOString(),
            finishedAt: e.finished_at?.toISOString() ?? null,
          })),
        };
      });
    },
  };
}
