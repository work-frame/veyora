import { sql } from 'kysely';
import type { z } from 'zod';
import { lockVariants } from '../../db/locks.ts';
import type { Database } from '../../db/pool.ts';
import { runTransaction } from '../../db/transaction.ts';
import { AppError } from '../../lib/errors.ts';
import { createToken, hashToken } from '../auth/tokens.ts';
import type { ImageStorage } from '../media/image-storage.ts';
import { MAX_LINES, MAX_QUANTITY, type addItemBody, type CartResponse, type MergeResponse } from './cart.schemas.ts';
import { viewCart } from './cart.view.ts';

const GUEST_CART_DAYS = 30;

/** Always taken from the session or cookie, never from anything the request names. */
export type CartOwner = { userId: string } | { guestToken: string };

export interface GuestCookie {
  token: string;
  expiresAt: Date;
}

export interface CartChange {
  cart: CartResponse;
  /** Present for guests: the cookie to send, with its expiry renewed. */
  guestCookie: GuestCookie | null;
}

const guestExpiry = () => new Date(Date.now() + GUEST_CART_DAYS * 24 * 60 * 60_000);

/** The only way to reach a cart. Expired guest carts do not exist as far as callers can tell. */
const ownedCart = (tx: Database, owner: CartOwner) => {
  const carts = tx.selectFrom('carts').select('id');
  return 'userId' in owner
    ? carts.where('user_id', '=', owner.userId)
    : carts.where('guest_token_hash', '=', hashToken(owner.guestToken)).where('expires_at', '>', sql<Date>`now()`);
};

/** Changes to one cart queue here. Placing an order takes the same lock. */
export const lockCart = async (tx: Database, owner: CartOwner) =>
  (await ownedCart(tx, owner).forUpdate().executeTakeFirst())?.id ?? null;

/** Null if this customer has no cart. */
export const findCart = async (db: Database, owner: CartOwner): Promise<string | null> =>
  (await ownedCart(db, owner).executeTakeFirst())?.id ?? null;

/** The last step of placing an order. The cart must already be locked. */
export async function emptyCart(tx: Database, cartId: string): Promise<void> {
  await tx.deleteFrom('cart_items').where('cart_id', '=', cartId).execute();
}

