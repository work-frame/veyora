import { sql } from 'kysely';
import type { z } from 'zod';
import type { Database } from '../../db/pool.ts';
import type { UserRow } from '../../db/schema.ts';
import type { Background } from '../../lib/background.ts';
import { AppError } from '../../lib/errors.ts';
import type { Mailer } from '../../mail/mailer.ts';
import { alreadyRegisteredEmail, confirmRegistrationEmail, passwordResetEmail } from './auth.emails.ts';
import type { initialAdmin, registerBody, updateProfileBody } from './auth.schemas.ts';
import { hashPassword, verifyPassword } from './passwords.ts';
import { createSession, revokeAllSessions, type NewSession } from './sessions.ts';
import { createToken, hashToken } from './tokens.ts';

const REGISTRATION_TTL_MS = 24 * 60 * 60_000;
const RESET_TTL_MS = 30 * 60_000;

const invalidLink = () =>
  new AppError('VALIDATION_ERROR', 'This link is invalid or has expired. Please request a new one.');

export interface SignedIn {
  user: UserRow;
  session: NewSession;
}

export interface AuthDependencies {
  db: Database;
  mailer: Mailer;
  background: Background;
  publicOrigin: string;
}

export function createAuthService({ db, mailer, background, publicOrigin }: AuthDependencies) {
  const findByEmail = (email: string) =>
    db.selectFrom('users').selectAll().where('email', '=', email).executeTakeFirst();

  return {
    /** Does the same work whether or not the address is taken; only the email differs. */
    async register(input: z.output<typeof registerBody>): Promise<void> {
      const { token, hash } = createToken();
      const passwordHash = await hashPassword(input.password);
      const pending = await db
        .insertInto('pending_registrations')
        .values({
          email: input.email,
          password_hash: passwordHash,
          full_name: input.fullName,
          phone: input.phone,
          token_hash: hash,
          expires_at: new Date(Date.now() + REGISTRATION_TTL_MS),
        })
        .returning('id')
        .executeTakeFirstOrThrow();

      background.run('registration-email', async () => {
        if (await findByEmail(input.email)) {
          await db.deleteFrom('pending_registrations').where('id', '=', pending.id).execute();
          await mailer.send(alreadyRegisteredEmail(input.email, publicOrigin));
        } else {
          await mailer.send(confirmRegistrationEmail(input.email, publicOrigin, token));
        }
      });
    },

    /**
     * Needs the password as well as the link, so nobody can be tricked into
     * activating an account whose password someone else chose.
     */
    async confirmRegistration(token: string, password: string): Promise<SignedIn> {
      const pending = await db
        .selectFrom('pending_registrations')
        .selectAll()
        .where('token_hash', '=', hashToken(token))
        .where('expires_at', '>', sql<Date>`now()`)
        .executeTakeFirst();
      if (!pending) throw invalidLink();
      if (!(await verifyPassword(pending.password_hash, password))) {
        const message = 'Enter the password you chose when registering.';
        throw new AppError('VALIDATION_ERROR', message, { password: message });
      }

      const user = await db.transaction().execute(async (tx) => {
        const created = await tx
          .insertInto('users')
          .values({
            email: pending.email,
            password_hash: pending.password_hash,
            full_name: pending.full_name,
            phone: pending.phone,
          })
          .onConflict((oc) => oc.column('email').doNothing())
          .returningAll()
          .executeTakeFirst();
        await tx.deleteFrom('pending_registrations').where('email', '=', pending.email).execute();
        return created;
      });
      // Reachable only with the emailed token, so this tells strangers nothing.
      if (!user) throw new AppError('CONFLICT', 'This account is already confirmed. Please sign in.');
      return { user, session: await createSession(db, user) };
    },

    /** Unknown, disabled and wrong-password accounts are indistinguishable. */
    async login(email: string, password: string): Promise<SignedIn> {
      const user = await findByEmail(email);
      const valid = await verifyPassword(user?.password_hash, password);
      const session =
        user && valid
          ? await db.transaction().execute(async (tx) => {
              // The lock waits for a password reset in progress, so a login that
              // checked the old password cannot outlive the reset.
              const current = await tx
                .selectFrom('users')
                .select('id')
                .where('id', '=', user.id)
                .where('password_hash', '=', user.password_hash)
                .where('disabled_at', 'is', null)
                .forShare()
                .executeTakeFirst();
              return current ? createSession(tx, user) : null;
            })
          : null;
      if (!user || !session) {
        throw new AppError(
          'UNAUTHENTICATED',
          'Email or password is incorrect. If you just registered, confirm your email first.',
        );
      }
      return { user, session };
    },

    async requestPasswordReset(email: string): Promise<void> {
      const user = await findByEmail(email);
      if (!user || user.disabled_at) return;
      // After the response, so its timing does not reveal that the account exists.
      background.run('password-reset-email', async () => {
        const { token, hash } = createToken();
        await db
          .insertInto('password_reset_tokens')
          .values({ user_id: user.id, token_hash: hash, expires_at: new Date(Date.now() + RESET_TTL_MS) })
          .execute();
        await mailer.send(passwordResetEmail(user.email, publicOrigin, token));
      });
    },

    async resetPassword(token: string, newPassword: string): Promise<void> {
      const passwordHash = await hashPassword(newPassword);
      await db.transaction().execute(async (tx) => {
        // Claiming the token in one statement means it cannot be used twice at once.
        const claimed = await tx
          .updateTable('password_reset_tokens')
          .set({ used_at: sql`now()` })
          .where('token_hash', '=', hashToken(token))
          .where('used_at', 'is', null)
          .where('expires_at', '>', sql<Date>`now()`)
          .returning('user_id')
          .executeTakeFirst();
        if (!claimed) throw invalidLink();

        await tx.updateTable('users').set({ password_hash: passwordHash }).where('id', '=', claimed.user_id).execute();
        await tx
          .updateTable('password_reset_tokens')
          .set({ used_at: sql`now()` })
          .where('user_id', '=', claimed.user_id)
          .where('used_at', 'is', null)
          .execute();
        await revokeAllSessions(tx, claimed.user_id);
      });
    },

    updateProfile(userId: string, input: z.output<typeof updateProfileBody>): Promise<UserRow> {
      return db
        .updateTable('users')
        .set({ full_name: input.fullName, phone: input.phone })
        .where('id', '=', userId)
        .returningAll()
        .executeTakeFirstOrThrow();
    },
  };
}

