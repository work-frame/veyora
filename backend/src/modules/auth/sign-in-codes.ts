import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Database } from '../../db/pool.ts';
import type { AuthKeys } from './keys.ts';

/**
 * The second factor of administrators: six digits from an authenticator app, which
 * change every 30 seconds (TOTP, RFC 6238). Set up only with the owner's database
 * access, by npm run admin:codes. The server can read and use the keys but cannot
 * add, replace or remove one.
 */
const STEP_SECONDS = 30;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const stepAt = (time: number) => Math.floor(time / 1000 / STEP_SECONDS);

export function codeFor(key: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', key).update(counter).digest(); // What authenticator apps use.
  const offset = (mac.at(-1) ?? 0) & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** The step a code belongs to. One step early or late is allowed, because clocks differ. */
export function findStep(key: Buffer, code: string, now = Date.now()): number | null {
  const current = stepAt(now);
  return [current, current - 1, current + 1].find((step) => timingSafeEqual(Buffer.from(codeFor(key, step)), Buffer.from(code))) ?? null;
}

export const createCodeKey = () => randomBytes(20);

/** As it is typed into an authenticator app. */
export function toBase32(key: Buffer): string {
  const bits = [...key].map((byte) => byte.toString(2).padStart(8, '0')).join('');
  return (bits.match(/.{1,5}/g) ?? []).map((part) => ALPHABET[Number.parseInt(part.padEnd(5, '0'), 2)]).join('');
}

export const hasSignInCodes = async (db: Database, userId: string): Promise<boolean> =>
  (await db.selectFrom('admin_sign_in_codes').select('user_id').where('user_id', '=', userId).executeTakeFirst()) !== undefined;

/** Accepts each code once, also when it is sent twice at the same moment. */
export async function useSignInCode(db: Database, keys: AuthKeys, userId: string, code: string): Promise<boolean> {
  const row = await db.selectFrom('admin_sign_in_codes').select('encrypted_key').where('user_id', '=', userId).executeTakeFirst();
  const step = row ? findStep(keys.decryptCodeKey(userId, row.encrypted_key), code) : null;
  if (step === null) return false;
  const used = await db
    .updateTable('admin_sign_in_codes')
    .set({ last_step: step })
    .where('user_id', '=', userId)
    .where('last_step', '<', step)
    .returning('user_id')
    .executeTakeFirst();
  return used !== undefined;
}

/** Needs the owner's database access. Replaces earlier codes and signs the administrator out everywhere. */
export async function saveCodeKey(db: Database, keys: AuthKeys, userId: string, key: Buffer, usedStep: number): Promise<void> {
  const values = { encrypted_key: keys.encryptCodeKey(userId, key), last_step: usedStep };
  await db.transaction().execute(async (tx) => {
    await tx.insertInto('admin_sign_in_codes').values({ user_id: userId, ...values }).onConflict((oc) => oc.column('user_id').doUpdateSet(values)).execute();
    await tx.deleteFrom('sessions').where('user_id', '=', userId).execute();
  });
}
