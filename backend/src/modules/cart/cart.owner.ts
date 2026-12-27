import type { Request } from 'express';
import { TokenCookie } from '../../http/token-cookie.ts';
import type { CartOwner } from './cart.service.ts';

export const createCartCookie = (publicOrigin: string) => new TokenCookie('veyora_cart', publicOrigin);

/** The account if signed in, otherwise this browser's guest cart. Null for a visitor without either. */
export function cartOwnerOf(req: Request, cookie: TokenCookie): CartOwner | null {
  if (req.user) return { userId: req.user.id };
  const guestToken = cookie.read(req);
  return guestToken ? { guestToken } : null;
}
