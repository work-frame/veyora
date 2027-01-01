import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import test from 'node:test';
import express from 'express';
import { pino } from 'pino';
import { createApp } from '../../src/app.ts';
import { createDatabase } from '../../src/db/pool.ts';
import { createErrorHandler } from '../../src/http/error-handler.ts';
import { AppError } from '../../src/lib/errors.ts';
import { Background } from '../../src/lib/background.ts';
import type { Logger } from '../../src/lib/logger.ts';
import { silentLogger, testEnv, testImages, withServer } from '../helpers.ts';

async function readError(res: Response): Promise<{ code: string; fieldErrors?: Record<string, string> }> {
  const body = (await res.json()) as { error: { code: string; fieldErrors?: Record<string, string> } };
  return body.error;
}

// Nothing listens on port 1, so every query fails to connect.
const brokenDb = createDatabase({ DATABASE_URL: 'postgresql://x:x@127.0.0.1:1/x', DATABASE_POOL_MAX: 1 }, silentLogger);

const buildApp = (logger: Logger, env = testEnv) =>
  createApp({ env, logger, db: brokenDb, mailer: { send: async () => {} }, background: new Background(logger), images: testImages });

const app = buildApp(silentLogger);

test('liveness succeeds even when the database is down', () =>
  withServer(app, async (url) => {
    const res = await fetch(`${url}/health/live`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, data: { status: 'ok', environment: null, reviewMode: false }, error: null });
  }));

test('readiness returns 503 without leaking the cause', () =>
  withServer(app, async (url) => {
    const res = await fetch(`${url}/health/ready`);
    const body = await res.text();
    assert.equal(res.status, 503);
    assert.equal(JSON.parse(body).error.code, 'SERVICE_UNAVAILABLE');
    assert.ok(!/ECONNREFUSED|127\.0\.0\.1/.test(body));
  }));

test('an unreachable database is a temporary failure, without leaking the cause', () =>
  withServer(app, async (url) => {
    const res = await fetch(`${url}/api/v1/products`);
    const body = await res.text();
    assert.equal(res.status, 503);
    assert.equal(JSON.parse(body).error.code, 'SERVICE_UNAVAILABLE');
    assert.ok(!/ECONNREFUSED|127\.0\.0\.1/.test(body));
  }));

test('no failure to connect writes the password or the address of the database to the log', async () => {
  let log = '';
  const logger = pino(new Writable({ write: (chunk, _encoding, done) => { log += chunk; done(); } }));
  const db = createDatabase({ DATABASE_URL: 'postgresql://x:hunter2@127.0.0.1:1/x', DATABASE_POOL_MAX: 1 }, logger);
  const failing = createApp({ env: testEnv, logger, db, mailer: { send: async () => {} }, background: new Background(logger), images: testImages });
  await withServer(failing, async (url) => {
    await fetch(`${url}/health/ready`);
    await fetch(`${url}/api/v1/products`);
  });
  assert.match(log, /Readiness check failed/);
  assert.match(log, /The database cannot be reached/);
  assert.ok(!/hunter2|postgresql:|connectionParameters|secretKey/.test(log));
});

test('unknown routes return the standard error envelope and safe headers', () =>
  withServer(app, async (url) => {
    const res = await fetch(`${url}/nope`);
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), {
      ok: false,
      data: null,
      error: { code: 'NOT_FOUND', message: 'The requested resource was not found.' },
    });
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(res.headers.get('x-request-id') ?? '', /^[0-9a-f-]{36}$/);
  }));

test('malformed and oversized JSON are client errors', () =>
  withServer(app, async (url) => {
    const post = (body: string) =>
      fetch(`${url}/api/v1/nope`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: testEnv.PUBLIC_ORIGIN },
        body,
      });

    const malformed = await post('{"a":');
    assert.equal(malformed.status, 400);
    assert.equal((await readError(malformed)).code, 'VALIDATION_ERROR');

    const oversized = await post(JSON.stringify({ a: 'x'.repeat(150_000) }));
    assert.equal(oversized.status, 413);
    assert.equal((await readError(oversized)).code, 'PAYLOAD_TOO_LARGE');
  }));

test('unexpected errors are hidden; expected errors keep field messages', async () => {
  const failing = express();
  failing.get('/boom', async () => {
    throw new Error('relation "users" does not exist');
  });
  failing.get('/invalid', () => {
    throw new AppError('VALIDATION_ERROR', 'Check the form.', { email: 'Enter a valid email address.' });
  });
  failing.use(createErrorHandler(silentLogger));

  await withServer(failing, async (url) => {
    const boom = await fetch(`${url}/boom`);
    const body = await boom.text();
    assert.equal(boom.status, 500);
    assert.equal(JSON.parse(body).error.code, 'UNKNOWN');
    assert.ok(!body.includes('relation'));

    const invalid = await fetch(`${url}/invalid`);
    assert.equal(invalid.status, 400);
    assert.deepEqual((await readError(invalid)).fieldErrors, { email: 'Enter a valid email address.' });
  });
});

test('request logs omit query strings, cookies and authorization headers', async () => {
  let output = '';
  const sink = new Writable({
    write(chunk, _encoding, done) {
      output += String(chunk);
      done();
    },
  });
  const logged = buildApp(pino(sink));

  await withServer(logged, async (url) => {
    await fetch(`${url}/health/live?token=reset-secret`, {
      headers: { cookie: 'sid=cookie-secret', authorization: 'Bearer auth-secret' },
    }).then((res) => res.text());
  });

  assert.match(output, /"path":"\/health\/live"/);
  assert.doesNotMatch(output, /reset-secret|cookie-secret|auth-secret/);
});

test('the development storefront exposes only public files', () =>
  withServer(buildApp(silentLogger, { ...testEnv, SERVE_FRONTEND: true }), async (url) => {
    for (const path of ['/', '/login.html', '/js/config.js', '/admin/index.html']) {
      assert.equal((await fetch(url + path)).status, 200, path);
    }
    for (const path of ['/backend/.env', '/.git/config', '/project.md', '/docs/security.md', '/js/%2e%2e/backend/.env', '/js/..%2fbackend/.env']) {
      assert.ok((await fetch(url + path)).status >= 400, path);
    }
  }));
