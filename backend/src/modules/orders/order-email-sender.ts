import { sql } from 'kysely';
import type { Database } from '../../db/pool.ts';
import type { OrderEmailRow, OrderRow } from '../../db/schema.ts';
import type { Background } from '../../lib/background.ts';
import type { Logger } from '../../lib/logger.ts';
import type { Mailer, MailMessage } from '../../mail/mailer.ts';
import { endCancelLinks, issueToken } from './order-access.ts';
import { appliedArrangements } from './arrangements.ts';
import * as shopEmails from './order-emails.ts';
import * as reviewEmails from './review-emails.ts';
import { customerCanCancel } from './orders.reader.ts';

const { markIfTest } = shopEmails;

const MINUTE = 60;
const HOUR = 60 * MINUTE;
/** Seconds to wait after each failed attempt. After the last one the email is marked as failed: about a day in all. */
export const RETRY_AFTER = [MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 6 * HOUR, 12 * HOUR];
const MAX_ATTEMPTS = RETRY_AFTER.length + 1;
/** Longer than sending can take. If this process dies, another one takes over after this. */
const TAKEOVER_SECONDS = 5 * MINUTE;
/** A cancellation link that arrives long after it was asked for would only confuse. */
const CANCEL_LINK_WANTED_MS = 30 * MINUTE * 1000;

export interface OrderEmailDependencies {
  db: Database;
  mailer: Mailer;
  background: Background;
  publicOrigin: string;
  logger: Logger;
  /** Who at the shop is told about new orders. None: nobody is. */
  orderAlertEmails?: readonly string[] | undefined;
  /** The shop is only being shown: every order is fictional, and its emails say so. Required, so that no caller can forget it. */
  reviewMode: boolean;
}

/** A short code for the log and database. The full error could contain the address or the message. */
export function describeError(err: unknown): { code: string; isPermanent: boolean } {
  const { code, responseCode } = (typeof err === 'object' && err !== null ? err : {}) as { code?: unknown; responseCode?: unknown };
  const name = typeof code === 'string' && /^[A-Z0-9_]{1,30}$/.test(code) ? code : 'UNKNOWN';
  const smtp = typeof responseCode === 'number' ? responseCode : null;
  return {
    code: smtp === null ? name : `${name} ${smtp}`,
    // 5xx about this address or message: trying again cannot help. A refused login is
    // our own setting, which can be corrected, so that is tried again.
    isPermanent: smtp !== null && smtp >= 500 && smtp < 600 && (name === 'EENVELOPE' || name === 'EMESSAGE'),
  };
}

