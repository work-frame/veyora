import type { RequestHandler } from 'express';
import { AppError } from '../lib/errors.ts';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF protection. Browsers send Origin on every state-changing request and
 * scripts cannot forge it, so anything else is refused, including no Origin.
 */
export function requireSameOrigin(publicOrigin: string): RequestHandler {
  return (req, _res, next) => {
    if (!SAFE_METHODS.has(req.method) && req.headers.origin !== publicOrigin) {
      throw new AppError('FORBIDDEN', 'This request did not come from the Veyora website.');
    }
    next();
  };
}
