import { Router } from 'express';
import { sql } from 'kysely';
import type { Database } from '../../db/pool.ts';
import { sendOk } from '../../http/responses.ts';
import { AppError } from '../../lib/errors.ts';
import type { Logger } from '../../lib/logger.ts';

/** A database that accepts connections but never answers must count as down, so the check has a limit of its own. */
const READY_TIMEOUT_MS = 4_000;

/** Which shop this is, for deploy/check-hosted.mjs. Public, and no secret. */
export interface ShopIdentity { environment: 'staging' | 'production' | null; reviewMode: boolean }

export function createHealthRouter(db: Database, logger: Logger, readyTimeoutMs = READY_TIMEOUT_MS, identity: ShopIdentity = { environment: null, reviewMode: false }): Router {
  const router = Router();

  /** Process is running. Must not depend on the database. */
  router.get('/live', (_req, res) => sendOk(res, { status: 'ok', ...identity }));

  /** Process can serve traffic. */
  router.get('/ready', async (_req, res) => {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        sql`SELECT 1`.execute(db),
        new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error('The database did not answer in time.')), readyTimeoutMs); }),
      ]);
    } catch (err) {
      logger.error({ err }, 'Readiness check failed');
      throw new AppError('SERVICE_UNAVAILABLE', 'The service is temporarily unavailable.');
    } finally {
      clearTimeout(timer);
    }
    sendOk(res, { status: 'ok' });
  });

  return router;
}
