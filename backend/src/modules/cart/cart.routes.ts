import { Router, type Request, type Response } from 'express';
import type { Database } from '../../db/pool.ts';
import { clientAddress, consumeLimit, type LimitRule } from '../../http/rate-limit.ts';
import { sendOk } from '../../http/responses.ts';
import { TokenCookie } from '../../http/token-cookie.ts';
import { parseId, parseInput } from '../../http/validate.ts';
import { currentUser } from '../auth/auth.guards.ts';
import type { ImageStorage } from '../media/image-storage.ts';
import { addItemBody, addItemHeaders, updateItemBody } from './cart.schemas.ts';
import { createCartService, type CartChange, type CartOwner } from './cart.service.ts';

/** Stops scripts filling the database. Generous, because many customers share mobile addresses. */
export const NEW_GUEST_CART_LIMIT: LimitRule = { scope: 'guest-cart-ip', limit: 300, windowSeconds: 60 * 60 };

export function createCartRouter(db: Database, images: ImageStorage, publicOrigin: string): Router {
  const carts = createCartService(db, images);
  const cookie = new TokenCookie('veyora_cart', publicOrigin);
  const router = Router();

  function ownerOf(req: Request): CartOwner | null {
    if (req.user) return { userId: req.user.id };
    const guestToken = cookie.read(req);
    return guestToken ? { guestToken } : null;
  }

  function sendChange(res: Response, { cart, guestCookie }: CartChange, status = 200): void {
    if (guestCookie) cookie.write(res, guestCookie);
    sendOk(res, cart, status);
  }

  router.get('/cart', async (req, res) => {
    const guestToken = cookie.read(req);
    const guestCartExists = guestToken !== null && (await carts.exists({ guestToken }));
    if (guestToken && !guestCartExists) cookie.clear(res);
    const canMerge = req.user !== undefined && guestCartExists && (await carts.hasItems({ guestToken }));
    sendOk(res, await carts.get(ownerOf(req), canMerge));
  });

  router.post('/cart/items', async (req, res) => {
    const input = parseInput(addItemBody, req.body);
    const { 'idempotency-key': key } = parseInput(addItemHeaders, req.headers);
    const owner = ownerOf(req);
    if (!req.user && !(owner && (await carts.exists(owner)))) {
      await consumeLimit(db, NEW_GUEST_CART_LIMIT, clientAddress(req.ip));
    }
    sendChange(res, await carts.add(owner, input, key), 201);
  });

  router.patch('/cart/items/:id', async (req, res) => {
    const { quantity } = parseInput(updateItemBody, req.body);
    sendChange(res, await carts.setQuantity(ownerOf(req), parseId(req.params.id), quantity));
  });

  router.delete('/cart/items/:id', async (req, res) => {
    sendChange(res, await carts.remove(ownerOf(req), parseId(req.params.id)));
  });

  router.delete('/cart', async (req, res) => sendChange(res, await carts.remove(ownerOf(req), null)));

  router.post('/cart/merge', async (req, res) => {
    const user = currentUser(req);
    const guestToken = cookie.read(req);
    const result = await carts.merge(user.id, guestToken);
    if (guestToken) cookie.clear(res);
    sendOk(res, result);
  });

  return router;
}
