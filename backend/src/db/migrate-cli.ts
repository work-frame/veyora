/**
 * Applies pending migrations. Forward-only by design: rolling back a shared
 * database is done with a new corrective migration, never from this command.
 */
import { parseEnv } from '../config/env.ts';
import { createLogger } from '../lib/logger.ts';
import { migrate } from './migrate.ts';

const env = parseEnv(process.env);
const logger = createLogger(env);

try {
  const applied = await migrate(env.DATABASE_URL, logger);
  logger.info({ applied }, applied.length ? 'Migrations applied' : 'Database is up to date');
} catch (err) {
  logger.fatal({ err }, 'Migration failed');
  process.exitCode = 1;
}
