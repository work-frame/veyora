import assert from 'node:assert/strict';
import { sql } from 'kysely';
import type { Database } from '../../src/db/pool.ts';
import type { z } from 'zod';
import type { areaResponse, configurationResponse, methodResponse, rateResponse } from '../../src/modules/delivery/delivery.schemas.ts';
import type { Client } from './harness.ts';

/** Every amount, area and number of days in the tests is invented. */
export type Area = z.infer<typeof areaResponse>;
export type Method = z.infer<typeof methodResponse>;
export type Rate = z.infer<typeof rateResponse>;

export async function ok<T>(request: Promise<{ status: number; body: any }>, status = 200): Promise<T> {
  const res = await request;
  assert.equal(res.status, status, JSON.stringify(res.body));
  return res.body.data;
}

export const deliveryFixtures = (admin: Client) => {
  let n = 0;
  const config = () => ok<z.infer<typeof configurationResponse>>(admin.get('/admin/delivery'));
  const addArea = (state: string, extra: object = {}) =>
    ok<Area>(admin.post('/admin/delivery/areas', { state, name: `Area ${(n += 1)}`, covers: 'Allen, Opebi', isActive: true, ...extra }), 201);
  const addStatewide = (state: string, extra: object = {}) =>
    ok<Area>(admin.post('/admin/delivery/areas', { state, isStatewide: true, isActive: true, ...extra }), 201);
  const addMethod = (extra: object = {}) =>
    ok<Method>(admin.post('/admin/delivery/methods', { name: `Method ${(n += 1)}`, isActive: true, ...extra }), 201);
  const rate = (area: Area, method: Method, extra: object = {}) => ({
    areaId: area.id, methodId: method.id, feeKobo: 123_400, minDays: 2, maxDays: 5, isActive: true, version: null, ...extra,
    ...(area.isStatewide && !('isActive' in extra) && !('version' in extra) ? { courierCoversWholeState: true, coverageNote: 'Confirmed by a test' } : {}),
  });
  const saveRates = async (...rates: object[]) => (await ok<{ rates: Rate[] }>(admin.put('/admin/delivery/rates', { rates }))).rates;
  const switchState = async (state: string, isActive = true) => {
    const version = (await config()).states.find((s) => s.state === state)?.version;
    return ok(admin.put('/admin/delivery/states', { states: [{ state, isActive, version }] }));
  };
  return { config, addArea, addStatewide, addMethod, rate, saveRates, switchState };
};

/** Every row equals its newest history entry, and no version is missing. */
export async function assertHistoryComplete(db: Database): Promise<void> {
  const { rows } = await sql`
    WITH rows AS (
      SELECT 'state ' || state AS key, version, to_jsonb(t) AS value, 2 AS first FROM delivery_states t WHERE version > 1
      UNION ALL SELECT 'area ' || id, version, to_jsonb(t), 1 FROM delivery_areas t
      UNION ALL SELECT 'method ' || id, version, to_jsonb(t), 1 FROM delivery_methods t
      UNION ALL SELECT 'rate ' || area_id || ' ' || method_id, version, to_jsonb(t), 1 FROM delivery_rates t
    ), history AS (
      SELECT concat_ws(' ', entity, state, area_id, method_id) AS key, version, old_value, new_value,
        lag(new_value) OVER (PARTITION BY entity, state, area_id, method_id ORDER BY version) AS previous
      FROM delivery_changes
    )
    SELECT 'wrong row' AS problem, r.key FROM rows r
      WHERE r.value IS DISTINCT FROM (SELECT new_value FROM history h WHERE h.key = r.key ORDER BY version DESC LIMIT 1)
        OR (SELECT array_agg(version ORDER BY version) FROM history h WHERE h.key = r.key) <> ARRAY(SELECT generate_series(r.first, r.version))
    UNION ALL SELECT 'gap', key FROM history WHERE previous IS NOT NULL AND previous <> old_value`.execute(db);
  assert.deepEqual(rows, []);
}
