import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import type { z } from 'zod';
import type { Database } from '../../db/pool.ts';
import type { UserRow } from '../../db/schema.ts';
import { limitFailures, type LimitRule } from '../../http/rate-limit.ts';
import type { Background } from '../../lib/background.ts';
import { AppError } from '../../lib/errors.ts';
import type { Mailer } from '../../mail/mailer.ts';
import { alreadyRegisteredEmail, confirmRegistrationEmail, passwordResetEmail } from './auth.emails.ts';
import { adminPassword, type initialAdmin, type registerBody, type updateProfileBody } from './auth.schemas.ts';
import type { AuthKeys } from './keys.ts';
import { hashPassword, verifyPassword } from './passwords.ts';
import { hasSignInCodes, useSignInCode } from './sign-in-codes.ts';
import { createSession, revokeAllSessions, type NewSession } from './sessions.ts';
import { createToken, hashToken } from './tokens.ts';

const REGISTRATION_TTL_MS = 24 * 60 * 60_000;
const RESET_TTL_MS = 30 * 60_000;
/** Only whoever knows the password gets this far. */
const CODE_LIMIT: LimitRule = { scope: 'sign-in-code', limit: 10, windowSeconds: 3_600 };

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
  keys: AuthKeys;
  /** In production: an administrator without sign-in codes cannot sign in. */
  adminsNeedCodes: boolean;
  /** False only in the staging shop under review: see confirmsEmails in config/env.ts. Required, so that no caller can forget it. */
  confirmsEmails: boolean;
}

type NewCustomer = Pick<UserRow, 'email' | 'full_name' | 'phone' | 'password_hash'>;