export function createOrderEmailSender({ db, mailer, background, publicOrigin, logger, orderAlertEmails = [], reviewMode }: OrderEmailDependencies) {
  const texts = reviewMode ? reviewEmails : shopEmails;

  /** Takes one due email. Others skip it until the takeover time, so two processes never send the same one. */
  const claim = (): Promise<OrderEmailRow | undefined> =>
    db
      .updateTable('order_emails')
      .set({ attempts: sql`attempts + 1`, next_attempt_at: sql<Date>`clock_timestamp() + make_interval(secs => ${TAKEOVER_SECONDS})` })
      .where('id', '=', (eb) =>
        eb.selectFrom('order_emails').select('id').where('status', '=', 'due').where('next_attempt_at', '<=', sql<Date>`now()`)
          .orderBy('next_attempt_at').limit(1).forUpdate().skipLocked())
      .returningAll()
      .executeTakeFirst();

  /** Only if this attempt is still the current one. */
  const update = (email: OrderEmailRow, to: { status?: OrderEmailRow['status']; finished_at?: ReturnType<typeof sql<Date>>; next_attempt_at?: ReturnType<typeof sql<Date>>; last_error?: string }) =>
    db.updateTable('order_emails').set(to).where('id', '=', email.id).where('status', '=', 'due').where('attempts', '=', email.attempts).execute();
  const finish = (email: OrderEmailRow, status: 'sent' | 'failed' | 'skipped', last_error?: string) =>
    update(email, { status, finished_at: sql<Date>`clock_timestamp()`, ...(last_error ? { last_error } : {}) });

  /** The message as things are now, or null if it is no longer true. */
  const prepare = (email: OrderEmailRow): Promise<MailMessage | null> =>
    db.transaction().execute(async (tx) => {
      // Locked, so it cannot be cancelled or expire while a link for it is made.
      const order = await tx.selectFrom('orders').selectAll().where('id', '=', email.order_id).forUpdate().executeTakeFirstOrThrow();
      const current = await tx.selectFrom('order_emails').select('id').where('id', '=', email.id).where('status', '=', 'due').where('attempts', '=', email.attempts).executeTakeFirst();
      if (!current || !isStillTrue(email, order)) return null;
      if (email.kind === 'cancel_link') {
        await endCancelLinks(tx, order.id); // From an earlier attempt.
        return markIfTest(order, texts.cancelLinkEmail(order, publicOrigin, (await issueToken(tx, order.id, 'cancel_link')).token));
      }
      // A later arrangement has its own email, and this one would contradict it.
      const arrangement = email.kind === 'delivery_changed' ? (await appliedArrangements(tx, [order.id])).at(-1) : undefined;
      if (email.kind === 'delivery_changed' && arrangement?.eventId !== email.event_id) return null;

      const items = () => tx.selectFrom('order_items').selectAll().where('order_id', '=', order.id).orderBy('product_name').orderBy('sku').execute();
      if (email.kind === 'shop_new_order') {
        // The setting may have been emptied since the order was placed.
        return orderAlertEmails.length > 0 ? markIfTest(order, texts.shopNewOrderEmail(order, await items(), publicOrigin, orderAlertEmails)) : null;
      }

      const token = order.user_id ? null : (await issueToken(tx, order.id, 'view_link')).token;
      if (email.kind === 'order_link') return token ? markIfTest(order, texts.orderLinkEmail(order, publicOrigin, token)) : null;
      if (arrangement) return markIfTest(order, texts.deliveryChangedEmail(order, arrangement.arrangement, publicOrigin, token));
      const write = { order_received: texts.orderReceivedEmail, order_cancelled: texts.orderCancelledEmail, order_shipped: texts.orderShippedEmail, order_returned: texts.orderReturnedEmail }[email.kind as 'order_received'];
      return markIfTest(order, write(order, await items(), publicOrigin, token));
    });

  async function sendOne(email: OrderEmailRow): Promise<void> {
    const about = { emailId: email.id, orderId: email.order_id, kind: email.kind, attempt: email.attempts };
    const attempt = email.attempts - email.attempts_before; // Since it was last sent again.
    if (attempt > MAX_ATTEMPTS) {
      // The process died during the last attempt.
      await finish(email, 'failed', 'INTERRUPTED');
      logger.error(about, 'Gave up on an order email');
      return;
    }
    let problem: { code: string; isPermanent: boolean };
    try {
      const message = await prepare(email);
      if (!message) return void (await finish(email, 'skipped'));
      await mailer.send(message);
      return void (await finish(email, 'sent'));
    } catch (err) {
      problem = describeError(err);
    }
    const wait = RETRY_AFTER[attempt - 1];
    if (problem.isPermanent || wait === undefined) {
      await finish(email, 'failed', problem.code);
      logger.error({ ...about, reason: problem.code }, 'Gave up on an order email');
    } else {
      await update(email, { next_attempt_at: sql<Date>`clock_timestamp() + make_interval(secs => ${wait})`, last_error: problem.code });
      logger.warn({ ...about, reason: problem.code }, 'An order email failed and will be tried again');
    }
  }

  /** Sends everything that is due. Any number of these may run at once. Stops early when the server is stopping. */
  async function sendDue(): Promise<number> {
    let handled = 0;
    while (!background.isStopping) {
      const email = await claim();
      if (!email) break;
      await sendOne(email);
      handled += 1;
    }
    return handled;
  }

  return {
    sendDue,
    /** After the response. If it fails or never runs, the timer in server.ts finds the email. */
    sendSoon: () => background.run('order-emails', sendDue),
  };
}
export type OrderEmailSender = ReturnType<typeof createOrderEmailSender>;

function isStillTrue(email: OrderEmailRow, order: OrderRow): boolean {
  switch (email.kind) {
    case 'order_received':
      // "Pay by ..." must not arrive after the deadline or the cancellation, which has its own email.
      return order.status !== 'cancelled' && !(customerCanCancel(order) && order.expires_at !== null && order.expires_at.getTime() <= Date.now());
    case 'order_cancelled':
      return order.status === 'cancelled';
    case 'order_shipped':
      return order.status === 'shipped' || order.status === 'delivered';
    case 'delivery_changed':
      return order.status !== 'cancelled' && order.status !== 'returned';
    case 'order_returned':
      return order.status === 'returned';
    case 'shop_new_order':
      return order.status !== 'cancelled';
    case 'cancel_link':
      return customerCanCancel(order) && Date.now() - email.created_at.getTime() < CANCEL_LINK_WANTED_MS;
    case 'order_link':
      return true;
  }
}
