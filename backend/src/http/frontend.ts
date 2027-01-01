import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express, { Router } from 'express';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/**
 * Development only: serves the storefront from the API's origin, standing in
 * for the production reverse proxy. Lists what is public, because the
 * repository root also contains .git, backend/.env and docs.
 */
export function createFrontendRouter(): Router {
  const router = Router();
  // The same policy as in production, so that whatever it blocks is noticed here first.
  const { headers } = JSON.parse(readFileSync(`${ROOT}vercel.json`, 'utf8')) as { headers: { headers: { key: string; value: string }[] }[] };
  const policy = headers.flatMap((rule) => rule.headers).find((header) => header.key === 'Content-Security-Policy')?.value;
  if (!policy) throw new Error('vercel.json has no Content-Security-Policy.');
  router.use((_req, res, next) => {
    res.setHeader('Content-Security-Policy', policy);
    next();
  });
  for (const dir of ['admin', 'assets', 'css', 'js']) {
    router.use(`/${dir}`, express.static(`${ROOT}${dir}`, { cacheControl: false }));
  }
  router.get('/', (_req, res) => res.sendFile('index.html', { root: ROOT, cacheControl: false }));
  router.get(/^\/([a-z-]+\.html)$/, (req, res, next) => {
    res.sendFile(String(req.params[0]), { root: ROOT, cacheControl: false }, (err) => {
      if (err && !res.headersSent) next();
    });
  });
  return router;
}
