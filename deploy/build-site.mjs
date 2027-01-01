/**
 * Copies what visitors may download into site/, for Vercel. The repository also holds the
 * backend and documents, so only what is listed here is published.
 *
 *   SHOP_ENVIRONMENT=staging REVIEW_MODE=true node deploy/build-site.mjs
 *
 * On Vercel it stops when a setting is missing: Vercel would otherwise use the name of
 * the variable in place of its value. Everywhere it stops unless the shop is
 * named and its review settings fit.
 */
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { findProblems } from './check-launch.mjs';

const FOLDERS = ['admin', 'assets', 'css', 'js'];
const NOT_PUBLIC = ['design-system.html'];

export function findSettingProblems({ VERCEL, VEYORA_API_HOST: host, PROXY_SECRET: secret, VEYORA_ALLOW_SEARCH: search }) {
  const problems = [];
  if (VERCEL) {
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host ?? '')) problems.push('VEYORA_API_HOST must be the host name of the API, such as veyora-api.onrender.com, without https://');
    if (!/^[\x21-\x2b\x2d-\x7e]{32,}$/.test(secret ?? '')) problems.push('PROXY_SECRET must be one value of at least 32 characters, the same as on Render');
  }
  if (search && search !== 'true') problems.push('VEYORA_ALLOW_SEARCH must be "true" or not set');
  return problems;
}

/**
 * Which shop is being built, and whether everything fits that. The review notice comes with the code, and branch
 * names and Vercel's own "Production" say nothing about it, so each project must name its shop itself.
 */
export function findShopProblems({ SHOP_ENVIRONMENT: shop, REVIEW_MODE: mode, VERCEL_GIT_COMMIT_REF: branch }, reviewNotice) {
  const problems = [];
  if (!['staging', 'production'].includes(shop)) problems.push('SHOP_ENVIRONMENT must be "staging" or "production"');
  if (!['true', 'false'].includes(mode)) problems.push('REVIEW_MODE must be "true" for staging or "false" for production');
  if (problems.length > 0) return problems;
  if (shop === 'staging') {
    if (mode !== 'true') problems.push('SHOP_ENVIRONMENT is "staging", so REVIEW_MODE must be "true"');
    if (!reviewNotice) problems.push('SHOP_ENVIRONMENT is "staging", but reviewNotice in js/config.js is not set');
    if (branch === 'production') problems.push('SHOP_ENVIRONMENT is "staging", but this is the branch "production"');
  } else {
    if (mode !== 'false') problems.push('SHOP_ENVIRONMENT is "production", so REVIEW_MODE must be "false"');
    if (reviewNotice) problems.push('SHOP_ENVIRONMENT is "production", but the review notice is set. Set reviewNotice to null in js/config.js');
  }
  return problems;
}

export async function buildSite(root, out, { allowSearch = false, environment } = {}) {
  await rm(out, { recursive: true, force: true });
  await mkdir(out);
  const pages = (await readdir(root)).filter((name) => /^[a-z-]+\.html$/.test(name) && !NOT_PUBLIC.includes(name));
  for (const name of pages) await cp(new URL(name, root), new URL(name, out));
  for (const name of FOLDERS) await cp(new URL(`${name}/`, root), new URL(`${name}/`, out), { recursive: true, filter: (path) => !/\/\.[^/]*$|\/design-system\./.test(path) });
  // Until the real shop opens, search engines should not list it.
  await writeFile(new URL('robots.txt', out), allowSearch ? 'User-agent: *\nDisallow: /admin/\n' : 'User-agent: *\nDisallow: /\n');
  // For deploy/check-hosted.mjs, which compares it with the API.
  if (environment) await writeFile(new URL('environment.json', out), `${JSON.stringify({ environment })}\n`);
  return pages.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = new URL('../', import.meta.url);
  const problems = findSettingProblems(process.env);
  const { CONFIG } = await import(new URL('js/config.js', root));
  problems.push(...findShopProblems(process.env, CONFIG.reviewNotice));
  const allowSearch = process.env.VEYORA_ALLOW_SEARCH === 'true';
  if (allowSearch) {
    problems.push(...findProblems({ contact: CONFIG.contact, announcement: CONFIG.announcement, reviewNotice: CONFIG.reviewNotice, register: await readFile(new URL('register.html', root), 'utf8') }));
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`- ${problem}`);
    process.exitCode = 1;
  } else {
    console.log(`site/ is ready: ${await buildSite(root, new URL('site/', root), { allowSearch, environment: process.env.SHOP_ENVIRONMENT })} pages for ${process.env.SHOP_ENVIRONMENT}. Search engines: ${allowSearch ? 'allowed' : 'asked to stay away'}.`);
  }
}
