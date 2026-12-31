import type { Database } from '../db/pool.ts';
import { parseInput } from '../http/validate.ts';
import { AppError } from '../lib/errors.ts';
import { createAreaBody, createMethodBody, saveRatesBody, saveStatesBody } from '../modules/delivery/delivery.schemas.ts';
import { createDeliveryWriter } from '../modules/delivery/delivery.writer.ts';
import { DEMO_PREFIX } from '../modules/orders/test-orders.ts';

/** Invented. The owner has not decided any area, method, fee or number of days (D5b to D5d). */
const AREAS = [
  { state: 'Lagos', name: `${DEMO_PREFIX}Lagos area` },
  { state: 'FCT - Abuja', name: `${DEMO_PREFIX}Abuja area` },
];
const METHODS = [
  { name: `${DEMO_PREFIX}Standard delivery`, fees: [250_000, 350_000], minDays: 2, maxDays: 5 },
  { name: `${DEMO_PREFIX}Express delivery`, fees: [400_000, 500_000], minDays: 1, maxDays: 2 },
];

/** Through the same code and rules as an administrator's changes. Only for an empty configuration. */
export async function loadDemoDelivery(db: Database): Promise<void> {
  const admin = await db.selectFrom('users').select('id').where('role', '=', 'admin').executeTakeFirst();
  if (!admin) throw new AppError('CONFLICT', 'Create an admin first (npm run admin:create): the delivery history records who made each change.');
  const used = (await db.selectFrom('delivery_areas').select('id').executeTakeFirst()) ?? (await db.selectFrom('delivery_methods').select('id').executeTakeFirst());
  if (used) throw new AppError('CONFLICT', 'Delivery is already configured, so nothing was loaded.');

  const writer = createDeliveryWriter(db);
  const areas = [];
  for (const area of AREAS) {
    areas.push(await writer.createArea(admin.id, parseInput(createAreaBody, { ...area, covers: 'Demonstration only, not a real delivery area', isActive: true })));
  }
  for (const { name, fees, minDays, maxDays } of METHODS) {
    const method = await writer.createMethod(admin.id, parseInput(createMethodBody, { name, description: 'Demonstration fee and delivery time, not a real offer', isActive: true }));
    const rates = areas.map((area, i) => ({ areaId: area.id, methodId: method.id, feeKobo: fees[i], minDays, maxDays, isActive: true, version: null }));
    await writer.saveRates(admin.id, parseInput(saveRatesBody, { rates }));
  }
  // Last, so that customers see nothing until everything is there.
  const states = await db.selectFrom('delivery_states').select(['state', 'version']).where('state', 'in', AREAS.map((a) => a.state)).execute();
  await writer.saveStates(admin.id, parseInput(saveStatesBody, { states: states.map((s) => ({ ...s, isActive: true })) }));
}
