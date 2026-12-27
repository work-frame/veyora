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
