import { Router } from 'express';
import type { Database } from '../../db/pool.ts';
import { sendOk } from '../../http/responses.ts';
import { parseId, parseInput } from '../../http/validate.ts';
import { AppError } from '../../lib/errors.ts';
import { currentUser } from '../auth/auth.guards.ts';
import type { ImageStorage } from '../media/image-storage.ts';
import { createOrderCookies } from './order-access.ts';
import type { OrderEmailSender } from './order-email-sender.ts';
import { createOrderReader } from './orders.reader.ts';
import { cancelOrderBody, listOrdersQuery } from './orders.schemas.ts';
import { cancelOwnOrder } from './orders.service.ts';

/** A signed-in customer's own orders. Guests' links are in guest-orders.routes.ts. */
export function createOrderRouter(db: Database, images: ImageStorage, publicOrigin: string, emails: OrderEmailSender): Router {
  const orders = createOrderReader(db, images);
  const cookies = createOrderCookies(db, publicOrigin);
  const router = Router();

  router.get('/orders', async (req, res) => {
    const user = currentUser(req);
    sendOk(res, await orders.listOwn(user.id, parseInput(listOrdersQuery, req.query)));
  });
  router.get('/orders/:id', async (req, res) => {
    const id = parseId(req.params.id).toLowerCase();
    // A browser that placed this order as a guest, or opened its link, may view it, signed in or not.
    if (await cookies.allows(req, id)) return sendOk(res, await orders.getAsGuest(id));
    if (!req.user) throw new AppError('UNAUTHENTICATED', 'Please sign in, or open the link in your order email.');
    sendOk(res, await orders.getOwn(req.user.id, id));
  });
  router.post('/orders/:id/cancel', async (req, res) => {
    const user = currentUser(req);
    const id = parseId(req.params.id);
    parseInput(cancelOrderBody, req.body);
    await cancelOwnOrder(db, user.id, id);
    emails.sendSoon();
    sendOk(res, await orders.getOwn(user.id, id));
  });
  return router;
}
