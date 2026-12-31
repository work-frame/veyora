import { sql } from 'kysely';
import type { Database } from './pool.ts';

/**
 * The owner of the tables can switch off the triggers that protect stock and
 * history, and Row Level Security does not apply to it. See migration 0012.
 */
export async function assertRestrictedRole(db: Database): Promise<void> {
  const { rows } = await sql<{ powerful: boolean }>`
    SELECT r.rolsuper OR r.rolbypassrls OR pg_has_role(c.relowner, 'MEMBER') AS powerful
    FROM pg_roles r, pg_class c WHERE r.rolname = current_user AND c.oid = 'public.users'::regclass`.execute(db);
  if (rows[0]?.powerful !== false) {
    throw new Error('DATABASE_URL must use the restricted role veyora_api, not the owner of the tables. See docs/deployment.md.');
  }
}