export function createCartService(db: Database, images: ImageStorage) {
  async function lockUserCart(tx: Database, userId: string): Promise<string> {
    await tx.insertInto('carts').values({ user_id: userId }).onConflict((oc) => oc.column('user_id').doNothing()).execute();
    return (await ownedCart(tx, { userId }).forUpdate().executeTakeFirstOrThrow()).id;
  }

  async function renew(tx: Database, cartId: string, owner: CartOwner): Promise<GuestCookie | null> {
    const guestCookie = 'guestToken' in owner ? { token: owner.guestToken, expiresAt: guestExpiry() } : null;
    await tx.updateTable('carts').set({ expires_at: guestCookie?.expiresAt ?? null }).where('id', '=', cartId).execute();
    return guestCookie;
  }

  const findVariant = (tx: Database, variantId: string) =>
    tx
      .selectFrom('product_variants as v')
      .innerJoin('products as p', 'p.id', 'v.product_id')
      .select(['v.price_kobo', 'v.available_qty', sql<boolean>`p.status = 'active' AND v.is_active`.as('on_sale')])
      .where('v.id', '=', variantId)
      .executeTakeFirst();

  const itemsOf = (tx: Database, cartId: string) =>
    tx.selectFrom('cart_items').selectAll().where('cart_id', '=', cartId).orderBy('created_at').orderBy('variant_id').execute();

  function assertQuantity(quantity: number, stock: number, alreadyInCart = 0): void {
    if (stock === 0) throw new AppError('OUT_OF_STOCK', 'This item is currently out of stock.');
    const inCart = alreadyInCart > 0 ? ` You already have ${alreadyInCart} in your cart.` : '';
    if (quantity > stock) throw new AppError('OUT_OF_STOCK', `Only ${stock} available in stock.${inCart}`);
    if (quantity > MAX_QUANTITY) throw new AppError('CONFLICT', `You can order up to ${MAX_QUANTITY} of an item.${inCart}`);
  }

  /** True if this exact request was already handled. */
  async function isRepeat(tx: Database, cartId: string, key: string, input: z.output<typeof addItemBody>): Promise<boolean> {
    const added = await tx
      .insertInto('cart_add_requests')
      .values({ cart_id: cartId, key, variant_id: input.variantId, quantity: input.quantity })
      .onConflict((oc) => oc.doNothing())
      .returning('key')
      .executeTakeFirst();
    if (added) return false;
    const earlier = await tx
      .selectFrom('cart_add_requests')
      .selectAll()
      .where('cart_id', '=', cartId)
      .where('key', '=', key)
      .executeTakeFirstOrThrow();
    if (earlier.variant_id !== input.variantId || earlier.quantity !== input.quantity) {
      throw new AppError('CONFLICT', 'This Idempotency-Key was already used for a different request.');
    }
    return true;
  }

  return {
    async exists(owner: CartOwner): Promise<boolean> {
      return (await ownedCart(db, owner).executeTakeFirst()) !== undefined;
    },

    /** Never creates a cart, so visitors who only browse leave nothing behind. */
    async get(owner: CartOwner | null, canMergeGuestCart = false): Promise<CartResponse> {
      const cart = owner && (await ownedCart(db, owner).executeTakeFirst());
      return viewCart(db, images, cart?.id ?? null, canMergeGuestCart);
    },

    async hasItems(owner: CartOwner): Promise<boolean> {
      const item = await db
        .selectFrom('cart_items')
        .select('variant_id')
        .where('cart_id', 'in', ownedCart(db, owner))
        .limit(1)
        .executeTakeFirst();
      return item !== undefined;
    },

    /** Creates the cart if needed. A guest whose token is unknown or expired always gets a new one. */
    async add(owner: CartOwner | null, input: z.output<typeof addItemBody>, key?: string): Promise<CartChange> {
      return db.transaction().execute(async (tx) => {
        let current = owner;
        let cartId = current && ('userId' in current ? await lockUserCart(tx, current.userId) : await lockCart(tx, current));
        if (!current || !cartId) {
          const { token, hash } = createToken();
          current = { guestToken: token };
          const created = await tx
            .insertInto('carts')
            .values({ guest_token_hash: hash, expires_at: guestExpiry() })
            .returning('id')
            .executeTakeFirstOrThrow();
          cartId = created.id;
        }

        if (!(key && (await isRepeat(tx, cartId, key, input)))) {
          const variant = await findVariant(tx, input.variantId);
          if (!variant?.on_sale) throw new AppError('NOT_FOUND', 'This product is no longer available.');
          const items = await itemsOf(tx, cartId);
          const existing = items.find((item) => item.variant_id === input.variantId);
          const quantity = (existing?.quantity ?? 0) + input.quantity;
          assertQuantity(quantity, variant.available_qty, existing?.quantity);
          if (existing) {
            await tx.updateTable('cart_items').set({ quantity }).where('cart_id', '=', cartId).where('variant_id', '=', input.variantId).execute();
          } else {
            if (items.length >= MAX_LINES) throw new AppError('CONFLICT', `Your cart can hold up to ${MAX_LINES} different items.`);
            await tx
              .insertInto('cart_items')
              .values({ cart_id: cartId, variant_id: input.variantId, quantity, price_when_added_kobo: variant.price_kobo })
              .execute();
          }
        }
        const guestCookie = await renew(tx, cartId, current);
        return { cart: await viewCart(tx, images, cartId), guestCookie };
      });
    },

    async setQuantity(owner: CartOwner | null, variantId: string, quantity: number): Promise<CartChange> {
      return db.transaction().execute(async (tx) => {
        const cartId = owner && (await lockCart(tx, owner));
        const item = cartId && (await itemsOf(tx, cartId)).find((i) => i.variant_id === variantId);
        if (!owner || !cartId || !item) throw new AppError('NOT_FOUND', 'Item not found in cart.');
        const variant = await findVariant(tx, variantId);
        if (!variant?.on_sale) throw new AppError('CONFLICT', 'This item is no longer available. Please remove it.');
        assertQuantity(quantity, variant.available_qty);
        await tx.updateTable('cart_items').set({ quantity }).where('cart_id', '=', cartId).where('variant_id', '=', variantId).execute();
        const guestCookie = await renew(tx, cartId, owner);
        return { cart: await viewCart(tx, images, cartId), guestCookie };
      });
    },

    /** Removes one item, or all of them. Succeeds if there was nothing to remove. */
    async remove(owner: CartOwner | null, variantId: string | null): Promise<CartChange> {
      return db.transaction().execute(async (tx) => {
        const cartId = owner && (await lockCart(tx, owner));
        if (!owner || !cartId) return { cart: await viewCart(tx, images, null), guestCookie: null };
        await tx
          .deleteFrom('cart_items')
          .where('cart_id', '=', cartId)
          .$if(variantId !== null, (qb) => qb.where('variant_id', '=', variantId))
          .execute();
        const guestCookie = await renew(tx, cartId, owner);
        return { cart: await viewCart(tx, images, cartId), guestCookie };
      });
    },

    /** Moves the guest cart into the account's cart. The rules are in docs/backend-architecture.md. */
    async merge(userId: string, guestToken: string | null): Promise<MergeResponse> {
      return runTransaction(db, async (tx) => {
        // Always guest first, then account, so two merges cannot deadlock.
        // A second merge waits here, then finds the guest cart gone.
        const guestCartId = guestToken && (await lockCart(tx, { guestToken }));
        if (!guestCartId) return { cart: await viewCart(tx, images, await lockCart(tx, { userId })), adjustments: [] };

        const cartId = await lockUserCart(tx, userId);
        const variantIds = (await itemsOf(tx, guestCartId)).map((item) => item.variant_id);
        if (variantIds.length > 0) await lockVariants(tx, { ids: variantIds }, 'reference');
        const own = new Map((await itemsOf(tx, cartId)).map((item) => [item.variant_id, item.quantity]));
        const guestItems = await tx
          .selectFrom('cart_items as i')
          .innerJoin('product_variants as v', 'v.id', 'i.variant_id')
          .innerJoin('products as p', 'p.id', 'v.product_id')
          .select([
            'i.variant_id', 'i.quantity', 'i.price_when_added_kobo', 'i.created_at', 'v.options', 'v.available_qty', 'p.name',
            sql<boolean>`p.status = 'active' AND v.is_active`.as('on_sale'),
          ])
          .where('i.cart_id', '=', guestCartId)
          .orderBy('i.created_at')
          .orderBy('i.variant_id')
          .execute();

        const adjustments: MergeResponse['adjustments'] = [];
        for (const item of guestItems) {
          const before = own.get(item.variant_id);
          const requestedQuantity = (before ?? 0) + item.quantity;
          const report = (reason: MergeResponse['adjustments'][number]['reason'], quantity: number) =>
            adjustments.push({ variantId: item.variant_id, name: item.name, options: item.options, reason, requestedQuantity, quantity });

          if (!item.on_sale || item.available_qty === 0) {
            report(item.on_sale ? 'out_of_stock' : 'unavailable', before ?? 0);
            continue;
          }
          if (before === undefined && own.size >= MAX_LINES) {
            report('cart_full', 0);
            continue;
          }
          const quantity = Math.min(requestedQuantity, item.available_qty, MAX_QUANTITY);
          if (quantity < requestedQuantity) report(item.available_qty <= MAX_QUANTITY ? 'limited_stock' : 'quantity_limit', quantity);
          await tx
            .insertInto('cart_items')
            .values({
              cart_id: cartId,
              variant_id: item.variant_id,
              quantity,
              price_when_added_kobo: item.price_when_added_kobo,
              created_at: item.created_at,
            })
            .onConflict((oc) => oc.columns(['cart_id', 'variant_id']).doUpdateSet({ quantity }))
            .execute();
          own.set(item.variant_id, quantity);
        }
        await tx.deleteFrom('carts').where('id', '=', guestCartId).execute();
        await renew(tx, cartId, { userId });
        return { cart: await viewCart(tx, images, cartId), adjustments };
      });
    },
  };
}

export async function purgeExpiredCarts(db: Database): Promise<void> {
  await db.deleteFrom('carts').where('expires_at', '<=', sql<Date>`now()`).execute();
  await db.deleteFrom('cart_add_requests').where('created_at', '<=', sql<Date>`now() - interval '1 day'`).execute();
}
