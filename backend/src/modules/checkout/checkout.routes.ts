import { Router } from 'express';
import type { Database } from '../../db/pool.ts';
import { clientAddress, consumeLimit, type LimitRule } from '../../http/rate-limit.ts';
import { sendOk } from '../../http/responses.ts';
import { parseInput } from '../../http/validate.ts';
import { cartOwnerOf, createCartCookie } from '../cart/cart.owner.ts';
import type { ImageStorage } from '../media/image-storage.ts';
import { createOrderCookies, issueViewCookie } from '../orders/order-access.ts';
import type { OrderEmailSender } from '../orders/order-email-sender.ts';
import { createOrderReader } from '../orders/orders.reader.ts';
import type { PaymentMethod } from '../orders/payment-methods.ts';
import { placeOrderBody, placeOrderHeaders, quoteBody } from './checkout.schemas.ts';
import { createCheckoutService } from './checkout.service.ts';

export const NEW_ORDER_LIMIT: LimitRule = { scope: 'order-ip', limit: 20, windowSeconds: 60 * 60 };

export function createCheckoutRouter(
  db: Database, images: ImageStorage, publicOrigin: string, methods: readonly PaymentMethod[], emails: OrderEmailSender, tellShop: boolean,
): Router {
  const checkout = createCheckoutService(db, images, methods, tellShop);
  const orders = createOrderReader(db, images);
  const cookie = createCartCookie(publicOrigin);
  const orderCookies = createOrderCookies(db, publicOrigin);
  const router = Router();

  router.post('/checkout/quote', async (req, res) => {
    sendOk(res, await checkout.quote(cartOwnerOf(req, cookie), parseInput(quoteBody, req.body)));
  });

  router.post('/orders', async (req, res) => {
    const { 'idempotency-key': key } = parseInput(placeOrderHeaders, req.headers);
    const input = parseInput(placeOrderBody, req.body);
    const id = await checkout.place(cartOwnerOf(req, cookie), req.user, input, key, () =>
      consumeLimit(db, NEW_ORDER_LIMIT, clientAddress(req.ip)));
    // Also for a repeat, whose first reply may have been lost. It took the guest's cart cookie and key to get here.
    if (!req.user) orderCookies.write(res, id, await issueViewCookie(db, id));
    emails.sendSoon();
    sendOk(res, await orders.get(id), 201);
  });

  return router;
}
