import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { AppError } from '../lib/errors.ts';
import type { Logger } from '../lib/logger.ts';

/** Set by Vercel on every request that it forwards. See vercel.json. */
export const PROXY_HEADER = 'x-veyora-proxy';

/**
 * The address of the API on Render is public. Anyone who calls it directly could invent
 * the visitor's address, and with it escape every limit for one address. So only Vercel,
 * which writes that address itself, is let in. `secrets` are two while one is replaced.
 */
export function requireProxy(secrets: readonly string[], logger: Logger): RequestHandler {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  const accepted = secrets.map(digest);
  let isFirst = true;
  return (req, _res, next) => {
    const given = digest(req.get(PROXY_HEADER) ?? '');
    if (!accepted.filter((secret) => timingSafeEqual(secret, given)).length) {
      throw new AppError('FORBIDDEN', 'Please use the Veyora website.');
    }
    if (isFirst) {
      isFirst = false;
      // Vercel writes one address and Render adds its own. With only one, Render has replaced the
      // visitor's, and everybody would share one limit: see docs/deployment.md. No address is logged.
      logger.info({ forwardedAddresses: req.get('x-forwarded-for')?.split(',').length ?? 0 }, 'First request through the proxy');
    }
    next();
  };
}
