import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError } from '../lib/errors.ts';
import type { Logger } from '../lib/logger.ts';
import { sendError } from './responses.ts';

export const notFoundHandler: RequestHandler = () => {
  throw new AppError('NOT_FOUND', 'The requested resource was not found.');
};

/** Text PostgreSQL cannot store, such as a NUL character. */
const UNSTORABLE_TEXT = new Set(['22021', '22P05']);

/**
 * Only failures to connect: nothing can have been saved. A connection lost in the
 * middle of a request is different, because its outcome is unknown.
 */
const isUnreachableDatabase = (err: unknown) =>
  err instanceof Error
  && (('code' in err && ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', '53300', '57P03'].includes(String(err.code)))
    || err.message === 'timeout exceeded when trying to connect');

/** Translates client errors raised by Express and its body parsers. */
function fromHttpError(err: unknown): AppError | null {
  if (typeof err !== 'object' || err === null) return null;
  if ('code' in err && UNSTORABLE_TEXT.has(String(err.code))) {
    return new AppError('VALIDATION_ERROR', 'The request contains characters that are not allowed.');
  }
  if (!('status' in err)) return null;
  const status = err.status;
  if (status === 413) return new AppError('PAYLOAD_TOO_LARGE', 'The request is too large.');
  if (typeof status === 'number' && status >= 400 && status < 500) {
    return new AppError('VALIDATION_ERROR', 'The request could not be read.');
  }
  return null;
}

export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  return (err, req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const known = err instanceof AppError ? err : fromHttpError(err);
    if (known) {
      if (known.cause) logger.warn({ err: known.cause, requestId: req.id }, known.message);
      sendError(res, known);
      return;
    }
    if (isUnreachableDatabase(err)) {
      logger.error({ err, requestId: req.id }, 'The database cannot be reached');
      sendError(res, new AppError('SERVICE_UNAVAILABLE', 'The shop cannot be reached right now. Please try again in a moment.'));
      return;
    }
    logger.error({ err, requestId: req.id }, 'Unhandled request error');
    sendError(res, new AppError('UNKNOWN', 'Something went wrong. Please try again.'));
  };
}
