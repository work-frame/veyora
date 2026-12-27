import type { Database } from './pool.ts';
import type { DeliveryAreaRow, DeliveryMethodRow, DeliveryStateRow, VariantRow } from './schema.ts';

/**
 * Every transaction takes the locks it needs in this order, skipping the rest:
 *
 *   1. carts: the guest's, then the account's
 *   2. the order, if it already exists
 *   3. products
 *   4. variants: all that will be touched, before changing any
 *   5. delivery: states, areas, methods, then rates
 *
 * Rows of one kind are locked in ID order. Two transactions that lock in
 * different orders can each wait for the other, and PostgreSQL then cancels one.
 * This covers rows that exist. For the deadlocks that remain, see transaction.ts.
 *
 * Variants need care because they are also locked indirectly: adding a cart item
 * locks its variant, and removing an image updates the variants that use it.
 */

/** 'change' is for updating the variants or their stock; 'reference' is for adding rows that point at them. */
export function lockVariants(
  tx: Database,
  which: { ids: string[] } | { productId: string },
  purpose: 'change' | 'reference',
): Promise<VariantRow[]> {
  const variants = tx.selectFrom('product_variants').selectAll().orderBy('id');
  const chosen = 'ids' in which ? variants.where('id', 'in', which.ids) : variants.where('product_id', '=', which.productId);
  return (purpose === 'change' ? chosen.forUpdate() : chosen.forKeyShare()).execute();
}

/** Keeps products on sale, with their names and images as they are, while an order copies them. Orders share this lock. */
export async function lockProductsForOrder(tx: Database, ids: string[]): Promise<void> {
  await tx.selectFrom('products').select('id').where('id', 'in', ids).orderBy('id').forShare().execute();
}

/**
 * Delivery rows, in the agreed order. 'read' keeps them as they are until the
 * transaction ends without making other readers wait; 'change' is for editing them.
 * Whoever changes an area locks its state for 'change', so holding a state for
 * 'read' also keeps its list of areas as it is.
 */
type DeliveryLock = 'read' | 'change';

export function lockDeliveryStates(tx: Database, states: string[], purpose: DeliveryLock): Promise<DeliveryStateRow[]> {
  const rows = tx.selectFrom('delivery_states').selectAll().where('state', 'in', states).orderBy('state');
  return (purpose === 'change' ? rows.forUpdate() : rows.forShare()).execute();
}

export function lockDeliveryAreas(tx: Database, which: { ids: string[] } | { state: string }, purpose: DeliveryLock): Promise<DeliveryAreaRow[]> {
  const areas = tx.selectFrom('delivery_areas').selectAll().orderBy('id');
  const chosen = 'ids' in which ? areas.where('id', 'in', which.ids) : areas.where('state', '=', which.state);
  return (purpose === 'change' ? chosen.forUpdate() : chosen.forShare()).execute();
}

export function lockDeliveryMethods(tx: Database, ids: string[], purpose: DeliveryLock): Promise<DeliveryMethodRow[]> {
  const rows = tx.selectFrom('delivery_methods').selectAll().where('id', 'in', ids).orderBy('id');
  return (purpose === 'change' ? rows.forUpdate() : rows.forShare()).execute();
}
