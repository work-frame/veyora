/**
 * The demonstration for the client: npm run demo, and npm run demo:reset to start
 * again from the prepared state. Everything in it is invented, and it has a
 * database of its own on this computer. See docs/demo.md. Not part of the build.
 */
import pg from 'pg';
import { parseEnv, isThisComputer, type Env } from '../config/env.ts';
import { createDatabase } from '../db/pool.ts';
import { migrate } from '../db/migrate.ts';
import { createLogger } from '../lib/logger.ts';
import { PAYMENT_METHODS } from '../modules/orders/payment-methods.ts';
import { startServer } from '../start.ts';
import { DEMO_LOGINS, prepareDemo, renewDemoPasswords } from './client-demo-data.ts';

/** Never another name: --reset deletes it. */
const DATABASE = 'veyora_client_demo';
const ORIGIN = 'http://localhost:4000';

function settings(): { env: Env; owner: string; server: string } {
  const local = process.env.DATABASE_URL ?? 'postgresql://veyora:veyora_local_only@127.0.0.1:5433/veyora';
  if (process.env.NODE_ENV === 'production' || !isThisComputer(local)) throw new Error('The demonstration runs only on this computer, with its local database.');
  const at = (database: string) => {
    const url = new URL(local);
    url.pathname = `/${database}`;
    url.search = '';
    return url;
  };
  const restricted = at(DATABASE);
  restricted.searchParams.set('options', '-c role=veyora_api'); // With the rights of the real server.
  const env = parseEnv({
    NODE_ENV: 'development', HOST: '127.0.0.1', PORT: '4000', LOG_LEVEL: 'warn', SERVE_FRONTEND: 'true', PUBLIC_ORIGIN: ORIGIN,
    DATABASE_URL: restricted.href, UPLOAD_DIR: 'uploads/client-demo',
    SMTP_URL: 'smtp://127.0.0.1:1026', MAIL_FROM: 'Veyora demonstration <no-reply@veyora.example>', // The mail catcher.
    ORDER_ALERT_EMAILS: 'orders@veyora.example', CONTACT_EMAIL: 'hello@veyora.example',
  });
  return { env, owner: at(DATABASE).href, server: at('postgres').href };
}

/** An empty database with all tables. Deletes the one of an earlier demonstration, and no other. */
async function createDatabaseFor(server: string, owner: string, env: Env): Promise<void> {
  const client = new pg.Client({ connectionString: server });
  await client.connect();
  try {
    const { rows } = await client.query('SELECT 1 FROM pg_stat_activity WHERE datname = $1', [DATABASE]);
    if (rows.length > 0) throw new Error('The demonstration is running. Stop it with Ctrl+C first.');
    await client.query(`DROP DATABASE IF EXISTS ${DATABASE}`);
    await client.query(`CREATE DATABASE ${DATABASE}`);
  } finally {
    await client.end();
  }
  await migrate(owner, createLogger(env));
}

/** Whether an earlier run got to its end. A half-prepared one is made again. */
async function isReady(owner: string): Promise<boolean> {
  const client = new pg.Client({ connectionString: owner });
  try {
    await client.connect();
    const { rows } = await client.query<{ comment: string | null }>('SELECT shobj_description(oid, \'pg_database\') AS comment FROM pg_database WHERE datname = current_database()');
    return rows[0]?.comment === 'ready';
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === '3D000') return false; // It does not exist.
    throw err;
  } finally {
    await client.end().catch(() => {});
  }
}

try {
  const { env, owner, server } = settings();
  const reset = process.argv.includes('--reset');
  if (reset || !(await isReady(owner))) {
    console.log('Preparing the demonstration…');
    await createDatabaseFor(server, owner, env);
    const db = createDatabase({ DATABASE_URL: owner, DATABASE_POOL_MAX: 5 }, createLogger(env));
    try {
      await prepareDemo(db, env);
    } finally {
      await db.destroy();
    }
    const client = new pg.Client({ connectionString: owner });
    await client.connect();
    await client.query(`COMMENT ON DATABASE ${DATABASE} IS 'ready'`);
    await client.end();
  }
  else {
    // Prepared by an earlier version, perhaps: brings it up to date and keeps everything in it.
    await migrate(owner, createLogger(env));
    const db = createDatabase({ DATABASE_URL: owner, DATABASE_POOL_MAX: 1 }, createLogger(env));
    try {
      await renewDemoPasswords(db, env);
    } finally {
      await db.destroy();
    }
  }
  if (reset) console.log('The demonstration is prepared again. Start it with: npm run demo');
  else {
    // An invented shop, so the usual check for demonstration data does not apply. The payment methods are the real ones.
    await startServer(env, { paymentMethods: PAYMENT_METHODS });
    console.log(`
Veyora demonstration. Everything in it is invented. Stop it with Ctrl+C.

  Shop             ${ORIGIN}
  Administration   ${ORIGIN}/admin/index.html
  Emails           http://127.0.0.1:8026

  Administrator    ${DEMO_LOGINS.admin.email}   ${DEMO_LOGINS.admin.password}
  Customer         ${DEMO_LOGINS.customer.email}   ${DEMO_LOGINS.customer.password}
`);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