export function createAuthService({ db, mailer, background, publicOrigin, keys, adminsNeedCodes, confirmsEmails }: AuthDependencies) {
  const findByEmail = (email: string) =>
    db.selectFrom('users').selectAll().where('email', '=', email).executeTakeFirst();

  /** After the password, so that nobody else learns which accounts have codes. */
  async function checkAdminCode(userId: string, code: string | undefined): Promise<void> {
    if (!(await hasSignInCodes(db, userId))) {
      if (!adminsNeedCodes) return;
      throw new AppError('FORBIDDEN', 'This administrator needs sign-in codes first. The owner sets them up with "npm run admin:codes".');
    }
    const message = 'Enter the 6 digits from your authenticator app.';
    if (!code) throw new AppError('SIGN_IN_CODE_REQUIRED', message);
    if (!(await limitFailures(db, CODE_LIMIT, userId, async () => (await useSignInCode(db, keys, userId, code)) || null))) {
      const wrong = 'This code is wrong or was used before. Wait for the next one.';
      throw new AppError('SIGN_IN_CODE_REQUIRED', wrong, { code: wrong });
    }
  }

  /** Always a customer. Undefined if the address has an account, which then stays as it is. Ends all waiting registrations of the address. */
  function createCustomer({ email, full_name, phone, password_hash: firstHash }: NewCustomer, password: string): Promise<UserRow | undefined> {
    return db.transaction().execute(async (tx) => {
      const created = await tx
        .insertInto('users')
        .values({ email, password_hash: firstHash, full_name, phone })
        .onConflict((oc) => oc.column('email').doNothing())
        .returningAll()
        .executeTakeFirst();
      await tx.deleteFrom('pending_registrations').where('email', '=', email).execute();
      if (!created) return undefined;
      // The account has its number only now, and its password belongs to that number.
      const password_hash = await hashPassword(keys, { kind: 'user', id: created.id }, password);
      await tx.updateTable('users').set({ password_hash }).where('id', '=', created.id).execute();
      return { ...created, password_hash };
    });
  }

  return {
    /**
     * For the staging shop under review: the account exists at once, and nothing is emailed. An existing account stays
     * as it is, and the caller is not told. Nobody has shown that the address is theirs: for invented data only.
     */
    async registerAtOnce(input: z.output<typeof registerBody>): Promise<void> {
      if (confirmsEmails) throw new Error('This shop confirms email addresses first.');
      const unused = { kind: 'registration', id: randomUUID() } as const;
      const password_hash = await hashPassword(keys, unused, input.password);
      const created = await createCustomer({ email: input.email, full_name: input.fullName, phone: input.phone, password_hash }, input.password);
      // A new account needs a second hash. Without one here, a faster answer would say that the address was taken.
      if (!created) await hashPassword(keys, unused, input.password);
    },

    /** Does the same work whether or not the address is taken; only the email differs. */
    async register(input: z.output<typeof registerBody>): Promise<void> {
      const { token, hash } = createToken();
      const id = randomUUID();
      const passwordHash = await hashPassword(keys, { kind: 'registration', id }, input.password);
      const pending = await db
        .insertInto('pending_registrations')
        .values({
          id,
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
      if (!(await verifyPassword(keys, { kind: 'registration', id: pending.id }, pending.password_hash, password))) {
        const message = 'Enter the password you chose when registering.';
        throw new AppError('VALIDATION_ERROR', message, { password: message });
      }

      const user = await createCustomer(pending, password);
      // Reachable only with the emailed token, so this tells strangers nothing.
      if (!user) throw new AppError('CONFLICT', 'This account is already confirmed. Please sign in.');
      return { user, session: await createSession(db, keys, user) };
    },

    /** Unknown, disabled and wrong-password accounts are indistinguishable. */
    async login(email: string, password: string, code?: string): Promise<SignedIn> {
      const user = await findByEmail(email);
      const valid = await verifyPassword(keys, { kind: 'user', id: user?.id ?? '' }, user?.password_hash, password);
      if (user && valid && user.role === 'admin' && !user.disabled_at) await checkAdminCode(user.id, code);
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
              return current ? createSession(tx, keys, user) : null;
            })
          : null;
      if (!user || !session) {
        throw new AppError(
          'UNAUTHENTICATED',
          `Email or password is incorrect.${confirmsEmails ? ' If you just registered, confirm your email first.' : ''}`,
        );
      }
      return { user, session };
    },

    async requestPasswordReset(email: string): Promise<void> {
      const user = await findByEmail(email);
      if (!user || user.disabled_at) return;
      // After the response, so its timing does not reveal that the account exists.
      background.run('password-reset-email', async () => {
        const token = keys.createToken('password-reset', user.id);
        await db
          .insertInto('password_reset_tokens')
          .values({ user_id: user.id, token_hash: hashToken(token), expires_at: new Date(Date.now() + RESET_TTL_MS) })
          .execute();
        await mailer.send(passwordResetEmail(user.email, publicOrigin, token));
      });
    },

    async resetPassword(token: string, newPassword: string): Promise<void> {
      const account = await db
        .selectFrom('password_reset_tokens')
        .innerJoin('users', 'users.id', 'password_reset_tokens.user_id')
        .select(['users.id', 'users.role'])
        .where('token_hash', '=', hashToken(token))
        .where('used_at', 'is', null)
        .where('expires_at', '>', sql<Date>`now()`)
        .executeTakeFirst();
      if (!account || !keys.tokenBelongsTo(token, 'password-reset', account.id)) throw invalidLink();
      const strong = account.role === 'admin' ? adminPassword.safeParse(newPassword) : null;
      if (strong && !strong.success) {
        const message = strong.error.issues[0]?.message ?? 'Choose another password.';
        throw new AppError('VALIDATION_ERROR', message, { password: message });
      }
      const passwordHash = await hashPassword(keys, { kind: 'user', id: account.id }, newPassword);
      await db.transaction().execute(async (tx) => {
        // Claiming the token in one statement means it cannot be used twice at once.
        const claimed = await tx
          .updateTable('password_reset_tokens')
          .set({ used_at: sql`now()` })
          .where('token_hash', '=', hashToken(token))
          .where('user_id', '=', account.id)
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
export async function createInitialAdmin(db: Database, keys: AuthKeys, input: z.output<typeof initialAdmin>): Promise<UserRow> {
  const id = randomUUID();
  const passwordHash = await hashPassword(keys, { kind: 'user', id }, input.password);
  return db.transaction().execute(async (tx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext('veyora:initial-admin'))`.execute(tx);
    if (await tx.selectFrom('users').select('id').where('role', '=', 'admin').executeTakeFirst()) {
      throw new AppError('CONFLICT', 'An admin account already exists.');
    }
    const admin = await tx
      .insertInto('users')
      .values({ id, email: input.email, full_name: input.fullName, password_hash: passwordHash, role: 'admin' })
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
