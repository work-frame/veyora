import { createHash } from 'node:crypto';
import { isIPv6 } from 'node:net';
import { sql } from 'kysely';
import type { Database } from '../db/pool.ts';
import { RateLimitedError } from '../lib/errors.ts';

export interface LimitRule {
  scope: string;
  limit: number;
  windowSeconds: number;
}

/** Hashed so the table holds no email or IP addresses in readable form. */
function bucketKey(rule: LimitRule, subject: string): Buffer {
  return createHash('sha256').update(`${rule.scope}\0${subject}`).digest();
}

/** Counts the attempt, then throws if it is over the limit. Safe under concurrency. */
export async function consumeLimit(db: Database, rule: LimitRule, subject: string): Promise<void> {
  const { rows } = await sql<{ count: number; retry_after: number }>`
    INSERT INTO rate_limits AS r (key, count, expires_at)
    VALUES (${bucketKey(rule, subject)}, 1, now() + make_interval(secs => ${rule.windowSeconds}))
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN r.expires_at <= now() THEN 1 ELSE r.count + 1 END,
      expires_at = CASE WHEN r.expires_at <= now() THEN excluded.expires_at ELSE r.expires_at END
    RETURNING count, ceil(extract(epoch FROM expires_at - now()))::int AS retry_after
  `.execute(db);
  const bucket = rows[0];
  if (bucket && bucket.count > rule.limit) throw new RateLimitedError(Math.max(1, bucket.retry_after));
}

/**
 * Counts only attempts that find nothing. Once there are too many, further
 * attempts are refused before `find` runs, whether or not they would succeed.
 */
export async function limitFailures<T>(db: Database, rule: LimitRule, subject: string, find: () => Promise<T | null>): Promise<T | null> {
  const bucket = await db
    .selectFrom('rate_limits')
    .select(['count', sql<number>`ceil(extract(epoch FROM expires_at - now()))::int`.as('retry_after')])
    .where('key', '=', bucketKey(rule, subject))
    .where('expires_at', '>', sql<Date>`now()`)
    .executeTakeFirst();
  if (bucket && bucket.count >= rule.limit) throw new RateLimitedError(Math.max(1, bucket.retry_after));
  const found = await find();
  if (found === null) await consumeLimit(db, rule, subject);
  return found;
}

export async function clearLimit(db: Database, rule: LimitRule, subject: string): Promise<void> {
  await db.deleteFrom('rate_limits').where('key', '=', bucketKey(rule, subject)).execute();
}

/** One IPv6 customer controls a whole /64, so the /64 is the unit that is limited. */
export function clientAddress(ip: string | undefined): string {
  if (!ip) return 'unknown';
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped?.[1]) return mapped[1];
  const address = ip.split('%')[0] ?? ip;
  if (!isIPv6(address)) return ip;
  const [head = '', tail] = address.split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const tailGroups = tail ? tail.split(':') : [];
    while (groups.length + tailGroups.length < 8) groups.push('0');
    groups.push(...tailGroups);
  }
  return groups.slice(0, 4).map((g) => Number.parseInt(g, 16).toString(16)).join(':');
}
