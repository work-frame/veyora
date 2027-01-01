import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, beforeEach, test } from 'node:test';
import sharp from 'sharp';
import { createApp } from '../../src/app.ts';
import { createDatabase } from '../../src/db/pool.ts';
import { codeFor, createCodeKey, saveCodeKey, stepAt } from '../../src/modules/auth/sign-in-codes.ts';
import { silentLogger, testEnv, testImages } from '../helpers.ts';
import { asApiRole, createHarness, PASSWORD, testKeys } from './harness.ts';

/**
 * The production server behind stand-ins for Vercel and Render. The one for Vercel reads
 * vercel.json, so a mistake there is found here. What the real ones do beyond their
 * documentation is checked on staging, with deploy/check-hosted.mjs.
 */
const h = await createHarness('hosting');
const api = createDatabase({ DATABASE_URL: asApiRole(h.databaseUrl), DATABASE_POOL_MAX: 5 }, silentLogger);
const SITE = 'https://veyora-shop.vercel.app';
const SECRET = 'the value that Vercel and Render share';
const servers: Server[] = [];
const listen = async (server: Server) => {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
};
const env = { ...testEnv, NODE_ENV: 'production' as const, PUBLIC_ORIGIN: SITE, PROXY_SECRET: [SECRET, 'the next value, while it is being replaced'] };
const app = await listen(createServer(createApp({ env, logger: silentLogger, db: api, mailer: { send: async () => {} }, background: h.background, images: testImages })));

function forward(port: number, path: string, change: (headers: IncomingMessage['headers']) => object) {
  return (req: IncomingMessage, res: ServerResponse) => {
    const upstream = request({ host: '127.0.0.1', port, path, method: req.method, headers: { ...req.headers, ...change(req.headers) } as Record<string, string> }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    });
    req.pipe(upstream);
  };
}
// Adds the address of whoever called it, as Render's users report.
const render = await listen(createServer((req, res) => forward(app, req.url ?? '/', (headers) => ({ 'x-forwarded-for': [headers['x-forwarded-for'], '192.0.2.200'].filter(Boolean).join(', ') }))(req, res)));

const config = JSON.parse(readFileSync(new URL('../../../vercel.json', import.meta.url), 'utf8'));
let visitor = '203.0.113.1';
const vercel = await listen(createServer((req, res) => {
  const settings: Record<string, string> = { VEYORA_API_HOST: 'veyora-api.onrender.com', PROXY_SECRET: SECRET };
  const fill = (text: string, names: string[]) => names.reduce((t, name) => t.replaceAll(`\${${name}}`, settings[name] ?? '').replaceAll(`$${name}`, settings[name] ?? ''), text);
  const [path = '/', query] = (req.url ?? '/').split('?');
  const route = config.routes.find((r: { src: string }) => new RegExp(`^${r.src}$`).test(path));
  if (!route) return void res.writeHead(404).end('page');
  const target = new URL(path.replace(new RegExp(`^${route.src}$`), fill(route.dest, route.env)));
  assert.equal(target.origin, 'https://veyora-api.onrender.com');
  const added = Object.fromEntries(route.transforms.map((t: { target: { key: string }; args: string; env: string[] }) => [t.target.key, fill(t.args, t.env)]));
  // Vercel replaces what a visitor claims about their address.
  forward(render, `${target.pathname}${query ? `?${query}` : ''}`, () => ({ ...added, 'x-forwarded-for': visitor, host: target.host }))(req, res);
}));
after(async () => {
  for (const server of servers) { server.closeAllConnections(); server.close(); }
  await api.destroy();
  await h.close();
});
beforeEach(() => h.resetLimits());

