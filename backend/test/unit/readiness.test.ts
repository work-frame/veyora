import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { Kysely, PostgresDialect, type PostgresPool } from 'kysely';
import type { Schema } from '../../src/db/schema.ts';
import { createErrorHandler } from '../../src/http/error-handler.ts';
import { createHealthRouter } from '../../src/modules/health/health.routes.ts';
import { silentLogger, withServer } from '../helpers.ts';

/** A database whose connection is whatever `connect` makes of it. */
const databaseThat = (connect: () => Promise<unknown>) =>
  new Kysely<Schema>({ dialect: new PostgresDialect({ pool: { connect, end: async () => {} } as unknown as PostgresPool }) });
const serve = (db: Kysely<Schema>, timeoutMs: number) => express().use(createHealthRouter(db, silentLogger, timeoutMs)).use(createErrorHandler(silentLogger));

test('the time limit covers the very first query, from its beginning', () =>
  withServer(serve(databaseThat(() => new Promise(() => {})), 80), async (url) => {
    const started = Date.now();
    assert.equal((await fetch(`${url}/ready`, { signal: AbortSignal.timeout(2_000) })).status, 503);
    assert.ok(Date.now() - started < 1_000);
  }));

test('a database that fails after the limit does not cause an unhandled rejection', async () => {
  const unhandled: unknown[] = [];
  const note = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', note);
  const late = () => new Promise((_resolve, reject) => { setTimeout(() => reject(new Error('late')), 120); });
  await withServer(serve(databaseThat(late), 40), async (url) => {
    assert.equal((await fetch(`${url}/ready`)).status, 503);
    await new Promise((resolve) => setTimeout(resolve, 200));
  });
  process.off('unhandledRejection', note);
  assert.deepEqual(unhandled, []);
});

test('the timer is stopped and the connection given back after every kind of answer', async (t) => {
  const LIMIT = 61_234; // Recognisable among the timers of others.
  const started: unknown[] = [];
  const stopped: unknown[] = [];
  const { setTimeout: start, clearTimeout: stop } = globalThis;
  t.mock.method(globalThis, 'setTimeout', ((run: () => void, ms?: number) => { const timer = start(run, ms); if (ms === LIMIT) started.push(timer); return timer; }) as typeof setTimeout);
  t.mock.method(globalThis, 'clearTimeout', ((timer: NodeJS.Timeout) => { stopped.push(timer); stop(timer); }) as typeof clearTimeout);
  let released = 0;
  const answering = async () => ({ query: async () => ({ command: 'SELECT', rowCount: 1, rows: [{}] }), release: () => { released += 1; } });
  const failing = async () => { throw new Error('down'); };
  for (const [connect, status] of [[answering, 200], [failing, 503]] as const) {
    await withServer(serve(databaseThat(connect), LIMIT), async (url) => assert.equal((await fetch(`${url}/ready`)).status, status));
  }
  assert.equal(started.length, 2);
  for (const timer of started) assert.ok(stopped.includes(timer));
  assert.equal(released, 1);
});
