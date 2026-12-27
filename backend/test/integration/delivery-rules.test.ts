import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { sql } from 'kysely';
import type { Database } from '../../src/db/pool.ts';
import { assertHistoryComplete } from './delivery-fixtures.ts';
import { createHarness } from './harness.ts';

/** What the database itself refuses, whatever the code does. */
const h = await createHarness('delivery_rules');
after(() => h.close());
const actor = await h.createUser('rules@example.test', 'admin');

const area = async (state: string, name: string | null, active = true) =>
  (await h.db.insertInto('delivery_areas').values({ state, name, covers: name ? 'Some places' : '', is_statewide: name === null, is_active: active, updated_by: actor }).returningAll().executeTakeFirstOrThrow());
const method = (name: string) => h.db.insertInto('delivery_methods').values({ name, updated_by: actor, is_active: true }).returningAll().executeTakeFirstOrThrow();
const refused = (query: ReturnType<typeof sql>, reason: RegExp, db: Database = h.db) => assert.rejects(query.execute(db), reason);

test('fees and days have limits, also at the edges', async () => {
  const [a, m] = [await area('Lagos', 'Limits'), await method('Limits')];
  const rate = (fee: string, min: number, max: number) =>
    sql`INSERT INTO delivery_rates (area_id, method_id, fee_kobo, min_days, max_days, updated_by) VALUES (${a.id}, ${m.id}, ${fee}::bigint, ${min}, ${max}, ${actor})`;
  await refused(rate('-1', 1, 2), /fee_kobo_check/);
  await refused(rate('100000000001', 1, 2), /fee_kobo_check/);
  for (const [min, max] of [[0, 2], [3, 2], [1, 366], [-1, 5]] as const) await refused(rate('100', min, max), /delivery_rates_days_valid/);
  await rate('100000000000', 1, 365).execute(h.db);
  const saved = await h.db.selectFrom('delivery_rates').select('fee_kobo').where('area_id', '=', a.id).executeTakeFirstOrThrow();
  assert.equal(saved.fee_kobo, 100_000_000_000);
  // The largest possible order stays exact: 50 lines of 999 at the highest price, plus this fee.
  assert.ok(Number.isSafeInteger(50 * 999 * 100_000_000_000 + saved.fee_kobo));
});

test('areas are named or statewide, once each per state', async () => {
  await area('Oyo', 'Ibadan');
  await assert.rejects(area('Oyo', 'IBADAN'), /delivery_areas_state_name_key/);
  await area('Ogun', 'Ibadan');
  const fallback = await area('Oyo', null);
  await assert.rejects(area('Oyo', null, false), /delivery_areas_one_statewide_idx/);
  await assert.rejects(area('Atlantis', 'Nowhere'), /delivery_areas_state_fkey/);
  const add = (name: string | null, covers: string, statewide: boolean) =>
    sql`INSERT INTO delivery_areas (state, name, covers, is_statewide, updated_by) VALUES ('Kano', ${name}, ${covers}, ${statewide}, ${actor})`;
  await refused(add(null, 'Places', false), /named_or_statewide/);
  await refused(add('Named', '', false), /named_or_statewide/);
  await refused(add('Named', '', true), /named_or_statewide/);
  await refused(sql`UPDATE delivery_areas SET state = 'Kano' WHERE id = ${fallback.id}`, /cannot move/);
  await refused(sql`UPDATE delivery_areas SET is_statewide = false, name = 'Rest', covers = 'Rest' WHERE id = ${fallback.id}`, /cannot move/);
  await refused(sql`UPDATE delivery_states SET state = 'Kanoo', updated_by = ${actor} WHERE state = 'Kano'`, /cannot be renamed/);
});