/** Cookies as a browser keeps them for one site over https. */
function browser(port = vercel, headers: Record<string, string> = {}) {
  const jar = new Map<string, string>();
  return async (method: string, path: string, body?: object | Buffer, extra: Record<string, string> = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1${path}`, {
      method,
      headers: { ...(method === 'GET' ? {} : { origin: SITE }), cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...(body && !Buffer.isBuffer(body) ? { 'content-type': 'application/json' } : {}), ...headers, ...extra },
      ...(body ? { body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body) } : {}),
    });
    for (const cookie of res.headers.getSetCookie()) {
      assert.match(cookie, /^__Host-[^;]+; Path=\/; Expires=[^;]+; HttpOnly; Secure; SameSite=Lax$/);
      const [name = '', value = ''] = cookie.split(';')[0]?.split('=') ?? [];
      if (value) jar.set(name, value);
      else jar.delete(name);
    }
    return { status: res.status, headers: res.headers, body: (await res.json()) as any };
  };
}

test('customers and administrators can work through Vercel', async () => {
  await h.createUser('shopper@example.test');
  const admin = await h.createUser('admin@example.test', 'admin');
  const key = createCodeKey();
  await saveCodeKey(h.db, testKeys, admin, key, 0);

  const shopper = browser();
  const products = await shopper('GET', '/products?search=shoe&page=1');
  assert.deepEqual([products.status, products.headers.get('cache-control'), products.headers.get('access-control-allow-origin')], [200, 'no-store', null]);
  assert.equal((await shopper('POST', '/auth/login', { email: 'shopper@example.test', password: PASSWORD })).status, 200);
  assert.equal((await shopper('GET', '/me')).status, 200);
  assert.equal((await shopper('GET', '/admin/session')).status, 403);
  assert.equal((await shopper('POST', '/auth/logout')).status, 200);
  assert.equal((await shopper('GET', '/me')).status, 401);

  const office = browser();
  assert.equal((await office('POST', '/auth/login', { email: 'admin@example.test', password: PASSWORD, code: codeFor(key, stepAt(Date.now())) })).status, 200);
  assert.equal((await office('GET', '/admin/session')).status, 200);
  const photo = await sharp({ create: { width: 600, height: 600, channels: 3, background: '#777' } }).png().toBuffer();
  assert.equal((await office('POST', '/admin/images', photo, { 'content-type': 'image/png' })).status, 201);
  assert.equal((await office('POST', '/admin/images', Buffer.alloc(2_200_000), { 'content-type': 'image/png' })).status, 413);
});

test('nobody reaches the API without Vercel, except for the health checks', async () => {
  for (const port of [render, app]) {
    for (const headers of [{}, { 'x-veyora-proxy': '' }, { 'x-veyora-proxy': 'a guess' }, { 'x-veyora-proxy': '$PROXY_SECRET' }] as Record<string, string>[]) {
      const res = await browser(port, headers)('GET', '/products');
      assert.deepEqual([res.status, res.body.error.code], [403, 'FORBIDDEN']);
    }
    for (const path of ['live', 'ready']) assert.equal((await fetch(`http://127.0.0.1:${port}/health/${path}`)).status, 200);
  }
  assert.equal((await browser(render, { 'x-veyora-proxy': env.PROXY_SECRET[1] ?? '' })('GET', '/products')).status, 200, 'the second value, while it is replaced');
});

test('each visitor has their own limit, whatever address they claim', async () => {
  const register = (n: number, claim: string) => browser(vercel, { 'x-forwarded-for': claim, 'x-real-ip': claim })('POST', '/auth/register', { fullName: 'Test Person', email: `v${visitor}-${n}@example.test`, password: 'long enough', acceptTerms: true });
  const statuses = [];
  for (let n = 0; n < 21; n += 1) statuses.push((await register(n, `198.51.100.${n}`)).status);
  assert.deepEqual(statuses, [...Array(20).fill(202), 429]);
  visitor = '203.0.113.2';
  assert.equal((await register(0, '198.51.100.1')).status, 202);
});

test('another website, a preview address and a request without an origin cannot change anything', async () => {
  for (const origin of ['https://evil.example', 'https://veyora-shop-git-main.vercel.app', 'http://veyora-shop.vercel.app', 'null', '']) {
    const res = await browser(vercel, { origin })('POST', '/auth/login', { email: 'shopper@example.test', password: PASSWORD });
    assert.deepEqual([res.status, res.headers.get('access-control-allow-origin'), res.headers.get('set-cookie')], [403, null, null], origin);
  }
});
