import { AppError } from '../lib/errors.ts';
import type { Database } from './pool.ts';

const isDeadlock = (err: unknown) => err instanceof Error && 'code' in err && err.code === '40P01';

/**
 * Runs a transaction, and once more if PostgreSQL cancels it to end a deadlock.
 * The lock order in locks.ts makes deadlocks rare but cannot prevent them all:
 * two new products that use the same SKUs in opposite orders wait for each
 * other, and a row that is not saved yet cannot be locked first.
 * `run` may be called twice, so it must have no effects outside the database.
 */
export async function runTransaction<T>(db: Database, run: (tx: Database) => Promise<T>): Promise<T> {
  try {
    return await db.transaction().execute(run);
  } catch (err) {
    if (!isDeadlock(err)) throw err;
  }
  try {
    return await db.transaction().execute(run);
  } catch (err) {
    if (!isDeadlock(err)) throw err;
    throw new AppError('CONFLICT', 'Someone else was changing the same items. Please try again.', undefined, { cause: err });
  }
}
