import { Router } from 'express';
import type { Database } from '../../db/pool.ts';
import { sendOk } from '../../http/responses.ts';
import { AppError } from '../../lib/errors.ts';
import { parseId, parseInput } from '../../http/validate.ts';
import { currentUser } from '../auth/auth.guards.ts';
import { DEMO_PREFIX } from '../orders/test-orders.ts';
import { createDeliveryReader } from './delivery.reader.ts';
import {
  changesQuery, createAreaBody, createMethodBody, optionsQuery, saveRatesBody, saveStatesBody, updateAreaBody, updateMethodBody,
} from './delivery.schemas.ts';
import { createDeliveryWriter } from './delivery.writer.ts';

/** Shows only what can be ordered now. */
export function createDeliveryRouter(db: Database): Router {
  const delivery = createDeliveryReader(db);
  const router = Router();

  router.get('/delivery-areas', async (_req, res) => sendOk(res, await delivery.listAreas()));
  router.get('/delivery-options', async (req, res) => sendOk(res, await delivery.listOptions(parseInput(optionsQuery, req.query).areaId)));
  return router;
}

/**
 * The history keeps every name for ever, and the real shop refuses to start on one that begins like this. Here and not
 * in the schemas, because the demonstration data of src/dev uses those.
 */
function refuseDemoName<T extends { name?: string | undefined }>(input: T): T {
  if (!input.name?.startsWith(DEMO_PREFIX)) return input;
  const message = `A name cannot start with "${DEMO_PREFIX.trim()}": the real shop could never use this database. Start with "Sample" instead.`;
  throw new AppError('VALIDATION_ERROR', message, { name: message });
}

/** Mounted inside the admin router, which has already checked the role. */
export function createDeliveryAdminRouter(db: Database, maxFeeKobo?: number): Router {
  const delivery = createDeliveryReader(db);
  const writer = createDeliveryWriter(db, maxFeeKobo);
  const router = Router();

  router.get('/delivery', async (_req, res) => sendOk(res, await delivery.configuration()));
  router.get('/delivery/changes', async (req, res) => sendOk(res, await delivery.listChanges(parseInput(changesQuery, req.query))));

  router.put('/delivery/states', async (req, res) => {
    sendOk(res, await writer.saveStates(currentUser(req).id, parseInput(saveStatesBody, req.body)));
  });
  router.post('/delivery/areas', async (req, res) => {
    sendOk(res, await writer.createArea(currentUser(req).id, refuseDemoName(parseInput(createAreaBody, req.body))), 201);
  });
  router.patch('/delivery/areas/:id', async (req, res) => {
    sendOk(res, await writer.updateArea(currentUser(req).id, parseId(req.params.id), refuseDemoName(parseInput(updateAreaBody, req.body))));
  });
  router.post('/delivery/methods', async (req, res) => {
    sendOk(res, await writer.createMethod(currentUser(req).id, refuseDemoName(parseInput(createMethodBody, req.body))), 201);
  });
  router.patch('/delivery/methods/:id', async (req, res) => {
    sendOk(res, await writer.updateMethod(currentUser(req).id, parseId(req.params.id), refuseDemoName(parseInput(updateMethodBody, req.body))));
  });
  router.put('/delivery/rates', async (req, res) => {
    sendOk(res, await writer.saveRates(currentUser(req).id, parseInput(saveRatesBody, req.body)));
  });
  return router;
}
