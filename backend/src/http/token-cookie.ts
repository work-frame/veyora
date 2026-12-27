import type { CookieOptions, Request, Response } from 'express';

/** An HttpOnly cookie holding a token from createToken(). */
export class TokenCookie {
  readonly name: string;
  readonly #options: CookieOptions;

  constructor(name: string, publicOrigin: string) {
    const secure = publicOrigin.startsWith('https://');
    // The __Host- prefix makes browsers insist on Secure, Path=/ and no Domain.
    this.name = secure ? `__Host-${name}` : name;
    this.#options = { httpOnly: true, secure, sameSite: 'lax', path: '/' };
  }

  read(req: Request): string | null {
    for (const part of (req.headers.cookie ?? '').split(';')) {
      const [name, value] = part.trim().split('=', 2);
      if (name === this.name && value && /^[\w-]{43}$/.test(value)) return value;
    }
    return null;
  }

  write(res: Response, { token, expiresAt }: { token: string; expiresAt: Date }): void {
    res.cookie(this.name, token, { ...this.#options, expires: expiresAt });
  }

  clear(res: Response): void {
    res.clearCookie(this.name, this.#options);
  }
}
