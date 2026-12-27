import { Router } from 'express';
import type { Database } from '../../db/pool.ts';
import { sendOk } from '../../http/responses.ts';
import { parseId, parseInput } from '../../http/validate.ts';
import { currentUser } from '../auth/auth.guards.ts';
import { createAddressBody, updateAddressBody } from './addresses.schemas.ts';
import { createAddressService } from './addresses.service.ts';

export function createAddressRouter(db: Database): Router {
  const addresses = createAddressService(db);
  const router = Router();

  router.get('/addresses', async (req, res) => sendOk(res, await addresses.list(currentUser(req).id)));

  router.post('/addresses', async (req, res) => {
    const user = currentUser(req);
    sendOk(res, await addresses.create(user.id, parseInput(createAddressBody, req.body)), 201);
  });

  router.patch('/addresses/:id', async (req, res) => {
    const user = currentUser(req);
    sendOk(res, await addresses.update(user.id, parseId(req.params.id), parseInput(updateAddressBody, req.body)));
  });

  router.delete('/addresses/:id', async (req, res) => {
    await addresses.remove(currentUser(req).id, parseId(req.params.id));
    sendOk(res, true);
  });

  return router;
}
