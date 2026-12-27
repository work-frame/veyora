import type { Request, Response } from 'express';
import { sql } from 'kysely';
import type { Database } from '../../db/pool.ts';
import type { OrderAccessKind } from '../../db/schema.ts';
import { TokenCookie } from '../../http/token-cookie.ts';
import { createToken, hashToken } from '../auth/tokens.ts';

/**
 * Guests' access to their orders: docs/checkout-design.md, section 14. A token
 * works only for its own order and its own kind. Tokens are found by their
 * SHA-256 hash, so how long a lookup takes says nothing useful about a token.
 */

const LIFETIME: Record<OrderAccessKind, string> = { view_link: '30 days', view_cookie: '24 hours', cancel_link: '30 minutes' };
/** A link can be opened many times. Only the newest cookies of an order are kept. */
const COOKIES_PER_ORDER = 10;

export interface IssuedToken {
  token: string;
  expiresAt: Date;
}

/** The raw token exists only in the return value. */
export async function issueToken(db: Database, orderId: string, kind: OrderAccessKind): Promise<IssuedToken> {
  const { token, hash } = createToken();
  const row = await db
    .insertInto('order_access')
    .values({ order_id: orderId, kind, token_hash: hash, expires_at: sql<Date>`clock_timestamp() + ${LIFETIME[kind]}::interval` })
    .returning('expires_at')
    .executeTakeFirstOrThrow();
  return { token, expiresAt: row.expires_at };
}

const working = (db: Database, token: string, kind: OrderAccessKind) =>
  db
    .selectFrom('order_access')
    .select(['id', 'order_id', 'first_used_at'])
    .where('token_hash', '=', hashToken(token))
    .where('kind', '=', kind)
    .where('expires_at', '>', sql<Date>`now()`);

/**
 * The order a working link belongs to, with the order locked and the link checked
 * again under that lock. Everything that ends links takes the same lock.
 */
export async function lockOrderByLink(tx: Database, token: string, kind: 'view_link' | 'cancel_link'): Promise<{ orderId: string; linkId: number; isFirstUse: boolean } | null> {
  const found = await working(tx, token, kind).executeTakeFirst();
  if (!found) return null;
  await tx.selectFrom('orders').select('id').where('id', '=', found.order_id).forUpdate().execute();
  const link = await working(tx, token, kind).executeTakeFirst();
  return link ? { orderId: link.order_id, linkId: link.id, isFirstUse: link.first_used_at === null } : null;
}

/** Without a lock: for showing what a link is about. */
export const findOrderByLink = async (db: Database, token: string, kind: 'cancel_link'): Promise<string | null> =>
  (await working(db, token, kind).executeTakeFirst())?.order_id ?? null;

export async function issueViewCookie(tx: Database, orderId: string): Promise<IssuedToken> {
  const issued = await issueToken(tx, orderId, 'view_cookie');
  const cookies = tx.selectFrom('order_access').select('id').where('order_id', '=', orderId).where('kind', '=', 'view_cookie');
  await tx.deleteFrom('order_access').where('id', 'in', cookies.orderBy('id', 'desc').limit(1000).offset(COOKIES_PER_ORDER)).execute();
  return issued;
}

/**
 * Exchanges an emailed link for a cookie. The first time a link is opened, older
 * links and all earlier cookies stop working: on opening, not on sending, so an
 * email that never arrives cannot lock the guest out.
 */
export function openViewLink(db: Database, token: string): Promise<{ orderId: string; cookie: IssuedToken } | null> {
  return db.transaction().execute(async (tx) => {
    const link = await lockOrderByLink(tx, token, 'view_link');
    if (!link) return null;
    if (link.isFirstUse) {
      await tx.updateTable('order_access').set({ first_used_at: sql<Date>`now()` }).where('id', '=', link.linkId).execute();
      await tx
        .deleteFrom('order_access')
        .where('order_id', '=', link.orderId)
        .where((eb) => eb.or([eb('kind', '=', 'view_cookie'), eb.and([eb('kind', '=', 'view_link'), eb('id', '<', link.linkId)])]))
        .execute();
    }
    return { orderId: link.orderId, cookie: await issueViewCookie(tx, link.orderId) };
  });
}

export async function endCancelLinks(tx: Database, orderId: string): Promise<void> {
  await tx.deleteFrom('order_access').where('order_id', '=', orderId).where('kind', '=', 'cancel_link').execute();
}

/** Links, browsers and cancellation links. Returns how many there were. The order must be locked. */
export async function endAllAccess(tx: Database, orderId: string): Promise<number> {
  return (await tx.deleteFrom('order_access').where('order_id', '=', orderId).returning('id').execute()).length;
}

/** One cookie for each order, so ordering again does not lose the first one. */
export function createOrderCookies(db: Database, publicOrigin: string) {
  const cookieFor = (orderId: string) => new TokenCookie(`veyora_order_${orderId}`, publicOrigin);
  return {
    write: (res: Response, orderId: string, cookie: IssuedToken) => cookieFor(orderId).write(res, cookie),
    /** Whether this browser may view the order as its guest. */
    async allows(req: Request, orderId: string): Promise<boolean> {
      const token = cookieFor(orderId).read(req);
      if (!token) return false;
      return (await working(db, token, 'view_cookie').where('order_id', '=', orderId).executeTakeFirst()) !== undefined;
    },
  };
}

export async function purgeExpiredOrderAccess(db: Database): Promise<void> {
  await db.deleteFrom('order_access').where('expires_at', '<=', sql<Date>`now()`).execute();
}
