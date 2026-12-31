/** Loads invented delivery fees, for test orders only. Needs the same settings as test orders. */
import { parseEnv } from '../config/env.ts';
import { createDatabase } from '../db/pool.ts';
import { AppError } from '../lib/errors.ts';
import { createLogger } from '../lib/logger.ts';
import { loadDemoDelivery } from './demo-delivery.ts';
import { testOrderMethods } from './test-order-method.ts';

const env = parseEnv(process.env);
if (testOrderMethods(env, process.env.NODE_ENV).length === 0) throw new Error('Demonstration fees need ALLOW_TEST_ORDERS=true.');
const db = createDatabase(env, createLogger(env));
try {
  await loadDemoDelivery(db);
  console.log('Loaded demonstration delivery areas, methods and fees. From now on only npm run dev with ALLOW_TEST_ORDERS=true accepts this database.');
} catch (err) {
  if (!(err instanceof AppError)) throw err;
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
