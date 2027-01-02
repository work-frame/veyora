import { Router } from 'express';
import type { UserRow } from '../../db/schema.ts';
import { clearLimit, clientAddress, consumeLimit, type LimitRule } from '../../http/rate-limit.ts';
import { sendOk } from '../../http/responses.ts';
import { parseInput } from '../../http/validate.ts';
import { currentUser } from './auth.guards.ts';
import {
  confirmRegistrationBody,
  confirmResetBody,
  loginBody,
  registerBody,
  requestResetBody,
  updateProfileBody,
  type UserResponse,
} from './auth.schemas.ts';
import { createAuthService, type AuthDependencies } from './auth.service.ts';
import { revokeSession, type SessionCookie } from './sessions.ts';

const MINUTE = 60;
const HOUR = 60 * MINUTE;

// Per-IP limits are generous because mobile networks put many customers behind
// one address. Per-account limits do the real work against guessing.
export const LIMITS = {
  loginIp: { scope: 'login-ip', limit: 100, windowSeconds: 15 * MINUTE },
  loginAccountIp: { scope: 'login-account-ip', limit: 10, windowSeconds: 15 * MINUTE },
  loginAccount: { scope: 'login-account', limit: 50, windowSeconds: HOUR },
  registerIp: { scope: 'register-ip', limit: 20, windowSeconds: HOUR },
  registerEmail: { scope: 'register-email', limit: 3, windowSeconds: HOUR },
  resetIp: { scope: 'reset-ip', limit: 20, windowSeconds: HOUR },
  resetEmail: { scope: 'reset-email', limit: 3, windowSeconds: HOUR },
  linkIp: { scope: 'link-ip', limit: 30, windowSeconds: 15 * MINUTE },
} as const satisfies Record<string, LimitRule>;

export function toUserResponse(user: UserRow): UserResponse {
  return {
    id: user.id,
    fullName: user.full_name,
    email: user.email,
    phone: user.phone ?? '',
    role: user.role,
    createdAt: user.created_at.toISOString(),
  };
}

export function createAuthRouter(deps: AuthDependencies, cookie: SessionCookie): Router {
  const { db } = deps;
  const auth = createAuthService(deps);
  const router = Router();

  router.post('/auth/register', async (req, res) => {
    const input = parseInput(registerBody, req.body);
    await consumeLimit(db, LIMITS.registerIp, clientAddress(req.ip));
    await consumeLimit(db, LIMITS.registerEmail, input.email);
    if (!deps.confirmsEmails) {
      await auth.registerAtOnce(input);
      // The same words and status whether or not the address had an account.
      sendOk(res, { message: 'Registration is complete. You can sign in now. If this email address already had an account, use the password you chose then.', accountReady: true }, 202);
      return;
    }
    await auth.register(input);
    sendOk(res, { message: 'Check your email for a link to finish creating your account.' }, 202);
  });

  router.post('/auth/register/confirm', async (req, res) => {
    const { token, password } = parseInput(confirmRegistrationBody, req.body);
    await consumeLimit(db, LIMITS.linkIp, clientAddress(req.ip));
    const { user, session } = await auth.confirmRegistration(token, password);
    const previous = cookie.read(req);
    if (previous) await revokeSession(db, previous);
    cookie.write(res, session);
    sendOk(res, toUserResponse(user), 201);
  });

  router.post('/auth/login', async (req, res) => {
    const { email, password, code } = parseInput(loginBody, req.body);
    const ip = clientAddress(req.ip);
    await consumeLimit(db, LIMITS.loginIp, ip);
    await consumeLimit(db, LIMITS.loginAccountIp, `${email}\0${ip}`);
    await consumeLimit(db, LIMITS.loginAccount, email);
    const { user, session } = await auth.login(email, password, code);
    await clearLimit(db, LIMITS.loginAccountIp, `${email}\0${ip}`);
    const previous = cookie.read(req);
    if (previous) await revokeSession(db, previous);
    cookie.write(res, session);
    sendOk(res, toUserResponse(user));
  });

  router.post('/auth/logout', async (req, res) => {
    const token = cookie.read(req);
    if (token) await revokeSession(db, token);
    cookie.clear(res);
    sendOk(res, true);
  });

  /** Always 200, so signed-out visitors do not cause console errors. */
  router.get('/auth/session', (req, res) => {
    sendOk(res, { user: req.user ? toUserResponse(req.user) : null });
  });

  router.post('/auth/password-reset', async (req, res) => {
    const { email } = parseInput(requestResetBody, req.body);
    await consumeLimit(db, LIMITS.resetIp, clientAddress(req.ip));
    await consumeLimit(db, LIMITS.resetEmail, email);
    await auth.requestPasswordReset(email);
    sendOk(res, { message: 'If that email has an account, a reset link is on its way.' }, 202);
  });

  router.post('/auth/password-reset/confirm', async (req, res) => {
    const { token, password } = parseInput(confirmResetBody, req.body);
    await consumeLimit(db, LIMITS.linkIp, clientAddress(req.ip));
    await auth.resetPassword(token, password);
    cookie.clear(res);
    sendOk(res, { message: 'Your password has been changed. Please sign in.' });
  });

  router.get('/me', (req, res) => sendOk(res, toUserResponse(currentUser(req))));

  router.patch('/me', async (req, res) => {
    const user = currentUser(req);
    const input = parseInput(updateProfileBody, req.body);
    sendOk(res, toUserResponse(await auth.updateProfile(user.id, input)));
  });

  return router;
}
