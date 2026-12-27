import { Router } from 'express';
import type { Database } from '../../db/pool.ts';
import { sendOk } from '../../http/responses.ts';
import { parseId, parseInput } from '../../http/validate.ts';
import { AppError } from '../../lib/errors.ts';
import { currentUser } from '../auth/auth.guards.ts';
import type { ImageStorage } from '../media/image-storage.ts';
import {
  adminProductsQuery,
  createCategoryBody,
  createProductBody,
  productsQuery,
  relatedQuery,
  replaceVariantsBody,
  updateCategoryBody,
  updateProductBody,
} from './catalog.schemas.ts';
import { createCategoryService } from './categories.service.ts';
import { createProductReader } from './product-reader.ts';
import { createProductWriter } from './product-writer.ts';

function found<T>(value: T | null): T {
  if (value === null) throw new AppError('NOT_FOUND', 'We could not find that product.');
  return value;
}

export function createCatalogRouter(db: Database, images: ImageStorage): Router {
  const products = createProductReader(db, images);
  const categories = createCategoryService(db);
  const router = Router();

  router.get('/categories', async (_req, res) => sendOk(res, await categories.list('customer')));
  router.get('/products', async (req, res) => sendOk(res, await products.listOnSale(parseInput(productsQuery, req.query))));
  router.get('/products/:slug', async (req, res) => sendOk(res, found(await products.findOnSale(req.params.slug))));
  router.get('/products/:id/related', async (req, res) => {
    const { limit } = parseInput(relatedQuery, req.query);
    sendOk(res, found(await products.listRelated(parseId(req.params.id), limit)));
  });
  return router;
}

/** Mounted inside the admin router, which has already checked the role. */
export function createCatalogAdminRouter(db: Database, images: ImageStorage): Router {
  const products = createProductReader(db, images);
  const writer = createProductWriter(db, images);
  const categories = createCategoryService(db);
  const router = Router();

  router.get('/categories', async (_req, res) => sendOk(res, await categories.list('admin')));
  router.post('/categories', async (req, res) => sendOk(res, await categories.create(parseInput(createCategoryBody, req.body)), 201));
  router.patch('/categories/:id', async (req, res) => {
    sendOk(res, await categories.update(parseId(req.params.id), parseInput(updateCategoryBody, req.body)));
  });
  router.delete('/categories/:id', async (req, res) => {
    await categories.remove(parseId(req.params.id));
    sendOk(res, true);
  });

  router.get('/products', async (req, res) => sendOk(res, await products.listForAdmin(parseInput(adminProductsQuery, req.query))));
  router.get('/products/:id', async (req, res) => sendOk(res, found(await products.findForAdmin(parseId(req.params.id)))));
  router.post('/products', async (req, res) => {
    const id = await writer.create(parseInput(createProductBody, req.body), currentUser(req).id);
    sendOk(res, found(await products.findForAdmin(id)), 201);
  });
  router.patch('/products/:id', async (req, res) => {
    const id = parseId(req.params.id);
    await writer.update(id, parseInput(updateProductBody, req.body));
    sendOk(res, found(await products.findForAdmin(id)));
  });
  router.put('/products/:id/variants', async (req, res) => {
    const id = parseId(req.params.id);
    await writer.replaceVariants(id, parseInput(replaceVariantsBody, req.body), currentUser(req).id);
    sendOk(res, found(await products.findForAdmin(id)));
  });
  router.delete('/products/:id', async (req, res) => {
    sendOk(res, { outcome: await writer.remove(parseId(req.params.id)) });
  });
  return router;
}
