import { createHash, randomBytes } from 'node:crypto';

/** 256 random bits. Only the hash is stored, so a database leak yields no usable tokens. */
export function createToken(): { token: string; hash: Buffer } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

/** Plain SHA-256 is enough here: unlike a password, a random token cannot be guessed. */
export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}
