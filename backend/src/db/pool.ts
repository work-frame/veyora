import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import type { Env } from '../config/env.ts';
import type { Logger } from '../lib/logger.ts';
import type { Schema } from './schema.ts';

/** bigint columns hold kobo and counts, far below 2^53, so plain numbers are exact. */
const INT8_OID = 20;
const types: pg.CustomTypesConfig = {
  getTypeParser: ((oid: number, format?: 'text' | 'binary') =>
    oid === INT8_OID ? Number : pg.types.getTypeParser(oid, format as 'text')) as pg.CustomTypesConfig['getTypeParser'],
};

export type Database = Kysely<Schema>;

export function createDatabase(
  env: Pick<Env, 'DATABASE_URL' | 'DATABASE_POOL_MAX'>,
  logger: Logger,
): Database {
  const pool = new pg.Pool({
    connectionString: env.DATABASE_URL,
    types,
    max: env.DATABASE_POOL_MAX,
    connectionTimeoutMillis: 3_000,
    statement_timeout: 10_000,
    idle_in_transaction_session_timeout: 15_000,
  });
  // Without a listener, losing an idle connection would crash the process.
  // Not the error itself: pg attaches the whole connection to it.
  pool.on('error', (err: Error & { code?: string }) => logger.error({ code: err.code, reason: err.message }, 'Idle database connection failed'));
  return new Kysely<Schema>({ dialect: new PostgresDialect({ pool }) });
}
