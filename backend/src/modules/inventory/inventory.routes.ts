import { Router } from 'express';
import type { Database } from '../../db/pool.ts';
import { sendOk } from '../../http/responses.ts';
import { parseId, parseInput } from '../../http/validate.ts';
import { currentUser } from '../auth/auth.guards.ts';
import { adjustStockBody, inventoryQuery, movementsQuery } from './inventory.schemas.ts';
import { adjustStock, listMovements, reportInventory } from './inventory.service.ts';

/** Mounted inside the admin router, which has already checked the role. */
export function createInventoryAdminRouter(db: Database): Router {
  const router = Router();

  router.get('/inventory', async (req, res) => {
    sendOk(res, await reportInventory(db, parseInput(inventoryQuery, req.query)));
  });

  router.get('/inventory/movements', async (req, res) => {
    sendOk(res, await listMovements(db, parseInput(movementsQuery, req.query)));
  });

  router.post('/variants/:id/stock-adjustments', async (req, res) => {
    const input = parseInput(adjustStockBody, req.body);
    sendOk(res, await adjustStock(db, parseId(req.params.id), currentUser(req).id, input), 201);
  });

  return router;
}
