import { createApp } from './app.ts';
import { acceptsDemoDelivery, assertServerSecrets, assertShopEnvironment, isThisComputer, type Env } from './config/env.ts';
import { createDatabase } from './db/pool.ts';
import { assertRestrictedRole } from './db/restricted-role.ts';
import { Background } from './lib/background.ts';
import { createLogger } from './lib/logger.ts';
import { createSmtpMailer } from './mail/mailer.ts';
import { createImageStorage } from './modules/media/create-image-storage.ts';
import { purgeExpiredCarts } from './modules/cart/cart.service.ts';
import { purgeExpiredAuthData } from './modules/auth/auth.service.ts';
import { purgeExpiredOrderAccess } from './modules/orders/order-access.ts';
import { createOrderEmailSender } from './modules/orders/order-email-sender.ts';
import { expireOverdueOrders } from './modules/orders/orders.service.ts';
import type { PaymentMethod } from './modules/orders/payment-methods.ts';
import { assertNoTestData } from './modules/orders/test-orders.ts';

const SHUTDOWN_TIMEOUT_MS = 10_000;
const PURGE_INTERVAL_MS = 60 * 60_000;
const ORDER_INTERVAL_MS = 60_000;

/**
 * Runs the API until it is told to stop. `testing` is passed only by
 * src/dev/server.ts, when test orders are allowed. Without it, a database that ever held demonstration data
 * is refused, whatever NODE_ENV says.
 */
export async function startServer(env: Env, testing?: { paymentMethods: readonly PaymentMethod[] }): Promise<void> {
  const logger = createLogger(env);
  try {
    assertShopEnvironment(env); // Before anything connects, and for the development server too.
  } catch (err) {
    logger.fatal({ err }, 'Could not start server');
    process.exitCode = 1;
    return;
  }
  const db = createDatabase(env, logger);
  const background = new Background(logger);
  const mailer = createSmtpMailer(env);
  const images = createImageStorage(env);

  if (!testing) {
    try {
      assertServerSecrets(env);
      await assertNoTestData(db, { acceptsDemoDelivery: acceptsDemoDelivery(env) });
      if (env.NODE_ENV === 'production' || !isThisComputer(env.DATABASE_URL)) await assertRestrictedRole(db);
    } catch (err) {
      logger.fatal({ err }, 'Could not start server');
      await db.destroy();
      process.exitCode = 1;
      return;
    }
  }

  const server = createApp({ env, logger, db, mailer, background, images, ...(testing ? { paymentMethods: testing.paymentMethods } : {}) }).listen(env.PORT, env.HOST, (err) => {
    if (err) {
      logger.fatal({ err }, 'Could not start server');
      process.exit(1);
    }
    logger.info({ address: server.address() }, 'Veyora API listening');
  });

  // Longer than the proxies in front keep a connection, or they now and then use one that was just closed.
  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 125_000;

  const purgeTimer = setInterval(() => {
    background.run('purge-expired-auth-data', () => purgeExpiredAuthData(db));
    background.run('purge-expired-carts', () => purgeExpiredCarts(db));
    background.run('purge-expired-order-access', () => purgeExpiredOrderAccess(db));
  }, PURGE_INTERVAL_MS);

  const orderEmails = createOrderEmailSender({ db, mailer, background, publicOrigin: env.PUBLIC_ORIGIN, logger, orderAlertEmails: env.ORDER_ALERT_EMAILS, reviewMode: env.REVIEW_MODE ?? false });
  const workOnOrders = () => {
    // Separately, so that a slow mail server never delays the release of stock.
    background.run('expire-orders', () => expireOverdueOrders(db, logger));
    orderEmails.sendSoon();
  };
  workOnOrders(); // Deadlines may have passed, and emails may be waiting, since the server last ran.
  const orderTimer = setInterval(workOnOrders, ORDER_INTERVAL_MS);

  let shuttingDown = false;
  function shutdown(signal: string): void {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down');
    clearInterval(purgeTimer);
    clearInterval(orderTimer);
    background.isStopping = true;
    setTimeout(() => {
      logger.error('Shutdown timed out');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS).unref();
    // Lets in-flight requests and emails finish before the pool goes away.
    server.close(async () => {
      await background.idle();
      await db.destroy();
      logger.info('Shutdown complete');
    });
  }
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
