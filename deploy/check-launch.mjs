/**
 * What must be true of the storefront before real customers see it:
 *
 *   node deploy/check-launch.mjs
 *
 * It finds text that was written for the preview. It cannot judge whether contact
 * details, fees or policies are right: see "Before launch" in docs/deployment.md.
 */
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export function findProblems({ contact, announcement, reviewNotice, register }) {
  const problems = [];
  const values = Object.values(contact).filter(Boolean);
  if (!contact.email && !contact.phone) problems.push('js/config.js: enter a real email address or phone number.');
  if (values.some((v) => /example|TBD|000 000|xxx/i.test(v))) problems.push('js/config.js: a contact detail is still a placeholder.');
  if (/preview|prepared for launch|sample/i.test(announcement ?? '')) problems.push('js/config.js: the announcement still says that this is a preview.');
  if (reviewNotice) problems.push('js/config.js: the review notice is still set. It says that orders are fictional.');
  if (/preview storefront|draft terms/i.test(register)) problems.push('register.html: customers accept "draft terms". Publish the terms and privacy policy, and link to them.');
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = new URL('../', import.meta.url);
  const { CONFIG } = await import(new URL('js/config.js', root));
  const problems = findProblems({ contact: CONFIG.contact, announcement: CONFIG.announcement, reviewNotice: CONFIG.reviewNotice, register: await readFile(new URL('register.html', root), 'utf8') });
  for (const problem of problems) console.error(`- ${problem}`);
  console.log(problems.length === 0 ? 'The storefront text is ready for launch.' : `Not ready: ${problems.length} to do.`);
  process.exitCode = problems.length === 0 ? 0 : 1;
}
