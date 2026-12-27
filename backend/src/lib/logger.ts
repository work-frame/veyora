import { pino, type Logger } from 'pino';
import type { Env } from '../config/env.ts';

export type { Logger };

export function createLogger(env: Pick<Env, 'LOG_LEVEL'>): Logger {
  return pino({
    level: env.LOG_LEVEL,
    // Second line of defence: call sites should not log these in the first place.
    redact: {
      paths: ['password', '*.password', 'token', '*.token', '*.headers.authorization', '*.headers.cookie'],
      censor: '[redacted]',
    },
  });
}
