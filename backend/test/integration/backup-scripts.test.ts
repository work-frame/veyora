import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import pg from 'pg';
import { createTestDatabase } from './harness.ts';
import { migrateTest } from './migrations.ts';

const DEPLOY = fileURLToPath(new URL('../../../deploy/', import.meta.url));
const TOOLS = ['psql', 'pg_dump', 'pg_restore'];
const find = (tool: string) => spawnSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim();
const missing = TOOLS.filter((tool) => !find(tool));

/** Every row of every table, as one text for each table. */
async function contents(url: string): Promise<Record<string, string>> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const tables = (await client.query<{ name: string }>(`SELECT relname AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY 1`)).rows;
    const all: Record<string, string> = {};
    for (const { name } of tables) {
      all[name] = (await client.query<{ rows: string }>(`SELECT coalesce(string_agg(t::text, '|' ORDER BY t::text), '') AS rows FROM public.${pg.escapeIdentifier(name)} t`)).rows[0]?.rows ?? '';
    }
    return all;
  } finally {
    await client.end();
  }
}

test('backup and restore copy everything, refuse a used database, and never show the password', { skip: missing.length > 0 ? `needs ${missing.join(', ')}` : false }, async () => {
  const source = await createTestDatabase('backup_source');
  const copy = await createTestDatabase('backup_copy');
  await migrateTest(source);
  const client = new pg.Client({ connectionString: source });
  await client.connect();
  await client.query(`INSERT INTO categories (name, slug) VALUES ('Saved', 'saved')`);
  await client.end();

  // Stand in front of the real tools and note the arguments of each call.
  const work = mkdtempSync(join(tmpdir(), 'veyora-backup-test-'));
  const calls = join(work, 'calls');
  const bin = join(work, 'bin');
  appendFileSync(calls, '');
  mkdirSync(bin);
  for (const tool of TOOLS) {
    writeFileSync(join(bin, tool), `#!/bin/sh\necho "${tool} $*" >> "${calls}"\nexec "${find(tool)}" "$@"\n`);
    chmodSync(join(bin, tool), 0o755);
  }
  const run = (script: string, url: string, argument: string, cwd = '/') =>
    spawnSync('sh', [cwd === DEPLOY ? script : join(DEPLOY, script), argument], { cwd, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, DATABASE_URL: url } });

  const folder = join(work, 'backups');
  const backup = run('backup.sh', source, folder, DEPLOY); // Also from inside its own folder.
  assert.equal(backup.status, 0, backup.stderr);
  const name = readdirSync(folder).find((file) => file.endsWith('.dump')) ?? '';
  assert.equal(statSync(join(folder, name)).mode & 0o077, 0, 'only its owner can read it');

  const restore = run('restore.sh', copy, join(folder, name));
  assert.equal(restore.status, 0, restore.stderr);
  assert.match(restore.stdout, /Newest migration: 0014/);
  const before = await contents(source);
  assert.equal(Object.keys(before).length, 26);
  assert.match(before.categories ?? '', /Saved/);
  assert.deepEqual(await contents(copy), before);

  const again = run('restore.sh', copy, join(folder, name));
  assert.notEqual(again.status, 0);
  assert.match(again.stderr, /already has 26 tables/);
  appendFileSync(join(folder, name), 'damage');
  assert.notEqual(run('restore.sh', copy, join(folder, name)).status, 0, 'a damaged file is refused');

  const { password } = new URL(source);
  const log = readFileSync(calls, 'utf8');
  for (const tool of TOOLS) assert.match(log, new RegExp(`^${tool} `, 'm'));
  assert.ok(password && !log.includes(password) && !log.includes('postgresql:'), 'no tool got the address as an argument');
  for (const { stdout, stderr } of [backup, restore, again]) assert.ok(!`${stdout}${stderr}`.includes(password));
});
