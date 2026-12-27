import { sql, type Expression, type SqlBool } from 'kysely';
import type { z } from 'zod';
import { lockVariants } from '../../db/locks.ts';
import type { Database } from '../../db/pool.ts';
import type { MovementKind, VariantRow } from '../../db/schema.ts';
import { AppError } from '../../lib/errors.ts';
import { containsPattern, paginate } from '../../lib/pagination.ts';
import {
  MAX_STOCK,
  type adjustmentResponse,
  type adjustStockBody,
  type inventoryQuery,
  type inventoryReportResponse,
  type movementResponse,
  type movementsQuery,
} from './inventory.schemas.ts';

interface Movement {
  kind: MovementKind;
  /** Changes, not totals. */
  onHand: number;
  reserved: number;
  reason: string;
  actorId: string | null;
  reservationId: string | null;
}

/**
 * The only place stock changes. The variant must be locked by lockVariants() in
 * this transaction, so that simultaneous changes queue. The quantities and the
 * movement are saved together or not at all; the database checks they agree.
 */
export async function recordMovement(tx: Database, variant: VariantRow, movement: Movement): Promise<void> {
  const onHand = variant.on_hand_qty + movement.onHand;
  const reserved = variant.reserved_qty + movement.reserved;
  await tx.updateTable('product_variants').set({ on_hand_qty: onHand, reserved_qty: reserved }).where('id', '=', variant.id).execute();
  await tx
    .insertInto('inventory_movements')
    .values({
      variant_id: variant.id,
      kind: movement.kind,
      delta: movement.onHand,
      qty_before: variant.on_hand_qty,
      qty_after: onHand,
      reserved_delta: movement.reserved,
      reserved_before: variant.reserved_qty,
      reserved_after: reserved,
      reservation_id: movement.reservationId,
      reason: movement.reason,
      actor_user_id: movement.actorId,
    })
    .execute();
}

const ORDERS_NAMED = 10;
/** A person must decide which order gives way, so name them. */
async function ordersHolding(tx: Database, variantId: string): Promise<string> {
  const orders = await tx
    .selectFrom('stock_reservations as r')
    .innerJoin('order_items as i', 'i.id', 'r.order_item_id')
    .innerJoin('orders as o', 'o.id', 'i.order_id')
    .select(['o.order_number', 'r.quantity'])
    .where('r.variant_id', '=', variantId)
    .where('r.status', 'in', ['held', 'committed'])
    .orderBy('o.created_at', 'desc')
    .execute();
  const named = orders.slice(0, ORDERS_NAMED).map((o) => `${o.order_number} (${o.quantity})`).join(', ');
  const more = orders.length - ORDERS_NAMED;
  return named && `Orders: ${named}${more > 0 ? ` and ${more} more` : ''}.`;
}

interface StockChange {
  variantId: string;
  actorId: string;
  kind: 'initial' | 'addition' | 'reduction' | 'correction';
  reason: string;
  /** Receives the locked, current quantity on hand and returns the new one. */
  next: (current: number) => number;
}

/** An administrator's change to the physical stock. Never touches what is reserved. */
export async function changeStock(tx: Database, change: StockChange): Promise<z.infer<typeof adjustmentResponse>> {
  const [variant] = await lockVariants(tx, { ids: [change.variantId] }, 'change');
  if (!variant) throw new AppError('NOT_FOUND', 'Product variant not found.');

  const { on_hand_qty: before, reserved_qty: reserved, available_qty: available } = variant;
  const after = change.next(before);
  if (after < reserved || after < 0) {
    if (change.kind === 'correction') {
      throw new AppError('CONFLICT', `${reserved} are reserved for orders, so the count cannot be lower than that. ${await ordersHolding(tx, variant.id)}`.trim());
    }
    throw new AppError('OUT_OF_STOCK', reserved ? `Only ${available} available: ${before} in stock, ${reserved} reserved for orders.` : `Only ${before} in stock.`);
  }
  if (after > MAX_STOCK) {
    throw new AppError('VALIDATION_ERROR', `Stock cannot exceed ${MAX_STOCK.toLocaleString('en')}.`);
  }
  if (after === before) throw new AppError('VALIDATION_ERROR', `Stock is already ${before}.`);

  const { kind, reason, actorId } = change;
  await recordMovement(tx, variant, { kind, onHand: after - before, reserved: 0, reason, actorId, reservationId: null });
  return { variantId: variant.id, sku: variant.sku, qtyBefore: before, qtyAfter: after, stockQty: after - reserved };
}

export function adjustStock(
  db: Database,
  variantId: string,
  actorId: string,
  input: z.output<typeof adjustStockBody>,
): Promise<z.infer<typeof adjustmentResponse>> {
  const kind = ({ add: 'addition', subtract: 'reduction', set: 'correction' } as const)[input.mode];
  return db.transaction().execute((tx) =>
    changeStock(tx, {
      variantId,
      actorId,
      kind,
      reason: input.reason,
      next: (current) => {
        if (input.expectedQty !== undefined && input.expectedQty !== current) {
          throw new AppError('CONFLICT', `Stock changed to ${current} while you were editing. Check it and try again.`);
        }
        if (input.mode === 'add') return current + input.amount;
        if (input.mode === 'subtract') return current - input.amount;
        return input.amount;
      },
    }),
  );
}

