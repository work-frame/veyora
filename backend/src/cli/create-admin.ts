/**
 * Creates the first admin account. Requires shell and database access.
 *
 *   npm run admin:create -- --email you@example.com --name "Your Name"
 *
 * The password is prompted for, or read from standard input when piped. It is
 * never accepted as an argument, where shell history and `ps` would expose it.
 */
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { assertServerSecrets, parseEnv } from '../config/env.ts';
import { createDatabase } from '../db/pool.ts';
import { AppError } from '../lib/errors.ts';
import { createLogger } from '../lib/logger.ts';
import { parseInput } from '../http/validate.ts';
import { initialAdmin } from '../modules/auth/auth.schemas.ts';
import { AuthKeys } from '../modules/auth/keys.ts';
import { createInitialAdmin } from '../modules/auth/auth.service.ts';

async function readPassword(): Promise<string> {
  if (!process.stdin.isTTY) return (await text(process.stdin)).replace(/\r?\n$/, '');

  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const prompt = createInterface({ input: process.stdin, output: silent, terminal: true });
  try {
    process.stderr.write('Password (at least 15 characters): ');
    const first = await prompt.question('');
    process.stderr.write('\nRepeat password: ');
    const second = await prompt.question('');
    process.stderr.write('\n');
    if (first !== second) throw new AppError('VALIDATION_ERROR', 'The passwords do not match.');
    return first;
  } finally {
    prompt.close();
  }
}

const env = parseEnv(process.env);
assertServerSecrets({ ...env, NODE_ENV: 'development' }); // Only the secret for passwords, not the one for requests.
const db = createDatabase(env, createLogger(env));
try {
  const { values } = parseArgs({ options: { email: { type: 'string' }, name: { type: 'string' } } });
  if (!values.email || !values.name) throw new AppError('VALIDATION_ERROR', 'Both --email and --name are required.');
  const input = parseInput(initialAdmin, { email: values.email, fullName: values.name, password: await readPassword() });
  const admin = await createInitialAdmin(db, new AuthKeys(env.AUTH_SECRET), input);
  console.log(`Admin account created for ${admin.email}. Next, for a real server: npm run admin:codes`);
} catch (err) {
  if (!(err instanceof AppError)) throw err;
  console.error([err.message, ...Object.entries(err.fieldErrors ?? {}).map(([k, v]) => `  ${k}: ${v}`)].join('\n'));
  process.exitCode = 1;
} finally {
  await db.destroy();
}
