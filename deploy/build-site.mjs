/**
 * Copies what visitors may download into site/, for Vercel. The repository also holds the
 * backend and documents, so only what is listed here is published.
 *
 *   node deploy/build-site.mjs
 *
 * On Vercel it stops when a setting is missing: Vercel would otherwise use the name of
 * the variable in place of its value.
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

export async function buildSite(root, out, { allowSearch = false } = {}) {
  await rm(out, { recursive: true, force: true });
  await mkdir(out);
  const pages = (await readdir(root)).filter((name) => /^[a-z-]+\.html$/.test(name) && !NOT_PUBLIC.includes(name));
  for (const name of pages) await cp(new URL(name, root), new URL(name, out));
  for (const name of FOLDERS) await cp(new URL(`${name}/`, root), new URL(`${name}/`, out), { recursive: true, filter: (path) => !/\/\.[^/]*$|\/design-system\./.test(path) });
  // Until the real shop opens, search engines should not list it.
  await writeFile(new URL('robots.txt', out), allowSearch ? 'User-agent: *\nDisallow: /admin/\n' : 'User-agent: *\nDisallow: /\n');
  return pages.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = new URL('../', import.meta.url);
  const problems = findSettingProblems(process.env);
  const allowSearch = process.env.VEYORA_ALLOW_SEARCH === 'true';
  if (allowSearch) {
    const { CONFIG } = await import(new URL('js/config.js', root));
    problems.push(...findProblems({ contact: CONFIG.contact, announcement: CONFIG.announcement, register: await readFile(new URL('register.html', root), 'utf8') }));
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`- ${problem}`);
    process.exitCode = 1;
  } else {
    console.log(`site/ is ready: ${await buildSite(root, new URL('site/', root), { allowSearch })} pages. Search engines: ${allowSearch ? 'allowed' : 'asked to stay away'}.`);
  }
}
