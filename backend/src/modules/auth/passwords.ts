import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';

// OWASP's recommended minimum for Argon2id.
const OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, OPTIONS);
}

let decoy: Promise<string> | undefined;

/** With no stored hash, does the same work anyway so timing reveals nothing. */
export async function verifyPassword(hash: string | undefined, password: string): Promise<boolean> {
  decoy ??= hashPassword(randomBytes(32).toString('base64'));
  const matches = await argon2.verify(hash ?? (await decoy), password);
  return hash !== undefined && matches;
}
