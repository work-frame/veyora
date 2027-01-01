import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import type { AuthKeys, PasswordOwner } from './keys.ts';

// OWASP's recommended minimum for Argon2id.
const OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

/** The hash works only for this owner and only with this server's secret. */
export function hashPassword(keys: AuthKeys, owner: PasswordOwner, password: string): Promise<string> {
  return argon2.hash(keys.passwordInput(owner, password), OPTIONS);
}

let decoy: Promise<string> | undefined;

/** With no stored hash, does the same work anyway so timing reveals nothing. */
export async function verifyPassword(keys: AuthKeys, owner: PasswordOwner, hash: string | undefined, password: string): Promise<boolean> {
  decoy ??= argon2.hash(randomBytes(32), OPTIONS);
  const matches = await argon2.verify(hash ?? (await decoy), keys.passwordInput(owner, password));
  return hash !== undefined && matches;
}
