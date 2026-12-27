import { Router } from 'express';
import { sql } from 'kysely';
import type { Database } from '../../db/pool.ts';
import { sendOk } from '../../http/responses.ts';
import { AppError } from '../../lib/errors.ts';
import type { Logger } from '../../lib/logger.ts';

export function createHealthRouter(db: Database, logger: Logger): Router {
  const router = Router();

  /** Process is running. Must not depend on the database. */
  router.get('/live', (_req, res) => sendOk(res, { status: 'ok' }));

  /** Process can serve traffic. */
  router.get('/ready', async (_req, res) => {
    try {
      await sql`SELECT 1`.execute(db);
    } catch (err) {
      logger.error({ err }, 'Readiness check failed');
      throw new AppError('SERVICE_UNAVAILABLE', 'The service is temporarily unavailable.');
    }
    sendOk(res, { status: 'ok' });
  });

  return router;
}
