import { copyFile, mkdtemp, readdir } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from '../../src/db/migrate.ts';
import { silentLogger } from '../helpers.ts';

/**
 * Migrations that await approval live in docs/proposals, where `npm run
 * db:migrate` cannot find them. Tests run them after the approved ones.
 */
const dir = await mkdtemp(join(tmpdir(), 'veyora-migrations-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
for (const source of ['../../migrations', '../../../docs/proposals']) {
  const folder = fileURLToPath(new URL(source, import.meta.url));
  for (const file of await readdir(folder).catch(() => [])) {
    if (file.endsWith('.sql')) await copyFile(join(folder, file), join(dir, file));
  }
}

export const migrateTest = (databaseUrl: string, options: { direction?: 'up' | 'down'; count?: number } = {}) =>
  migrate(databaseUrl, silentLogger, { ...options, dir });
