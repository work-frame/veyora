import type { Response } from 'express';
import { RateLimitedError, type AppError } from '../lib/errors.ts';

/** Body shapes match ServiceResult<T> in docs/frontend-design.md section 12.1. */
export function sendOk<T>(res: Response, data: T, status = 200): void {
  res.status(status).json({ ok: true, data, error: null });
}

export function sendError(res: Response, error: AppError): void {
  if (error instanceof RateLimitedError) res.setHeader('Retry-After', error.retryAfterSeconds);
  res.status(error.status).json({
    ok: false,
    data: null,
    error: {
      code: error.code,
      message: error.message,
      ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
    },
  });
}
