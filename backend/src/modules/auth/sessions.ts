import { sql } from 'kysely';
import type { Database } from '../../db/pool.ts';
import type { Role, UserRow } from '../../db/schema.ts';
import { TokenCookie } from '../../http/token-cookie.ts';
import type { AuthKeys } from './keys.ts';
import { hashToken } from './tokens.ts';

const HOUR = 3_600;
const DAY = 24 * HOUR;

/** Seconds until a session ends regardless of use, and after inactivity. */
const LIFETIME: Record<Role, { absolute: number; idle: number }> = {
  customer: { absolute: 30 * DAY, idle: 14 * DAY },
  admin: { absolute: 12 * HOUR, idle: 2 * HOUR },
};
const TOUCH_INTERVAL_MS = 5 * 60_000;

export interface NewSession {
  token: string;
  expiresAt: Date;
}

export async function createSession(db: Database, keys: AuthKeys, user: Pick<UserRow, 'id' | 'role'>): Promise<NewSession> {
  const token = keys.createToken('session', user.id);
  const expiresAt = new Date(Date.now() + LIFETIME[user.role].absolute * 1000);
  await db.insertInto('sessions').values({ user_id: user.id, token_hash: hashToken(token), expires_at: expiresAt }).execute();
  return { token, expiresAt };
}

/** The role is read from the database on every request, never from the client. */
export async function findSessionUser(db: Database, keys: AuthKeys, token: string): Promise<UserRow | null> {
  const row = await db
    .selectFrom('sessions')
    .innerJoin('users', 'users.id', 'sessions.user_id')
    .selectAll('users')
    .select(['sessions.id as session_id', 'sessions.last_seen_at'])
    .where('sessions.token_hash', '=', hashToken(token))
    .where('sessions.expires_at', '>', sql<Date>`now()`)
    .where('users.disabled_at', 'is', null)
    .executeTakeFirst();
  // A row that the server did not make itself opens nothing, whoever it names.
  if (!row || !keys.tokenBelongsTo(token, 'session', row.id)) return null;

  const { session_id, last_seen_at, ...user } = row;
  const idleMs = Date.now() - last_seen_at.getTime();
  if (idleMs > LIFETIME[user.role].idle * 1000) return null;
  if (idleMs > TOUCH_INTERVAL_MS) {
    await db.updateTable('sessions').set({ last_seen_at: sql`now()` }).where('id', '=', session_id).execute();
  }
  return user;
}

export async function revokeSession(db: Database, token: string): Promise<void> {
  await db.deleteFrom('sessions').where('token_hash', '=', hashToken(token)).execute();
}

export async function revokeAllSessions(db: Database, userId: string): Promise<void> {
  await db.deleteFrom('sessions').where('user_id', '=', userId).execute();
}

export class SessionCookie extends TokenCookie {
  constructor(publicOrigin: string) {
    super('veyora_session', publicOrigin);
  }
}
