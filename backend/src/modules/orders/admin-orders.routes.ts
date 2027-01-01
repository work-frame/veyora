import { Router, type Request, type Response } from 'express';
import type { z } from 'zod';
import type { Database } from '../../db/pool.ts';
import { sendOk } from '../../http/responses.ts';
import { parseId, parseInput } from '../../http/validate.ts';
import { currentUser } from '../auth/auth.guards.ts';
import type { ImageStorage } from '../media/image-storage.ts';
import { createAdminOrderReader } from './admin-orders.reader.ts';
import {
  adminOrdersQuery, arrangementBody, changeStatusBody, correctAddressBody, correctEmailBody, dispatchDetailsBody, endAccessBody, noteBody, recordPaymentBody, resendEmailBody, restockBody,
} from './admin-orders.schemas.ts';
import { createAdminOrderService } from './admin-orders.service.ts';
import type { OrderEmailSender } from './order-email-sender.ts';

/** Mounted inside the admin router, which has already checked the role. */
export function createOrderAdminRouter(db: Database, images: ImageStorage, emails: OrderEmailSender): Router {
  const reader = createAdminOrderReader(db, images);
  const service = createAdminOrderService(db);
  const router = Router();

  /** Each action names its order and administrator from the address and session, and answers with the whole order. */
  const action = <T extends z.ZodType>(body: T, run: (id: string, actorId: string, input: z.output<T>) => Promise<void>) =>
    async (req: Request, res: Response) => {
      const id = parseId(req.params.id);
      await run(id, currentUser(req).id, parseInput(body, req.body));
      emails.sendSoon();
      sendOk(res, await reader.get(id));
    };

  router.get('/orders', async (req, res) => sendOk(res, await reader.list(parseInput(adminOrdersQuery, req.query))));
  router.get('/orders/:id', async (req, res) => sendOk(res, await reader.get(parseId(req.params.id))));
  router.post('/orders/:id/status', action(changeStatusBody, service.changeStatus));
  router.post('/orders/:id/payment', action(recordPaymentBody, service.recordPayment));
  router.post('/orders/:id/restock', action(restockBody, service.restock));
  router.post('/orders/:id/dispatch-details', action(dispatchDetailsBody, service.saveDispatchDetails));
  router.post('/orders/:id/address-correction', action(correctAddressBody, service.correctAddress));
  router.post('/orders/:id/contact-email', action(correctEmailBody, service.correctEmail));
  router.post('/orders/:id/delivery-arrangements', action(arrangementBody, service.recordArrangement));
  router.post('/orders/:id/notes', action(noteBody, service.addNote));
  router.post('/orders/:id/revoke-access', action(endAccessBody, service.endGuestAccess));
  router.post('/orders/:id/emails', action(resendEmailBody, service.resendEmail));
  return router;
}
