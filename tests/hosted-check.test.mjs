import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { checkHosted, hasReviewNotice } from '../deploy/check-hosted.mjs';

const NAMES = { website: /^the website is /, api: /^the API is (staging|production)$/, same: /^the website and the API belong/, notice: /^the website and the order emails agree/ };
const config = (value) => `export const CONFIG = Object.freeze({\n  // reviewNotice: 'in a comment',\n  reviewNotice: ${value},\n});`;
const NOTICE = "'Review version. It\\'s fictional.'";
const json = (body, status = 200) => () => Response.json(body, { status });
const site = (environment, notice) => ({ 'https://site.example/environment.json': json({ environment }), 'https://site.example/js/config.js': () => new Response(config(notice)) });
const api = (environment, reviewMode) => ({ 'https://api.example/health/live': json({ ok: true, data: { status: 'ok', environment, reviewMode }, error: null }) });

/** Stand-ins for both addresses. Nothing leaves this computer. */
async function check(expected, answers) {
  const get = async (url) => {
    assert.match(url, /^https:\/\/(site|api)\.example\//);
    return answers[url]?.() ?? new Response('{}', { status: 404 });
  };
  const results = await checkHosted('https://site.example', 'https://api.example', { expected, get });
  return Object.fromEntries(Object.entries(NAMES).map(([key, name]) => [key, results.find(({ what }) => name.test(what)).problem]));
}
const PASSED = { website: null, api: null, same: null, notice: null };

test('two sides of the same, intended shop pass', async () => {
  assert.deepEqual(await check('staging', { ...site('staging', NOTICE), ...api('staging', true) }), PASSED);
  assert.deepEqual(await check('production', { ...site('production', 'null'), ...api('production', false) }), PASSED);
});

test('a website and an API of different shops fail, whichever was meant', async () => {
  for (const expected of ['staging', 'production']) {
    const a = await check(expected, { ...site('staging', NOTICE), ...api('production', false) });
    assert.match(a.same, /^MISMATCH: the website is staging, but the API is production/);
    assert.match(a.notice, /^MISMATCH: .*emails ask for payment/);
    const b = await check(expected, { ...site('production', 'null'), ...api('staging', true) });
    assert.match(b.same, /^MISMATCH: the website is production, but the API is staging/);
    assert.match(b.notice, /^MISMATCH: .*no review notice/);
  }
});

test('two sides that agree fail when they are not the shop that was meant', async () => {
  const wrong = await check('production', { ...site('staging', NOTICE), ...api('staging', true) });
  assert.deepEqual([wrong.website, wrong.api, wrong.same], ['it says staging', 'it says staging', null]);
  assert.match(wrong.notice, /fictional, which is wrong for production/);
  const other = await check('staging', { ...site('production', 'null'), ...api('production', false) });
  assert.deepEqual([other.website, other.api], ['it says production', 'it says production']);
  assert.match(other.notice, /real, which is wrong for staging/);
});

test('a side that does not say fails, and nothing received is repeated', async () => {
  const secret = 'sb_secret_should_never_be_shown';
  for (const answers of [
    {}, site('staging', NOTICE), api('staging', true),
    { ...site(secret, `"${secret}"`), ...api(secret, secret) },
    { ...site('staging', secret), ...api('staging', true), 'https://site.example/environment.json': () => new Response(secret) },
    { ...site('staging', NOTICE), 'https://api.example/health/live': () => new Response(secret, { status: 500 }) },
  ]) {
    const problems = Object.values(await check('staging', answers));
    assert.ok(problems.some(Boolean));
    assert.doesNotMatch(problems.join('\n'), /sb_secret/);
  }
});

test('it reads the real js/config.js', async () => {
  const { CONFIG } = await import('../js/config.js');
  assert.equal(hasReviewNotice(await readFile(new URL('../js/config.js', import.meta.url), 'utf8')), Boolean(CONFIG.reviewNotice));
});
