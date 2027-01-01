/**
 * Sets up, or replaces, an administrator's sign-in codes. Requires the owner's database access.
 *
 *   npm run admin:codes -- --email you@example.com
 *
 * Shows a key for an authenticator app and saves it only after a correct code. Do this
 * again if the phone is lost: the old codes stop working at once.
 */
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { assertServerSecrets, parseEnv } from '../config/env.ts';
import { createDatabase } from '../db/pool.ts';
import { AppError } from '../lib/errors.ts';
import { createLogger } from '../lib/logger.ts';
import { AuthKeys } from '../modules/auth/keys.ts';
import { createCodeKey, findStep, hasSignInCodes, saveCodeKey, toBase32 } from '../modules/auth/sign-in-codes.ts';

const env = parseEnv(process.env);
assertServerSecrets({ ...env, NODE_ENV: 'development' }); // Only the secret for passwords, not the one for requests.
const db = createDatabase(env, createLogger(env));
const prompt = createInterface({ input: process.stdin, output: process.stdout });
try {
  const { values } = parseArgs({ options: { email: { type: 'string' } } });
  const email = values.email?.trim().toLowerCase();
  if (!email) throw new AppError('VALIDATION_ERROR', '--email is required.');
  const admin = await db.selectFrom('users').select('id').where('email', '=', email).where('role', '=', 'admin').executeTakeFirst();
  if (!admin) throw new AppError('NOT_FOUND', 'No administrator has this email address.');
  if (await hasSignInCodes(db, admin.id)) console.log('This administrator has codes already. They keep working until the new ones are confirmed.');

  const key = createCodeKey();
  const label = encodeURIComponent(`Veyora:${email}`);
  console.log(`
Add an account by hand in your authenticator app, "time-based", with this key:

  ${toBase32(key).match(/.{4}/g)?.join(' ')}

Or open on the phone: otpauth://totp/${label}?secret=${toBase32(key)}&issuer=Veyora

The key is as secret as a password. Do not photograph or send it. Clear this window afterwards.
`);
  const code = (await prompt.question('The 6 digits that the app shows now: ')).replace(/\s/g, '');
  const step = /^\d{6}$/.test(code) ? findStep(key, code) : null;
  if (step === null) throw new AppError('VALIDATION_ERROR', 'That code is not right, so nothing was changed. Check the clock of the phone and start again.');
  await saveCodeKey(db, new AuthKeys(env.AUTH_SECRET), admin.id, key, step);
  console.log('Saved. Signing in now needs a code, and this administrator was signed out everywhere.');
} catch (err) {
  if (!(err instanceof AppError)) throw err;
  console.error(err.message);
  process.exitCode = 1;
} finally {
  prompt.close();
  await db.destroy();
}
