import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';
import type { Logger } from '../lib/logger.ts';

// Resolves to backend/migrations from both src/db and dist/db.
const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations', import.meta.url));

export async function migrate(
  databaseUrl: string,
  logger: Logger,
  { direction = 'up', count = Infinity, dir = MIGRATIONS_DIR }: { direction?: 'up' | 'down'; count?: number; dir?: string } = {},
): Promise<string[]> {
  const applied = await runner({
    databaseUrl,
    dir,
    direction,
    count,
    migrationsTable: 'schema_migrations',
    checkOrder: true,
    singleTransaction: true,
    logger: {
      debug: (msg) => logger.debug(msg),
      info: (msg) => logger.debug(msg),
      warn: (msg) => logger.warn(msg),
      error: (msg) => logger.error(msg),
    },
  });
  return applied.map((migration) => migration.name);
}
