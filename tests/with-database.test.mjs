import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { libpqVariables } from '../deploy/with-database.mjs';

const script = new URL('../deploy/with-database.mjs', import.meta.url).pathname;
const address = 'postgresql://postgres.abc:p%40ss%23$1@db.example:6000/postgres?sslmode=verify-full&sslrootcert=/a/ca.crt';

test('an address becomes the variables of the PostgreSQL tools', () => {
  assert.deepEqual(libpqVariables(address), {
    PGHOST: 'db.example', PGPORT: '6000', PGUSER: 'postgres.abc', PGPASSWORD: 'p@ss#$1', PGDATABASE: 'postgres', PGSSLMODE: 'verify-full', PGSSLROOTCERT: '/a/ca.crt',
  });
});

test('nothing is ignored silently, and errors do not repeat the address', () => {
  for (const wrong of [undefined, '', 'p%40ss', 'mysql://u:p%40ss@h/d', `${address}&options=x`, 'postgresql://u:p%40ss@h', 'postgresql://u:p%40ss@h/', 'postgresql://h/d', 'postgresql:///d']) {
    assert.throws(() => libpqVariables(wrong), (err) => !err.message.includes('p%40ss') && !err.message.includes('p@ss'));
  }
});

test('the tool gets the password in its environment only, and its result is passed on', () => {
  const look = 'console.log(JSON.stringify({ args: process.argv, pw: process.env.PGPASSWORD, url: process.env.DATABASE_URL, service: process.env.PGSERVICE })); process.exit(7)';
  const run = spawnSync(process.execPath, [script, process.execPath, '-e', look, 'argument'], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: address, PGSERVICE: 'elsewhere' } });
  const seen = JSON.parse(run.stdout);
  assert.equal(run.status, 7);
  assert.equal(seen.pw, 'p@ss#$1');
  assert.equal(seen.url, undefined);
  assert.equal(seen.service, undefined, 'the shell cannot lead it to another database');
  assert.ok(!JSON.stringify(seen.args).includes('ss'));
});

test('the backup and restore scripts never pass the address as an argument', async () => {
  for (const name of ['backup.sh', 'restore.sh']) {
    const text = await readFile(new URL(`../deploy/${name}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /(psql|pg_dump|pg_restore|--dbname=)[^\n]*DATABASE_URL/);
  }
});
