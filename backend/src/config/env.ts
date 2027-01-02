import { z } from 'zod';
import { MAX_FEE_KOBO } from '../modules/delivery/delivery.schemas.ts';

const postgresUrl = z.string().regex(/^postgres(ql)?:\/\/\S+$/, 'must be a postgresql:// URL');

export function isThisComputer(address: string): boolean {
  return URL.canParse(address) && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(address).hostname) && !new URL(address).searchParams.has('host');
}

/** One plain address, without a name. */
const mailAddress = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]{2,}$/;

/** Only for a database on this computer. Public, so it protects nothing. */
const LOCAL_AUTH_SECRET = 'veyora-local-development-only-not-a-secret';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('127.0.0.1'),
    PORT: z.coerce.number().int().min(0).max(65535).default(4000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    /**
     * Makes password hashes and sign-in tokens. Without it a copy of the database is of no use for signing in.
     * Losing or changing it makes every password invalid: see docs/deployment.md.
     */
    AUTH_SECRET: z.string().min(32, 'must be at least 32 characters, from "openssl rand -base64 32"').default(LOCAL_AUTH_SECRET),
    /** Shared with Vercel, which sends it with every request. Two, separated by a comma, while it is replaced. */
    PROXY_SECRET: z
      .string()
      .transform((v) => v.split(',').map((secret) => secret.trim()).filter(Boolean))
      .refine((list) => list.length <= 2 && list.every((secret) => secret.length >= 32), 'must be at least 32 characters, or two such values separated by a comma')
      .transform((list) => (list.length > 0 ? list : undefined))
      .optional(),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    DATABASE_URL: postgresUrl,
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    /** Address customers use. Drives origin checks, cookie security and email links. */
    PUBLIC_ORIGIN: z
      .string()
      .refine((v) => URL.canParse(v) && /^https?:$/.test(new URL(v).protocol) && new URL(v).origin === v,
        'must be an origin such as https://shop.example, with no path or trailing slash'),
    /** Who is told about new orders: up to 5 addresses, separated by commas. Not set: nobody. */
    ORDER_ALERT_EMAILS: z
      .string()
      .transform((v) => v.split(',').map((address) => address.trim()).filter(Boolean))
      .refine((list) => list.length <= 5 && list.every((address) => mailAddress.test(address)), 'must be up to 5 email addresses, separated by commas')
      .optional(),
    /** Receives the messages of the contact form. Not set: the page has no form. */
    CONTACT_EMAIL: z
      .string()
      .trim()
      .refine((v) => v === '' || mailAddress.test(v), 'must be one email address')
      .transform((v) => v || undefined)
      .optional(),
    /** Which shop this is: "staging" shows invented data, "production" is the real one. The same value as on Vercel. */
    SHOP_ENVIRONMENT: z.enum(['staging', 'production']).optional(),
    /** true while the shop is only being shown: order emails then say that the order is fictional. Goes with reviewNotice in js/config.js. With "staging", see also confirmsEmails. */
    REVIEW_MODE: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
    SMTP_URL: z.string().regex(/^smtps?:\/\/\S+$/, 'must be an smtp:// or smtps:// URL'),
    MAIL_FROM: z.string().min(3),
    /** Where uploaded product images are kept. Must survive restarts and be backed up. */
    UPLOAD_DIR: z.string().min(1).default('uploads'),
    /** With both set, product images go to Supabase Storage instead of UPLOAD_DIR. */
    SUPABASE_URL: z
      .string()
      .refine((v) => URL.canParse(v) && new URL(v).origin === v && (v.startsWith('https://') || isThisComputer(v)),
        'must be an origin such as https://<project>.supabase.co, with no path or trailing slash')
      .optional(),
    SUPABASE_SECRET_KEY: z.string().min(20).refine((v) => !v.startsWith('sb_publishable_'), 'must be the secret key, not the publishable one').optional(),
    SUPABASE_IMAGE_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/).default('product-images'),
    /** Highest delivery fee an administrator may save, against typing mistakes. Not set: no such limit. */
    DELIVERY_MAX_FEE_KOBO: z
      .string()
      .regex(/^\d{0,15}$/, 'must be a whole number of kobo')
      .transform((v) => (v === '' ? undefined : Number(v)))
      .refine((v) => v === undefined || (v > 0 && v <= MAX_FEE_KOBO), `must be from 1 to ${MAX_FEE_KOBO}`)
      .optional(),
    /** Development only, and only with everything on this computer: see src/dev/test-order-method.ts. */
    ALLOW_TEST_ORDERS: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
    SERVE_FRONTEND: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  })
  .superRefine((env, ctx) => {
    if ((env.SUPABASE_URL === undefined) !== (env.SUPABASE_SECRET_KEY === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['SUPABASE_URL'], message: 'and SUPABASE_SECRET_KEY must be set together' });
    }
    // Anything less would accept a server that only pretends to be the database.
    if (!isThisComputer(env.DATABASE_URL) && new URL(env.DATABASE_URL).searchParams.get('sslmode') !== 'verify-full') {
      ctx.addIssue({ code: 'custom', path: ['DATABASE_URL'], message: 'must use sslmode=verify-full for a database on another computer' });
    }
    if (env.PROXY_SECRET && env.TRUST_PROXY_HOPS > 0) {
      ctx.addIssue({ code: 'custom', path: ['TRUST_PROXY_HOPS'], message: 'must be 0 with PROXY_SECRET' });
    }
    if (env.NODE_ENV !== 'production') return;
    if (!env.PUBLIC_ORIGIN.startsWith('https://')) {
      ctx.addIssue({ code: 'custom', path: ['PUBLIC_ORIGIN'], message: 'must use https in production' });
    }
    if (env.SERVE_FRONTEND) {
      ctx.addIssue({ code: 'custom', path: ['SERVE_FRONTEND'], message: 'is for development only' });
    }
    if (env.ALLOW_TEST_ORDERS) {
      ctx.addIssue({ code: 'custom', path: ['ALLOW_TEST_ORDERS'], message: 'is for development only' });
    }
  });

