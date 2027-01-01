import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { test } from 'node:test';
import { sql } from 'kysely';
import { pino } from 'pino';
import { createDatabase } from '../../src/db/pool.ts';
import { createTestDatabase } from './harness.ts';

test('a lost idle connection is replaced, and the log does not show the connection', async () => {
  let log = '';
  const logger = pino(new Writable({ write: (chunk, _encoding, done) => { log += chunk; done(); } }));
  const url = await createTestDatabase('lost_connection');
  const db = createDatabase({ DATABASE_URL: url, DATABASE_POOL_MAX: 1 }, logger);
  const other = createDatabase({ DATABASE_URL: url, DATABASE_POOL_MAX: 1 }, logger);
  try {
    const { rows } = await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(db);
    await sql`SELECT pg_terminate_backend(${rows[0]?.pid})`.execute(other);
    for (let i = 0; i < 100 && !log; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal((await sql<{ one: number }>`SELECT 1 AS one`.execute(db)).rows[0]?.one, 1);
  } finally {
    await db.destroy();
    await other.destroy();
  }
  // One line, so there is one listener, with these fields and no others.
  const entry = JSON.parse(log) as Record<string, unknown>;
  assert.deepEqual(Object.keys(entry).sort(), ['code', 'hostname', 'level', 'msg', 'pid', 'reason', 'time']);
  assert.equal(entry.msg, 'Idle database connection failed');
  assert.equal(entry.code, '57P01');
  const { username, password } = new URL(url);
  for (const secret of [password, username, 'secretKey', 'connectionParameters']) assert.ok(!log.includes(secret), 'the connection is not logged');
});
