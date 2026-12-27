import type { Database } from './pool.ts';
import type { VariantRow } from './schema.ts';

/**
 * Every transaction takes the locks it needs in this order, skipping the rest:
 *
 *   1. carts: the guest's, then the account's
 *   2. the order, if it already exists
 *   3. products
 *   4. variants: all that will be touched, before changing any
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
