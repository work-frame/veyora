import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { buildSite, findSettingProblems, findShopProblems } from '../deploy/build-site.mjs';

const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');

test('only what visitors may see is published, and everything the pages need', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'veyora-site-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const out = pathToFileURL(`${folder}/site/`);
  await buildSite(root, out, { environment: 'staging' });
  assert.deepEqual(JSON.parse(await readFile(new URL('environment.json', out), 'utf8')), { environment: 'staging' });
  const files = (await readdir(out, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(folder.length + 6));
  for (const file of files) assert.match(file, /^((admin|assets|css|js)\/.+|[a-z-]+\.html|robots\.txt|environment\.json)$/, file);
  for (const file of files) assert.doesNotMatch(file, /(^|\/)\.|\.(ts|sql|sh|env|md|map|pem|key)$|design-system/, file);
  const have = new Set(files);
  for (const page of files.filter((f) => f.endsWith('.html'))) {
    const html = await readFile(new URL(page, out), 'utf8');
    for (const [, path] of html.matchAll(/(?:src|href)="(\.{1,2}\/[^"?#]+)/g)) assert.ok(have.has(new URL(path, new URL(page, 'http://x/')).pathname.slice(1)), `${page}: ${path}`);
  }
  assert.match(await readFile(new URL('robots.txt', out), 'utf8'), /^Disallow: \/$/m);
  await buildSite(root, out, { allowSearch: true });
  assert.match(await readFile(new URL('robots.txt', out), 'utf8'), /^Disallow: \/admin\/$/m);
});

test('a build on Vercel stops without its settings, and never repeats a secret', () => {
  const good = { VERCEL: '1', VEYORA_API_HOST: 'veyora-api.onrender.com', PROXY_SECRET: 'A'.repeat(43) + '=' };
  assert.deepEqual(findSettingProblems(good), []);
  assert.deepEqual(findSettingProblems({}), []);
  for (const wrong of [{ VEYORA_API_HOST: undefined }, { VEYORA_API_HOST: 'https://veyora-api.onrender.com' }, { VEYORA_API_HOST: 'x.com/path' }, { PROXY_SECRET: undefined }, { PROXY_SECRET: 'short-secret' }, { PROXY_SECRET: `${'A'.repeat(40)},${'B'.repeat(40)}` }, { VEYORA_ALLOW_SEARCH: 'yes' }]) {
    const problems = findSettingProblems({ ...good, ...wrong });
    assert.equal(problems.length, 1, JSON.stringify(wrong));
    assert.doesNotMatch(problems[0], /short-secret|AAAA/);
  }
});

test('Vercel sends the same security headers as the other configuration', async () => {
  const { headers, routes, rewrites } = JSON.parse(await read('vercel.json'));
  const sent = Object.fromEntries(headers[0].headers.map(({ key, value }) => [key, value]));
  const caddy = await read('deploy/Caddyfile');
  for (const [key, value] of Object.entries(sent)) assert.ok(caddy.includes(`${key} "${value}"`) || caddy.includes(`${key} ${value}`), key);
  assert.ok(new RegExp(`^${headers[0].source}$`).test('/admin/index.html'));
  assert.ok(!new RegExp(`^${headers[0].source}$`).test('/api/v1/products'), 'the API sends its own');
  assert.equal(rewrites, undefined);
  assert.equal(routes.length, 1);
});

test('no secret is written in the files for the hosts, and staging and the real shop differ where they must', async () => {
  const [staging, production] = await Promise.all(['staging', 'production'].map((name) => read(`deploy/render.${name}.yaml`)));
  for (const file of [staging, production]) {
    for (const name of ['DATABASE_URL', 'AUTH_SECRET', 'PROXY_SECRET', 'SUPABASE_SECRET_KEY', 'SMTP_URL', 'PUBLIC_ORIGIN']) assert.match(file, new RegExp(`key: ${name}, sync: false`));
    assert.match(file, /autoDeployTrigger: "off"/);
    assert.match(file, /healthCheckPath: \/health\/live/);
  }
  assert.match(production, /^    name: veyora-api$/m);
  assert.doesNotMatch(production, /plan: free/);
  assert.match(staging, /key: SHOP_ENVIRONMENT, value: staging \}.*\n.*key: REVIEW_MODE, value: "true"/);
  assert.match(production, /key: SHOP_ENVIRONMENT, value: production \}.*\n.*key: REVIEW_MODE, value: "false"/);
  const settings = (file) => [...file.matchAll(/^ +- \{ key.*$/gm)].map((m) => m[0]).filter((line) => !/REVIEW_MODE|SHOP_ENVIRONMENT/.test(line));
  assert.deepEqual(settings(staging), settings(production));
  for (const file of ['vercel.json', 'deploy/vercel.env.example', 'deploy/render.env.example']) assert.doesNotMatch(await read(file), /sb_secret_|[A-Za-z0-9+/]{43}=/);
});

test('only staging with the notice, and production without it, can be built', () => {
  const values = { SHOP_ENVIRONMENT: [undefined, '', 'Staging', 'prod', 'staging', 'production'], REVIEW_MODE: [undefined, '', 'yes', 'TRUE', 'true', 'false'] };
  const built = [];
  let tried = 0;
  for (const SHOP_ENVIRONMENT of values.SHOP_ENVIRONMENT) for (const REVIEW_MODE of values.REVIEW_MODE) for (const notice of ['Review version.', null, '']) {
    for (const branch of [undefined, 'main', 'staging', 'production']) for (const VERCEL_ENV of [undefined, 'preview', 'production']) for (const VEYORA_ALLOW_SEARCH of [undefined, 'true']) {
      tried += 1;
      const problems = findShopProblems({ VERCEL: '1', SHOP_ENVIRONMENT, REVIEW_MODE, VERCEL_GIT_COMMIT_REF: branch, VERCEL_ENV, VEYORA_ALLOW_SEARCH }, notice);
      if (problems.length === 0) built.push(`${SHOP_ENVIRONMENT} ${REVIEW_MODE} ${notice ? 'notice' : 'no notice'}${branch === 'production' ? ' from production' : ''}`);
    }
  }
  assert.equal(tried, 6 * 6 * 3 * 4 * 3 * 2);
  assert.deepEqual([...new Set(built)].sort(), ['production false no notice', 'production false no notice from production', 'staging true notice']);
});
