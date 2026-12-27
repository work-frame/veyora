import { Router } from 'express';
import type { Database } from '../db/pool.ts';
import { sendOk } from '../http/responses.ts';
import { currentUser, requireAdmin } from './auth/auth.guards.ts';
import { toUserResponse } from './auth/auth.routes.ts';
import { createCatalogAdminRouter } from './catalog/catalog.routes.ts';
import { createInventoryAdminRouter } from './inventory/inventory.routes.ts';
import type { ImageStorage } from './media/image-storage.ts';
import { createImageUploadRouter } from './media/media.routes.ts';

/** Every admin endpoint is mounted here, behind one guard. */
export function createAdminRouter(db: Database, images: ImageStorage): Router {
  const router = Router();
  router.use(requireAdmin);

  /** Used by the admin shell to decide whether to show the page. */
  router.get('/session', (req, res) => sendOk(res, { user: toUserResponse(currentUser(req)) }));
  router.use(createCatalogAdminRouter(db, images));
  router.use(createInventoryAdminRouter(db));
  router.use(createImageUploadRouter(images));

  return router;
}
