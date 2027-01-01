import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

const PART = 16;
const IV = 12;
const TAG = 16;

/**
 * What the database alone is not enough for. Password hashes, sign-in tokens and the
 * keys of sign-in codes are made with AUTH_SECRET, which is never in the database, and
 * each belongs to one account. So whoever can only write to the database cannot create
 * one, and cannot copy their own onto an administrator either. See docs/security.md.
 */
export class AuthKeys {
  readonly #password: Buffer;
  readonly #token: Buffer;
  readonly #code: Buffer;

  constructor(secret: string) {
    const derive = (purpose: string) => Buffer.from(hkdfSync('sha256', secret, 'veyora', purpose, 32));
    this.#password = derive('password');
    this.#token = derive('token');
    this.#code = derive('sign-in-code');
  }

  /** What Argon2 hashes in place of the password. `owner` is an account, or a registration that is not confirmed. */
  passwordInput(owner: PasswordOwner, password: string): Buffer {
    return createHmac('sha256', this.#password).update(JSON.stringify([owner.kind, owner.id, password])).digest();
  }

  /** 128 random bits, then a seal that only this server can make for this account. */
  createToken(purpose: TokenPurpose, userId: string): string {
    const random = randomBytes(PART);
    return Buffer.concat([random, this.#seal(purpose, userId, random)]).toString('base64url');
  }

  tokenBelongsTo(token: string, purpose: TokenPurpose, userId: string): boolean {
    const bytes = Buffer.from(token, 'base64url');
    return bytes.length === 2 * PART && timingSafeEqual(bytes.subarray(PART), this.#seal(purpose, userId, bytes.subarray(0, PART)));
  }

  #seal(purpose: TokenPurpose, userId: string, random: Buffer): Buffer {
    return createHmac('sha256', this.#token).update(JSON.stringify([purpose, userId, random.toString('hex')])).digest().subarray(0, PART);
  }

  encryptCodeKey(userId: string, key: Buffer): Buffer {
    const iv = randomBytes(IV);
    const cipher = createCipheriv('aes-256-gcm', this.#code, iv).setAAD(Buffer.from(userId));
    return Buffer.concat([iv, cipher.update(key), cipher.final(), cipher.getAuthTag()]);
  }

  /** Fails for a key of another account, or one that was not made by this server. */
  decryptCodeKey(userId: string, stored: Buffer): Buffer {
    const decipher = createDecipheriv('aes-256-gcm', this.#code, stored.subarray(0, IV), { authTagLength: TAG }).setAAD(Buffer.from(userId));
    decipher.setAuthTag(stored.subarray(-TAG));
    return Buffer.concat([decipher.update(stored.subarray(IV, -TAG)), decipher.final()]);
  }
}

export type TokenPurpose = 'session' | 'password-reset';
/** Apart, because anyone may register with any address: the hash of a registration must be of no use for an account. */
export interface PasswordOwner {
  kind: 'user' | 'registration';
  id: string;
}
