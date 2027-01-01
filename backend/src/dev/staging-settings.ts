import { isThisComputer } from '../config/env.ts';

/**
 * The staging server's settings, changed so that the shop runs on this computer
 * with the staging database and images. Everything that protects the real server
 * stays: the restricted role, verified TLS and the refusal of demonstration data.
 *
 * Emails always go to the mail catcher on this computer, whatever api.env says.
 */
export function stagingSettings(source: Record<string, string | undefined>, certificate: string): Record<string, string | undefined> {
  const problems: string[] = [];
  const address = source.DATABASE_URL ?? '';
  const url = URL.canParse(address) ? new URL(address) : null;
  if (!url || isThisComputer(address)) problems.push('DATABASE_URL must be the address of the staging database');
  else {
    if (!/^veyora_api(\.|$)/.test(url.username)) problems.push('DATABASE_URL must use the role veyora_api, never the owner');
    if (url.searchParams.get('sslmode') !== 'verify-full') problems.push('DATABASE_URL must use sslmode=verify-full');
    url.searchParams.set('sslrootcert', certificate); // In api.env it is the path inside the container.
  }
  for (const name of ['SUPABASE_URL', 'SUPABASE_SECRET_KEY']) {
    if (!source[name] || source[name].includes('<')) problems.push(`${name} is not filled in`);
  }
  if (!source.AUTH_SECRET || source.AUTH_SECRET.includes('<')) problems.push('AUTH_SECRET is not filled in');
  // This server also sends the emails that wait in the staging database, so their wording must be right here too.
  if (source.SHOP_ENVIRONMENT !== 'staging') problems.push('SHOP_ENVIRONMENT must be "staging"');
  if (source.REVIEW_MODE !== 'true') problems.push('REVIEW_MODE must be "true"');
  // Images and orders of two projects must never mix.
  const project = url?.username.split('.')[1] ?? /^db\.([a-z]+)\.supabase\.co$/.exec(url?.hostname ?? '')?.[1]; // Through the pooler, or directly.
  if (project && source.SUPABASE_URL && !source.SUPABASE_URL.includes('<') && source.SUPABASE_URL !== `https://${project}.supabase.co`) {
    problems.push('SUPABASE_URL and DATABASE_URL belong to different projects');
  }
  if (problems.length > 0) throw new Error(`The staging settings cannot be used:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  return {
    SUPABASE_URL: source.SUPABASE_URL,
    SUPABASE_SECRET_KEY: source.SUPABASE_SECRET_KEY,
    AUTH_SECRET: source.AUTH_SECRET,
    DATABASE_URL: url?.href,
    DATABASE_POOL_MAX: '5',
    SHOP_ENVIRONMENT: source.SHOP_ENVIRONMENT,
    REVIEW_MODE: source.REVIEW_MODE,
    NODE_ENV: 'development',
    HOST: '127.0.0.1',
    PORT: '4000',
    PUBLIC_ORIGIN: 'http://localhost:4000',
    SERVE_FRONTEND: 'true',
    SMTP_URL: 'smtp://127.0.0.1:1026',
    MAIL_FROM: 'Veyora staging <no-reply@veyora.example>',
  };
}
