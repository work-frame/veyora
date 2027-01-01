import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from '../config/env.ts';
import { startServer } from '../start.ts';
import { stagingSettings } from './staging-settings.ts';

/** The shop on this computer with the staging database (npm run staging). Not part of the build. See docs/staging.md. */
const certificate = join(homedir(), 'veyora-private/staging/database-ca.crt');
try {
  await startServer(parseEnv(stagingSettings(process.env, certificate)));
} catch (err) {
  // Without the stack, whose first lines could repeat a setting.
  console.error(err instanceof Error ? err.message : 'The staging server could not start.');
  process.exitCode = 1;
}
