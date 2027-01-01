import { Router } from 'express';
import type { Database } from '../../db/pool.ts';
import { clientAddress, consumeLimit, type LimitRule } from '../../http/rate-limit.ts';
import { sendOk } from '../../http/responses.ts';
import { parseInput } from '../../http/validate.ts';
import { AppError } from '../../lib/errors.ts';
import type { Mailer } from '../../mail/mailer.ts';
import { describeError } from '../orders/order-email-sender.ts';
import { contactBody } from './contact.schemas.ts';

const HOUR = 60 * 60;
export const CONTACT_LIMITS = {
  ip: { scope: 'contact-ip', limit: 10, windowSeconds: HOUR },
  sender: { scope: 'contact-sender', limit: 3, windowSeconds: HOUR },
  /** So that many computers together cannot fill the shop's mailbox either. */
  everyone: { scope: 'contact-everyone', limit: 100, windowSeconds: HOUR },
} as const satisfies Record<string, LimitRule>;

/**
 * Messages are passed on and not stored: the shop's mailbox is the only copy. So
 * the visitor waits for the mail server, and is told the truth about it.
 */
export function createContactRouter(db: Database, mailer: Mailer, contactEmail: string | undefined): Router {
  const router = Router();

  router.get('/contact', (_req, res) => sendOk(res, { available: contactEmail !== undefined }));

  router.post('/contact', async (req, res) => {
    if (!contactEmail) throw new AppError('SERVICE_UNAVAILABLE', 'Messages cannot be sent from this page yet.');
    const input = parseInput(contactBody, req.body);
    await consumeLimit(db, CONTACT_LIMITS.ip, clientAddress(req.ip));
    await consumeLimit(db, CONTACT_LIMITS.sender, input.email);
    await consumeLimit(db, CONTACT_LIMITS.everyone, '');
    const oneLine = (text: string) => text.replace(/\s+/g, ' ');
    try {
      await mailer.send({
        to: contactEmail,
        replyTo: input.email,
        subject: `Message from the website${input.orderNumber ? ` about ${oneLine(input.orderNumber)}` : ''}`,
        text: `From: ${oneLine(input.name)}
Email: ${input.email} (typed by the visitor, not checked)
Order number: ${oneLine(input.orderNumber) || 'not given'}

${input.message}`,
      });
    } catch (err) {
      // Only a code for the log: the whole error can contain addresses and the message.
      throw new AppError('SERVICE_UNAVAILABLE', 'Your message could not be sent. Please try again later.', undefined, { cause: new Error(`Mail server: ${describeError(err).code}`) });
    }
    sendOk(res, { message: 'Your message has been sent. We answer by email.' });
  });

  return router;
}
