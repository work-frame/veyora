import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { createApp } from '../../src/app.ts';
import { createDatabase, type Database } from '../../src/db/pool.ts';
import type { Role } from '../../src/db/schema.ts';
import { Background } from '../../src/lib/background.ts';
import type { MailMessage } from '../../src/mail/mailer.ts';
import type { PaymentMethod } from '../../src/modules/orders/payment-methods.ts';
import { AuthKeys } from '../../src/modules/auth/keys.ts';
import { hashPassword } from '../../src/modules/auth/passwords.ts';
import { silentLogger, testEnv, testImages } from '../helpers.ts';
import { migrateTest } from './migrations.ts';

export const testKeys = new AuthKeys(testEnv.AUTH_SECRET);
export const PASSWORD = 'correct horse battery';

/** Creates an empty database for one test file, so files can run in parallel. */
export async function createTestDatabase(name: string): Promise<string> {
  const base = process.env.TEST_DATABASE_URL;
  if (!base) throw new Error('TEST_DATABASE_URL is required for integration tests.');
  const url = new URL(base);
  if (!url.pathname.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must point at a database whose name ends in _test.');
  }
  assert.match(name, /^[a-z_]+$/);
  const database = `veyora_${name}_test`;
  const client = new pg.Client({ connectionString: base });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${database}`);
  } finally {
    await client.end();
  }
  url.pathname = `/${database}`;
  return url.href;
}

/** The same database as the server uses it in production: with the restricted role of migration 0012. */
export function asApiRole(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  url.searchParams.set('options', '-c role=veyora_api');
  return url.href;
}

export interface Reply {
  status: number;
  headers: Headers;
  // Response bodies are asserted field by field in each test.
  body: any;
}

/** A browser-like client: keeps cookies and sends Origin. */
export class Client {
  readonly #baseUrl: string;
  readonly #cookies = new Map<string, string>();

  /** The whole Cookie header, or undefined if there are no cookies. */
  get cookie(): string | undefined {
    return [...this.#cookies].map(([name, value]) => `${name}=${value}`).join('; ') || undefined;
  }

  set cookie(header: string | undefined) {
    this.#cookies.clear();
    for (const pair of header?.split('; ') ?? []) this.#store(pair);
  }

  #store(pair: string): void {
    const [name = '', value = ''] = pair.split('=', 2);
    if (value) this.#cookies.set(name, value);
    else this.#cookies.delete(name);
  }

  constructor(baseUrl: string) {
    this.#baseUrl = baseUrl;
  }

  async request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
    const res = await fetch(`${this.#baseUrl}/api/v1${path}`, {
      method,
      headers: {
        origin: testEnv.PUBLIC_ORIGIN,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    for (const cookie of res.headers.getSetCookie()) {
      this.#store(cookie.split(';')[0] ?? '');
    }
    return { status: res.status, headers: res.headers, body: await res.json() };
  }

  get = (path: string) => this.request('GET', path);
  post = (path: string, body: unknown = {}) => this.request('POST', path, body);
  patch = (path: string, body: unknown) => this.request('PATCH', path, body);
  put = (path: string, body: unknown) => this.request('PUT', path, body);
  delete = (path: string) => this.request('DELETE', path);

  /** Sends raw bytes, as the image upload does. */
  async upload(path: string, data: Buffer, type: string): Promise<Reply> {
    const res = await fetch(`${this.#baseUrl}/api/v1${path}`, {
      method: 'POST',
      headers: { origin: testEnv.PUBLIC_ORIGIN, 'content-type': type, ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: new Uint8Array(data),
    });
    return { status: res.status, headers: res.headers, body: await res.json() };
  }
}

export interface Harness {
  baseUrl: string;
  /** The owner of the tables, for preparing and inspecting data. The server itself uses the restricted role. */
  db: Database;
  databaseUrl: string;
  background: Background;
  outbox: MailMessage[];
  client(): Client;
  createUser(email: string, role?: Role): Promise<string>;
  signIn(email: string): Promise<Client>;
  /** Waits for background email, then returns the newest link token sent to an address. */
  tokenFor(email: string): Promise<string>;
  resetLimits(): Promise<unknown>;
  close(): Promise<void>;
}

/** Without payment methods, the shop's own list applies. */
export async function createHarness(name: string, { paymentMethods, env = {} }: { paymentMethods?: PaymentMethod[]; env?: Partial<typeof testEnv> } = {}): Promise<Harness> {
  const databaseUrl = await createTestDatabase(name);
  await migrateTest(databaseUrl);
  const db = createDatabase({ DATABASE_URL: databaseUrl, DATABASE_POOL_MAX: 10 }, silentLogger);
  const apiDb = createDatabase({ DATABASE_URL: asApiRole(databaseUrl), DATABASE_POOL_MAX: 10 }, silentLogger);
  const background = new Background(silentLogger);
  const outbox: MailMessage[] = [];
  const mailer = { send: async (message: MailMessage) => void outbox.push(message) };
  const server = createApp({ env: { ...testEnv, ...env }, logger: silentLogger, db: apiDb, mailer, background, images: testImages, ...(paymentMethods ? { paymentMethods } : {}) }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const harness: Harness = {
    baseUrl,
    db,
    databaseUrl,
    background,
    outbox,
    client: () => new Client(baseUrl),
    async createUser(email, role = 'customer') {
      const id = randomUUID();
      const row = await db
        .insertInto('users')
        .values({ email, id, full_name: 'Test Person', password_hash: await hashPassword(testKeys, { kind: 'user', id }, PASSWORD), role })
        .returning('id')
        .executeTakeFirstOrThrow();
      return row.id;
    },
    async signIn(email) {
      const client = new Client(baseUrl);
      const res = await client.post('/auth/login', { email, password: PASSWORD });
      assert.equal(res.status, 200);
      return client;
    },
    async tokenFor(email) {
      await background.idle();
      const message = outbox.findLast((m) => m.to === email);
      const token = message && /#token=([\w-]{43})/.exec(message.text)?.[1];
      assert.ok(token, `expected an emailed link for ${email}`);
      return token;
    },
    resetLimits: () => db.deleteFrom('rate_limits').execute(),
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await background.idle();
      await apiDb.destroy();
      await db.destroy();
    },
  };
  return harness;
}
