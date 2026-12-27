import type { z } from 'zod';
import type { Database } from '../../db/pool.ts';
import type { arrangementBody } from './admin-orders.schemas.ts';

/** What the history keeps about a revised delivery arrangement (D22). Written once, never changed. */
export interface Arrangement {
  type: z.output<typeof arrangementBody>['type'];
  /** 'applied' only with the customer's answer that the type needs. Otherwise the order goes on as it was. */
  decision: 'applied' | 'not_applied';
  answer: z.output<typeof arrangementBody>['customer']['answer'];
  communication: { contactedAt: string; contactedBy: 'phone' | 'email'; summary: string };
  newAddress: { street: string; landmark: string; city: string; state: string } | null;
  originalEstimate: { minDays: number; maxDays: number };
  revisedEstimate: { minDays: number; maxDays: number };
  courierConfirmation: string | null;
  /** The fee of the order, unchanged. */
  deliveryFeeKobo: number;
  extraCostPaidBy: 'shop';
}

/** The arrangements that apply, oldest first. */
export async function appliedArrangements(db: Database, orderIds: string[]) {
  const rows = await db
    .selectFrom('order_events')
    .select(['id', 'order_id', 'details', 'created_at'])
    .where('order_id', 'in', orderIds)
    .where('kind', '=', 'arrangement')
    .orderBy('created_at')
    .execute();
  return rows
    .map((row) => ({ eventId: row.id, orderId: row.order_id, createdAt: row.created_at, arrangement: row.details as unknown as Arrangement }))
    .filter((row) => row.arrangement.decision === 'applied');
}