/** Only for the server-side command. Never promotes an existing customer. */
export async function createInitialAdmin(db: Database, input: z.output<typeof initialAdmin>): Promise<UserRow> {
  const passwordHash = await hashPassword(input.password);
  return db.transaction().execute(async (tx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext('veyora:initial-admin'))`.execute(tx);
    if (await tx.selectFrom('users').select('id').where('role', '=', 'admin').executeTakeFirst()) {
      throw new AppError('CONFLICT', 'An admin account already exists.');
    }
    const admin = await tx
      .insertInto('users')
      .values({ email: input.email, full_name: input.fullName, password_hash: passwordHash, role: 'admin' })
      .onConflict((oc) => oc.column('email').doNothing())
      .returningAll()
      .executeTakeFirst();
    if (!admin) throw new AppError('CONFLICT', 'That email belongs to a customer account. Use a different one.');
    return admin;
  });
}

/** Removes personal data and counters that are no longer needed. */
export async function purgeExpiredAuthData(db: Database): Promise<void> {
  const now = sql<Date>`now()`;
  await db.deleteFrom('sessions').where('expires_at', '<=', now).execute();
  await db.deleteFrom('pending_registrations').where('expires_at', '<=', now).execute();
  await db.deleteFrom('password_reset_tokens').where('expires_at', '<=', now).execute();
  await db.deleteFrom('rate_limits').where('expires_at', '<=', now).execute();
}
