import type { Request, RequestHandler } from 'express';
import type { Database } from '../../db/pool.ts';
import type { UserRow } from '../../db/schema.ts';
import { AppError } from '../../lib/errors.ts';
import type { AuthKeys } from './keys.ts';
import { findSessionUser, type SessionCookie } from './sessions.ts';

declare global {
  namespace Express {
    interface Request {
      /** Set only from a valid session. */
      user?: UserRow;
    }
  }
}

export function loadSession(db: Database, keys: AuthKeys, cookie: SessionCookie): RequestHandler {
  return async (req, res, next) => {
    const token = cookie.read(req);
    if (token) {
      const user = await findSessionUser(db, keys, token);
      if (user) req.user = user;
      else cookie.clear(res);
    }
    next();
  };
}

export function currentUser(req: Request): UserRow {
  if (!req.user) throw new AppError('UNAUTHENTICATED', 'Please sign in to continue.');
  return req.user;
}

export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (currentUser(req).role !== 'admin') {
    throw new AppError('FORBIDDEN', 'You do not have access to this area.');
  }
  next();
};
