import { Router } from 'express';
import type { Database } from '../../db/pool.ts';
import { clientAddress, consumeLimit, limitFailures, type LimitRule } from '../../http/rate-limit.ts';
import { sendOk } from '../../http/responses.ts';
import { parseId, parseInput } from '../../http/validate.ts';
import type { Background } from '../../lib/background.ts';
import { AppError, RateLimitedError } from '../../lib/errors.ts';
import type { ImageStorage } from '../media/image-storage.ts';
import { cancelByLink, findGuestOrder, requestGuestCancellation } from './guest-orders.service.ts';
import { createOrderCookies, findOrderByLink, openViewLink } from './order-access.ts';
import type { OrderEmailSender } from './order-email-sender.ts';
import { queueOrderLink } from './order-emails.ts';
import { createOrderReader } from './orders.reader.ts';
import { cancelConfirmBody, linkBody, requestLinkBody } from './orders.schemas.ts';

const QUARTER = 15 * 60;
const HOUR = 60 * 60;
export const GUEST_LIMITS = {
  badLinkIp: { scope: 'order-bad-link-ip', limit: 30, windowSeconds: QUARTER },
  linkOrder: { scope: 'order-link-order', limit: 3, windowSeconds: HOUR },
  linkIp: { scope: 'order-link-ip', limit: 10, windowSeconds: HOUR },
  cancelRequestOrder: { scope: 'order-cancel-request-order', limit: 3, windowSeconds: HOUR },
  cancelRequestIp: { scope: 'order-cancel-request-ip', limit: 10, windowSeconds: HOUR },
  cancelConfirmIp: { scope: 'order-cancel-confirm-ip', limit: 10, windowSeconds: QUARTER },
} as const satisfies Record<string, LimitRule>;

/** One answer for unknown, expired, used, replaced and wrong-kind links. */
const invalidLink = () => new AppError('VALIDATION_ERROR', 'This link is invalid or has expired. Please request a new one.');

interface Dependencies {
  db: Database;
  images: ImageStorage;
  publicOrigin: string;
  background: Background;
  emails: OrderEmailSender;
}

/** Guests' own orders. Tokens arrive in the body, never in an address, so they reach no log. */
export function createGuestOrderRouter({ db, images, publicOrigin, background, emails }: Dependencies): Router {
  const orders = createOrderReader(db, images);
  const cookies = createOrderCookies(db, publicOrigin);
  const router = Router();

  router.post('/orders/access', async (req, res) => {
    const { token } = parseInput(linkBody, req.body);
    const opened = await limitFailures(db, GUEST_LIMITS.badLinkIp, clientAddress(req.ip), () => openViewLink(db, token));
    if (!opened) throw invalidLink();
    cookies.write(res, opened.orderId, opened.cookie);
    sendOk(res, await orders.getAsGuest(opened.orderId));
  });

  router.post('/orders/access/request', async (req, res) => {
    const input = parseInput(requestLinkBody, req.body);
    await consumeLimit(db, GUEST_LIMITS.linkIp, clientAddress(req.ip));
    // After the response, so neither its content nor its timing says whether the order exists.
    background.run('order-link-request', async () => {
      const orderId = await findGuestOrder(db, input);
      if (!orderId) return;
      try {
        await consumeLimit(db, GUEST_LIMITS.linkOrder, orderId);
      } catch (err) {
        if (err instanceof RateLimitedError) return;
        throw err;
      }
      await queueOrderLink(db, orderId);
      await emails.sendDue();
    });
    sendOk(res, { message: 'If these details match an order, a new link is on its way to its email address.' }, 202);
  });

  /** Changes nothing about the order: it sends a link to the order's own email address. */
  router.post('/orders/:id/cancel-request', async (req, res) => {
    const id = parseId(req.params.id).toLowerCase();
    if (!(await cookies.allows(req, id))) throw new AppError('UNAUTHENTICATED', 'Open the link in your order email first.');
    await consumeLimit(db, GUEST_LIMITS.cancelRequestIp, clientAddress(req.ip));
    await consumeLimit(db, GUEST_LIMITS.cancelRequestOrder, id);
    await requestGuestCancellation(db, id);
    emails.sendSoon();
    sendOk(res, { message: 'We sent a link to the email address of this order. The order is cancelled only when you confirm there.' }, 202);
  });

  /** For the confirmation page. Does not use the link up, because email scanners open links too. */
  router.post('/orders/cancel-check', async (req, res) => {
    const { token } = parseInput(linkBody, req.body);
    const id = await limitFailures(db, GUEST_LIMITS.badLinkIp, clientAddress(req.ip), () => findOrderByLink(db, token, 'cancel_link'));
    if (!id) throw invalidLink();
    sendOk(res, await orders.getForCancelling(id));
  });

  router.post('/orders/cancel-confirm', async (req, res) => {
    const { token } = parseInput(cancelConfirmBody, req.body);
    await consumeLimit(db, GUEST_LIMITS.cancelConfirmIp, clientAddress(req.ip));
    const orderNumber = await cancelByLink(db, token);
    if (!orderNumber) throw invalidLink();
    emails.sendSoon();
    sendOk(res, { orderNumber, status: 'cancelled' });
  });

  return router;
}
