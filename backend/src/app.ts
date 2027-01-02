import express, { Router, type Express } from 'express';
import helmet from 'helmet';
import { confirmsEmails, type Env } from './config/env.ts';
import type { Database } from './db/pool.ts';
import { createErrorHandler, notFoundHandler } from './http/error-handler.ts';
import { createFrontendRouter } from './http/frontend.ts';
import { buildOpenApiDocument } from './http/openapi.ts';
import { requireSameOrigin } from './http/origin-check.ts';
import { requireProxy } from './http/proxy-check.ts';
import { createRequestLogger } from './http/request-logger.ts';
import type { Background } from './lib/background.ts';
import type { Logger } from './lib/logger.ts';
import type { Mailer } from './mail/mailer.ts';
import { createAddressRouter } from './modules/addresses/addresses.routes.ts';
import { createAdminRouter } from './modules/admin.routes.ts';
import { loadSession } from './modules/auth/auth.guards.ts';
import { createCartRouter } from './modules/cart/cart.routes.ts';
import { createCatalogRouter } from './modules/catalog/catalog.routes.ts';
import { createCheckoutRouter } from './modules/checkout/checkout.routes.ts';
import { createContactRouter } from './modules/contact/contact.routes.ts';
import { createAuthRouter } from './modules/auth/auth.routes.ts';
import { AuthKeys } from './modules/auth/keys.ts';
import { SessionCookie } from './modules/auth/sessions.ts';
import { createDeliveryRouter } from './modules/delivery/delivery.routes.ts';
import type { ImageStorage } from './modules/media/image-storage.ts';
import { createMediaRouter } from './modules/media/media.routes.ts';
import { createHealthRouter } from './modules/health/health.routes.ts';
import { createGuestOrderRouter } from './modules/orders/guest-orders.routes.ts';
import { createOrderEmailSender } from './modules/orders/order-email-sender.ts';
import { createOrderRouter } from './modules/orders/orders.routes.ts';
import { PAYMENT_METHODS, type PaymentMethod } from './modules/orders/payment-methods.ts';
import { TEST_ORDER_METHOD_ID } from './modules/orders/test-orders.ts';

export interface AppDependencies {
  env: Pick<Env, 'NODE_ENV' | 'AUTH_SECRET' | 'PROXY_SECRET' | 'TRUST_PROXY_HOPS' | 'PUBLIC_ORIGIN' | 'SERVE_FRONTEND' | 'UPLOAD_DIR' | 'DELIVERY_MAX_FEE_KOBO' | 'ORDER_ALERT_EMAILS' | 'SHOP_ENVIRONMENT' | 'REVIEW_MODE' | 'CONTACT_EMAIL'>;
  logger: Logger;
  db: Database;
  mailer: Mailer;
  background: Background;
  images: ImageStorage;
  /** Only tests and the development server pass this. Otherwise the approved list applies. */
  paymentMethods?: readonly PaymentMethod[];
}

export function createApp({ env, logger, db, mailer, background, images, paymentMethods = PAYMENT_METHODS }: AppDependencies): Express {
  if (env.NODE_ENV === 'production' && paymentMethods.some((m) => m.id === TEST_ORDER_METHOD_ID)) {
    throw new Error('Test orders are not allowed in production.');
  }
  const app = express();
  // With a secret, only Vercel gets in, and it writes the first address itself. Otherwise a
  // number of proxies, counted from the nearest.
  app.set('trust proxy', env.PROXY_SECRET ? true : env.TRUST_PROXY_HOPS);

  // Before helmet, whose API-oriented CSP would block the storefront's images.
  if (env.SERVE_FRONTEND) app.use(createFrontendRouter());

  app.use(createRequestLogger(logger));
  app.use(helmet());
  app.use('/media', createMediaRouter(env.UPLOAD_DIR));
  // API responses may be personal; individual routes can opt in to caching.
  app.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use('/health', createHealthRouter(db, logger, undefined, { environment: env.SHOP_ENVIRONMENT ?? null, reviewMode: env.REVIEW_MODE ?? false }));

  // The payment webhook (Phase 6) has no Origin and needs the raw body, so it
  // must be mounted on the app above this router, not inside it.
  const cookie = new SessionCookie(env.PUBLIC_ORIGIN);
  const emails = createOrderEmailSender({ db, mailer, background, publicOrigin: env.PUBLIC_ORIGIN, logger, orderAlertEmails: env.ORDER_ALERT_EMAILS, reviewMode: env.REVIEW_MODE ?? false });
  const keys = new AuthKeys(env.AUTH_SECRET);
  const api = Router();
  if (env.PROXY_SECRET) api.use(requireProxy(env.PROXY_SECRET, logger));
  api.use(requireSameOrigin(env.PUBLIC_ORIGIN));
  api.use(express.json({ limit: '100kb' }));
  api.use(loadSession(db, keys, cookie));
  if (env.NODE_ENV !== 'production') {
    const document = buildOpenApiDocument();
    api.get('/openapi.json', (_req, res) => void res.json(document));
  }
  api.use(createAuthRouter({ db, mailer, background, publicOrigin: env.PUBLIC_ORIGIN, keys, adminsNeedCodes: env.NODE_ENV === 'production', confirmsEmails: confirmsEmails(env) }, cookie));
  api.use(createCatalogRouter(db, images));
  api.use(createCartRouter(db, images, env.PUBLIC_ORIGIN));
  api.use(createAddressRouter(db));
  api.use(createDeliveryRouter(db));
  api.use(createCheckoutRouter(db, images, env.PUBLIC_ORIGIN, paymentMethods, emails, (env.ORDER_ALERT_EMAILS ?? []).length > 0));
  api.use(createOrderRouter(db, images, env.PUBLIC_ORIGIN, emails));
  api.use(createGuestOrderRouter({ db, images, publicOrigin: env.PUBLIC_ORIGIN, background, emails }));
  api.use(createContactRouter(db, mailer, env.CONTACT_EMAIL));
  api.use('/admin', createAdminRouter(db, images, emails, env.DELIVERY_MAX_FEE_KOBO));
  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
