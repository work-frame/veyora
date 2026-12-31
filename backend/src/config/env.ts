import { z } from 'zod';
import { MAX_FEE_KOBO } from '../modules/delivery/delivery.schemas.ts';

const postgresUrl = z.string().regex(/^postgres(ql)?:\/\/\S+$/, 'must be a postgresql:// URL');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('127.0.0.1'),
    PORT: z.coerce.number().int().min(0).max(65535).default(4000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    DATABASE_URL: postgresUrl,
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    /** Address customers use. Drives origin checks, cookie security and email links. */
    PUBLIC_ORIGIN: z
      .string()
      .refine((v) => URL.canParse(v) && /^https?:$/.test(new URL(v).protocol) && new URL(v).origin === v,
        'must be an origin such as https://shop.example, with no path or trailing slash'),
    SMTP_URL: z.string().regex(/^smtps?:\/\/\S+$/, 'must be an smtp:// or smtps:// URL'),
    MAIL_FROM: z.string().min(3),
    /** Where uploaded product images are kept. Must survive restarts and be backed up. */
    UPLOAD_DIR: z.string().min(1).default('uploads'),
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