export type Env = z.infer<typeof envSchema>;

/**
 * For everything that makes or checks passwords and sessions. Not part of parseEnv,
 * so that migrations and storage commands need no secret that they do not use.
 */
export function assertServerSecrets(env: Env): void {
  const isReal = env.NODE_ENV === 'production' || !isThisComputer(env.DATABASE_URL);
  if (isReal && env.AUTH_SECRET === LOCAL_AUTH_SECRET) throw new Error('AUTH_SECRET is required: at least 32 random characters, kept in a password manager. See docs/deployment.md.');
  // Without either, all visitors would look like one and share every limit.
  if (env.NODE_ENV === 'production' && !env.PROXY_SECRET && env.TRUST_PROXY_HOPS === 0) throw new Error('PROXY_SECRET is required behind Vercel, or TRUST_PROXY_HOPS behind another proxy. See docs/deployment.md.');
}

/**
 * Every server with real customers or a shared database must say which shop it is, and that must fit its emails:
 * only staging may call orders fictional, and it always must. Two settings, so that one mistake is noticed.
 */
export function assertShopEnvironment(env: Pick<Env, 'NODE_ENV' | 'DATABASE_URL' | 'SHOP_ENVIRONMENT' | 'REVIEW_MODE'>): void {
  const { SHOP_ENVIRONMENT: shop, REVIEW_MODE: reviewMode } = env;
  const mustSay = env.NODE_ENV === 'production' || !isThisComputer(env.DATABASE_URL);
  if (mustSay && shop === undefined) throw new Error('SHOP_ENVIRONMENT is required: "staging" for the shop with invented data, "production" for the real one.');
  if (mustSay && reviewMode === undefined) throw new Error('REVIEW_MODE is required: "true" for staging, "false" for production.');
  if (shop === 'staging' && reviewMode !== true) throw new Error('SHOP_ENVIRONMENT is "staging", so REVIEW_MODE must be "true": its orders are fictional.');
  if (shop === 'production' && reviewMode !== false) throw new Error('SHOP_ENVIRONMENT is "production", so REVIEW_MODE must be "false": its orders are real.');
}

/**
 * Whether a new customer must open an emailed link before the account exists. Always, except in the staging shop
 * under review. Needs both settings, so that no single mistake, and no combination that does not fit, switches it off.
 */
export function confirmsEmails(env: Pick<Env, 'SHOP_ENVIRONMENT' | 'REVIEW_MODE'>): boolean {
  return !(env.SHOP_ENVIRONMENT === 'staging' && env.REVIEW_MODE === true);
}

/**
 * Whether a server may run on a database whose delivery history has names starting with "DEMO ". Only the staging shop
 * under review, where everything is invented anyway. It never applies to test orders. Needs both settings, as above.
 */
export function acceptsDemoDelivery(env: Pick<Env, 'SHOP_ENVIRONMENT' | 'REVIEW_MODE'>): boolean {
  return env.SHOP_ENVIRONMENT === 'staging' && env.REVIEW_MODE === true;
}

/** Validates configuration. Errors name the variable but never echo its value. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map((issue) => {
      const name = issue.path.join('.');
      return `  - ${name}: ${source[name] === undefined ? 'is required' : issue.message}`;
    });
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  return result.data;
}