test('versions are kept by the database, whatever a statement says', async () => {
  const [a, m] = [await area('Edo', 'Versions'), await method('Versions')];
  await sql`UPDATE delivery_areas SET version = 99, is_active = false WHERE id = ${a.id}`.execute(h.db);
  const read = () => h.db.selectFrom('delivery_areas').select(['version', 'terms_version']).where('id', '=', a.id).executeTakeFirstOrThrow();
  assert.deepEqual(await read(), { version: 2, terms_version: 1 });
  for (const change of [2, -1]) await refused(sql`UPDATE delivery_areas SET terms_version = terms_version + ${change}::int, change_note = 'Try' WHERE id = ${a.id}`, /only rise by one/);
  await refused(sql`UPDATE delivery_areas SET covers = 'Elsewhere' WHERE id = ${a.id}`, /needs a note/);
  await refused(sql`UPDATE delivery_areas SET name = 'VERSIONS' WHERE id = ${a.id}`, /needs a note/);
  await refused(sql`UPDATE delivery_areas SET terms_version = terms_version + 1 WHERE id = ${a.id}`, /needs a note/);
  await refused(sql`UPDATE delivery_methods SET description = 'New' WHERE id = ${m.id}`, /needs a note/);
  await sql`UPDATE delivery_areas SET covers = 'Elsewhere', terms_version = terms_version + 1 WHERE id = ${a.id}`.execute(h.db);
  assert.deepEqual(await read(), { version: 3, terms_version: 2 });

  // A fee's terms rise by themselves, and only for the fee and the days.
  await sql`INSERT INTO delivery_rates (area_id, method_id, fee_kobo, min_days, max_days, updated_by) VALUES (${a.id}, ${m.id}, 100, 1, 2, ${actor})`.execute(h.db);
  const terms: number[] = [];
  for (const set of ['fee_kobo = 200', 'fee_kobo = 200', 'min_days = 2', 'max_days = 3', 'is_active = true', 'is_active = false, terms_version = 50', 'fee_kobo = 100']) {
    await sql`UPDATE delivery_rates SET ${sql.raw(set)} WHERE area_id = ${a.id}`.execute(h.db);
    terms.push((await h.db.selectFrom('delivery_rates').select('terms_version').where('area_id', '=', a.id).executeTakeFirstOrThrow()).terms_version);
  }
  assert.deepEqual(terms, [2, 2, 3, 4, 4, 4, 5], 'changing a fee back is another change');
  await refused(sql`UPDATE delivery_rates SET area_id = (SELECT id FROM delivery_areas WHERE name = 'Ibadan' LIMIT 1) WHERE area_id = ${a.id}`, /cannot move/);
});

test('a statewide fee needs the courier\'s confirmation each time it is switched on', async () => {
  const [a, m] = [await area('Delta', null), await method('Coverage')];
  const add = (active: boolean, note: string | null) =>
    sql`INSERT INTO delivery_rates (area_id, method_id, fee_kobo, min_days, max_days, is_active, coverage_note, updated_by) VALUES (${a.id}, ${m.id}, 100, 1, 2, ${active}, ${note}, ${actor})`;
  await refused(add(true, null), /courier's confirmation/);
  await add(false, null).execute(h.db);
  await refused(sql`UPDATE delivery_rates SET is_active = true WHERE area_id = ${a.id}`, /courier's confirmation/);
  await sql`UPDATE delivery_rates SET is_active = true, coverage_note = 'Confirmed' WHERE area_id = ${a.id}`.execute(h.db);
  await sql`UPDATE delivery_rates SET is_active = false WHERE area_id = ${a.id}`.execute(h.db);
  await refused(sql`UPDATE delivery_rates SET is_active = true WHERE area_id = ${a.id}`, /courier's confirmation/);
});

test('nothing can be deleted, and no change can escape or alter the history', async () => {
  for (const table of ['delivery_states', 'delivery_areas', 'delivery_methods', 'delivery_rates', 'delivery_changes']) {
    await refused(sql`DELETE FROM ${sql.table(table)}`, /append-only/);
    await refused(sql`TRUNCATE ${sql.table(table)} CASCADE`, /append-only/);
  }
  await refused(sql`UPDATE delivery_changes SET change_note = 'Rewritten'`, /append-only/);
  await refused(sql`UPDATE delivery_states SET is_active = true WHERE state = 'Kano'`, /changed_by_someone|actor_user_id/);
  await refused(sql`INSERT INTO delivery_states (state) VALUES ('Atlantis')`, /actor_user_id/);
  await refused(sql`DELETE FROM users WHERE id = ${actor}`, /foreign key/);

  const entry = (entity: string, columns: string, values: string, type = 'settings') => sql.raw(`INSERT INTO delivery_changes (entity, ${columns}, version, change_type, old_value, new_value, actor_user_id)
    VALUES ('${entity}', ${values}, 900, '${type}', '{}', '{}', '${actor}')`);
  const someArea = `(SELECT id FROM delivery_areas LIMIT 1)`;
  await assert.rejects(entry('area', 'state, area_id', `'Kano', ${someArea}`).execute(h.db), /names_its_entity/);
  await assert.rejects(entry('rate', 'area_id', someArea).execute(h.db), /names_its_entity/);
  await assert.rejects(entry('zone', 'state', `'Kano'`).execute(h.db), /names_its_entity/);
  await assert.rejects(entry('area', 'area_id', someArea, 'wording').execute(h.db), /wording_has_note/);
  await assert.rejects(entry('state', 'state', `'Kano'`, 'created').execute(h.db), /old_unless_created/);
  await entry('state', 'state', `'Kano'`).execute(h.db);
  await assert.rejects(entry('state', 'state', `'Kano'`).execute(h.db), /delivery_changes_version_key/);
});

test('every row matches its history', async () => {
  await assertHistoryComplete(h.db);
});