/** Reserved units of a variant whose reservation has this status. */
const reservedAs = (status: 'held' | 'committed') => sql<number>`(
  SELECT coalesce(sum(r.quantity), 0) FROM stock_reservations r WHERE r.variant_id = v.id AND r.status = ${sql.lit(status)})`;

const stockStatus = sql<'ok' | 'low' | 'out'>`
  CASE WHEN v.available_qty = 0 THEN 'out' WHEN v.available_qty <= v.low_stock_threshold THEN 'low' ELSE 'ok' END`;

export async function reportInventory(
  db: Database,
  query: z.output<typeof inventoryQuery>,
): Promise<z.infer<typeof inventoryReportResponse>> {
  const stock = db
    .selectFrom('product_variants as v')
    .innerJoin('products as p', 'p.id', 'v.product_id')
    .$if(!query.includeInactive, (qb) => qb.where('v.is_active', '=', true).where('p.status', '<>', 'archived'));

  // Counts cover everything in stock, whatever is searched for or filtered.
  const summary = await stock
    .select([
      sql<number>`count(*)`.as('trackedSkus'),
      sql<number>`coalesce(sum(v.available_qty), 0)`.as('totalUnits'),
      sql<number>`count(*) FILTER (WHERE ${stockStatus} = 'low')`.as('lowStockCount'),
      sql<number>`count(*) FILTER (WHERE ${stockStatus} = 'out')`.as('outOfStockCount'),
    ])
    .executeTakeFirstOrThrow();

  let matching = stock;
  if (query.search) {
    const pattern = containsPattern(query.search);
    matching = matching.where((eb) => eb.or([eb('p.name', 'ilike', pattern), eb(sql`v.sku::text`, 'ilike', pattern)]));
  }
  if (query.filter !== 'all') matching = matching.where(stockStatus, '=', query.filter);

  const page = await paginate(
    query,
    async () => (await matching.select(sql<number>`count(*)`.as('n')).executeTakeFirstOrThrow()).n,
    (limit, offset) =>
      matching
        .select([
          'v.id as variantId', 'p.id as productId', 'p.name as productName', 'p.status as productStatus', 'v.sku',
          'v.options', 'v.available_qty as stockQty', 'v.on_hand_qty as onHandQty', 'v.low_stock_threshold as lowStockThreshold',
          'v.is_active as isActive', 'v.updated_at', stockStatus.as('stockStatus'),
          reservedAs('held').as('reservedUnpaid'), reservedAs('committed').as('reservedToDispatch'),
        ])
        .orderBy('v.available_qty')
        .orderBy('p.name')
        .orderBy('v.sort_order')
        .orderBy('v.id')
        .limit(limit)
        .offset(offset)
        .execute(),
  );
  return {
    ...page,
    items: page.items.map(({ updated_at, ...item }) => ({ ...item, updatedAt: updated_at.toISOString() })),
    summary,
  };
}

export async function listMovements(db: Database, query: z.output<typeof movementsQuery>) {
  const matching = db
    .selectFrom('inventory_movements as m')
    .innerJoin('product_variants as v', 'v.id', 'm.variant_id')
    .innerJoin('products as p', 'p.id', 'v.product_id')
    .leftJoin('users as u', 'u.id', 'm.actor_user_id')
    .where((eb) => {
      const filters: Expression<SqlBool>[] = [];
      if (query.variantId) filters.push(eb('m.variant_id', '=', query.variantId));
      if (query.productId) filters.push(eb('v.product_id', '=', query.productId));
      return eb.and(filters);
    });

  const page = await paginate(
    query,
    async () => (await matching.select(sql<number>`count(*)`.as('n')).executeTakeFirstOrThrow()).n,
    (limit, offset) =>
      matching
        .select([
          'm.id', 'm.variant_id', 'p.id as product_id', 'p.name as product_name', 'v.sku', 'v.options', 'm.kind',
          'm.delta', 'm.qty_before', 'm.qty_after',
          'm.reserved_delta', 'm.reserved_before', 'm.reserved_after', 'm.reason', 'm.created_at', 'u.id as actor_id',
          'u.full_name as actor_name',
        ])
        .orderBy('m.created_at', 'desc')
        .orderBy('m.id')
        .limit(limit)
        .offset(offset)
        .execute(),
  );
  return {
    ...page,
    items: page.items.map((m): z.infer<typeof movementResponse> => ({
      id: m.id,
      variantId: m.variant_id,
      productId: m.product_id,
      productName: m.product_name,
      sku: m.sku,
      options: m.options,
      kind: m.kind,
      delta: m.delta,
      qtyBefore: m.qty_before,
      qtyAfter: m.qty_after,
      reservedDelta: m.reserved_delta,
      reservedBefore: m.reserved_before,
      reservedAfter: m.reserved_after,
      reason: m.reason,
      actor: m.actor_id === null ? null : { id: m.actor_id, fullName: m.actor_name ?? '' },
      createdAt: m.created_at.toISOString(),
    })),
  };
}
