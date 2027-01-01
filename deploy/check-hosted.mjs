/**
 * Checks the hosted shop from outside, after each release. It changes nothing: it only
 * reads, and sends requests that must be refused.
 *
 *   node deploy/check-hosted.mjs https://<name>.vercel.app https://<name>.onrender.com <staging|production>
 *
 * The last word is the shop you mean to check, so that it is noticed if both sides are the wrong one.
 *
 * It cannot see how limits count visitors, receive emails or judge the pages: see
 * "After a release" in docs/deployment.md.
 */
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const TIMEOUT_MS = 90_000; // A free instance on Render needs about a minute to wake up.

/** What js/config.js says, read as text: nothing that was downloaded is run. null if it cannot be found. */
export function hasReviewNotice(config) {
  const value = /^\s*reviewNotice:\s*(null|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")\s*,/m.exec(config)?.[1];
  return value === undefined ? null : value !== 'null' && value.length > 2;
}

export async function checkHosted(site, api, { expected, get = fetch } = {}) {
  const results = [];
  const check = async (what, run) => {
    try {
      const problem = await run();
      results.push({ what, problem: problem || null });
    } catch (err) {
      results.push({ what, problem: err.name === 'TimeoutError' ? 'no answer' : `no answer (${err.cause?.code ?? err.message})` });
    }
  };
  const ask = (url, options = {}) => get(url, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), ...options });
  const status = (expected) => async (url, options) => {
    const res = await ask(url, options);
    return res.status === expected ? '' : `answered ${res.status} instead of ${expected}`;
  };
  const post = (origin) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) }, body: '{}' });

  await check('the API is running', () => status(200)(`${api}/health/live`));
  await check('the API reaches the database', () => status(200)(`${api}/health/ready`));
  await check('the API refuses callers that do not come through Vercel', () => status(403)(`${api}/api/v1/categories`));

  const { headers: [{ headers }] } = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  await check('the home page has its security headers', async () => {
    const res = await ask(`${site}/`);
    if (res.status !== 200) return `answered ${res.status}`;
    const wrong = headers.filter(({ key, value }) => key !== 'Cache-Control' && res.headers.get(key) !== value && !(key === 'Strict-Transport-Security' && res.headers.get(key)));
    return wrong.length ? `missing or different: ${wrong.map((h) => h.key).join(', ')}` : '';
  });
  // Only these known words are ever repeated, never what was received.
  const known = (value) => (['staging', 'production'].includes(value) ? value : null);
  const json = async (url) => { const res = await ask(url); return res.status === 200 ? res.json().catch(() => null) : null; };
  let website = null;
  let backend = null;
  let emails;
  await check(`the website is ${expected}`, async () => {
    website = known((await json(`${site}/environment.json`))?.environment);
    if (!website) return 'it does not say which shop it is. Was it built before this was added?';
    return website === expected ? '' : `it says ${website}`;
  });
  await check(`the API is ${expected}`, async () => {
    const data = (await json(`${api}/health/live`))?.data;
    backend = known(data?.environment);
    emails = data?.reviewMode;
    if (!backend) return 'it does not say which shop it is. Is an older version running, or SHOP_ENVIRONMENT not set on Render?';
    return backend === expected ? '' : `it says ${backend}`;
  });
  await check('the website and the API belong to the same shop', () => {
    if (!website || !backend) return 'cannot be compared: one of them does not say';
    return website === backend ? '' : `MISMATCH: the website is ${website}, but the API is ${backend}. Correct SHOP_ENVIRONMENT, and VEYORA_API_HOST on Vercel`;
  });
  await check('the website and the order emails agree whether orders are fictional', async () => {
    const page = await ask(`${site}/js/config.js`);
    const notice = page.status === 200 ? hasReviewNotice(await page.text()) : null;
    if (notice === null) return 'the website does not say: reviewNotice was not found in js/config.js';
    if (typeof emails !== 'boolean') return 'the API does not say. Is an older version running on Render?';
    if (notice !== emails) {
      return notice
        ? 'MISMATCH: the website says that orders are fictional, but order emails ask for payment'
        : 'MISMATCH: order emails say that orders are fictional, but the website has no review notice';
    }
    return notice === (expected === 'staging') ? '' : `both say that orders are ${notice ? 'fictional' : 'real'}, which is wrong for ${expected}`;
  });
  for (const path of ['backend/package.json', 'docs/deployment.md', 'project.md', 'vercel.json', '.git/config', 'deploy/build-site.mjs', 'design-system.html']) {
    await check(`${path} is not public`, () => status(404)(`${site}/${path}`));
  }
  await check('products are read through Vercel, and not kept by it', async () => {
    const res = await ask(`${site}/api/v1/categories`);
    const body = await res.json().catch(() => null);
    if (res.status !== 200 || body?.ok !== true) return `answered ${res.status}. 403: PROXY_SECRET differs between Vercel and Render`;
    if (res.headers.get('cache-control') !== 'no-store') return `Cache-Control is ${res.headers.get('cache-control')}`;
    return /HIT|STALE/.test(res.headers.get('x-vercel-cache') ?? '') ? 'Vercel answered from its cache' : '';
  });
  await check('a visitor who is not signed in has no session', async () => {
    const res = await ask(`${site}/api/v1/auth/session`);
    return (await res.json()).data?.user === null ? '' : 'unexpected answer';
  });
  await check('the administration needs an administrator', () => status(401)(`${site}/api/v1/admin/session`));
  await check('our own pages may send forms', async () => {
    const res = await ask(`${site}/api/v1/auth/login`, post(site)); // Empty, so it is refused only as incomplete.
    return res.status === 400 ? '' : `answered ${res.status} instead of 400. 403: PUBLIC_ORIGIN on Render is not ${site}, or Vercel drops Origin`;
  });
  for (const origin of ['https://another-site.example', undefined]) {
    await check(origin ? 'another website may not' : 'nor a request without an origin', () => status(403)(`${site}/api/v1/auth/login`, post(origin)));
  }
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [site, api, expected] = process.argv.slice(2);
  const isOrigin = (v) => v && URL.canParse(v) && new URL(v).origin === v;
  if (!isOrigin(site) || !isOrigin(api) || !['staging', 'production'].includes(expected)) {
    console.error('Name both addresses, without a slash at the end, and the shop: node deploy/check-hosted.mjs https://<name>.vercel.app https://<name>.onrender.com staging');
    process.exitCode = 1;
  } else {
    const results = await checkHosted(site, api, { expected });
    for (const { what, problem } of results) console.log(`${problem ? 'WRONG' : 'ok   '} ${what}${problem ? `: ${problem}` : ''}`);
    const wrong = results.filter((r) => r.problem).length;
    console.log(wrong ? `${wrong} of ${results.length} checks failed.` : `All ${results.length} checks passed.`);
    process.exitCode = wrong ? 1 : 0;
  }
}
