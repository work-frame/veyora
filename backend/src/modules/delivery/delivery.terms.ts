import { sql } from 'kysely';
import type { Database } from '../../db/pool.ts';
import { lockDeliveryAreas, lockDeliveryMethods, lockDeliveryStates } from '../../db/locks.ts';

/** A statewide area is named from its state. "Else" exactly while a named area is switched on: a trigger then renews its terms. */
export function areaNameFor(area: { name: string | null; state: string }, hasNamedAreas: boolean): string {
  return area.name ?? (hasNamedAreas ? `Anywhere else in ${area.state}` : `Anywhere in ${area.state}`);
}

/** Everything about delivery that a customer agrees to and an order copies. */
export interface DeliveryTerms {
  state: string;
  areaId: string;
  areaName: string;
  areaCovers: string;
  methodId: string;
  methodName: string;
  methodDescription: string;
  feeKobo: number;
  minDays: number;
  maxDays: number;
  areaTerms: number;
  methodTerms: number;
  rateTerms: number;
}

/**
 * For placing an order: the current terms, locked so that they cannot change
 * until the order is saved. Null if this is not offered. Lock this last (see
 * locks.ts). Orders share these locks, so they do not wait for each other.
 */
export async function lockDeliveryTerms(tx: Database, areaId: string, methodId: string): Promise<DeliveryTerms | null> {
  // An area never moves to another state, so this needs no lock.
  const place = await tx.selectFrom('delivery_areas').select('state').where('id', '=', areaId).executeTakeFirst();
  if (!place) return null;
  await lockDeliveryStates(tx, [place.state], 'read');
  await lockDeliveryAreas(tx, { ids: [areaId] }, 'read');
  await lockDeliveryMethods(tx, [methodId], 'read');
  await tx
    .selectFrom('delivery_rates')
    .select('area_id')
    .where('area_id', '=', areaId)
    .where('method_id', '=', methodId)
    .forShare()
    .execute();
  // A new statement, so it sees any change that these locks waited for.
  return readDeliveryTerms(tx, areaId, methodId);
}

/** The current terms, for showing a quote. Null if this is not offered. */
export async function readDeliveryTerms(db: Database, areaId: string, methodId: string): Promise<DeliveryTerms | null> {
  const row = await db
    .selectFrom('delivery_rates as r')
    .innerJoin('delivery_areas as a', 'a.id', 'r.area_id')
    .innerJoin('delivery_states as s', 's.state', 'a.state')
    .innerJoin('delivery_methods as m', 'm.id', 'r.method_id')
    .select([
      'a.state', 'a.name', 'a.covers', 'a.terms_version as area_terms', 'm.name as method_name', 'm.description',
      'm.terms_version as method_terms', 'r.fee_kobo', 'r.min_days', 'r.max_days', 'r.terms_version as rate_terms',
      sql<boolean>`EXISTS (SELECT 1 FROM delivery_areas n WHERE n.state = a.state AND n.is_active AND NOT n.is_statewide)`.as('has_named_areas'),
    ])
    .where('r.area_id', '=', areaId)
    .where('r.method_id', '=', methodId)
    .where((eb) => eb.and([eb('s.is_active', '=', true), eb('a.is_active', '=', true), eb('m.is_active', '=', true), eb('r.is_active', '=', true)]))
    .executeTakeFirst();
  if (!row) return null;
  return {
    state: row.state,
    areaId,
    areaName: areaNameFor(row, row.has_named_areas),
    areaCovers: row.covers,
    methodId,
    methodName: row.method_name,
    methodDescription: row.description,
    feeKobo: row.fee_kobo,
    minDays: row.min_days,
    maxDays: row.max_days,
    areaTerms: row.area_terms,
    methodTerms: row.method_terms,
    rateTerms: row.rate_terms,
  };
}

/** Delivery's part of a quote ID. It differs after any material change, but not after a wording edit. */
export const deliveryTermsKey = (t: DeliveryTerms): string =>
  JSON.stringify([t.areaId, t.methodId, t.feeKobo, t.minDays, t.maxDays, t.areaTerms, t.methodTerms, t.rateTerms]);
