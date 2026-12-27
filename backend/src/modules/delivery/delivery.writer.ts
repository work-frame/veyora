import { sql } from 'kysely';
import type { z } from 'zod';
import { translateViolations } from '../../db/constraints.ts';
import { lockDeliveryAreas, lockDeliveryMethods, lockDeliveryStates } from '../../db/locks.ts';
import type { Database } from '../../db/pool.ts';
import { runTransaction } from '../../db/transaction.ts';
import { AppError, type FieldErrors } from '../../lib/errors.ts';
import { toArea, toMethod, toRate, toState } from './delivery.reader.ts';
import type {
  areaResponse, createAreaBody, createMethodBody, methodResponse, savedRatesResponse, savedStatesResponse, saveRatesBody, saveStatesBody, updateAreaBody,
  updateMethodBody,
} from './delivery.schemas.ts';

const VIOLATIONS = {
  delivery_areas_state_name_key: { field: 'name', message: 'This state already has an area with this name.' },
  delivery_areas_one_statewide_idx: { field: 'isStatewide', message: 'This state already has a statewide area.' },
  delivery_methods_name_key: { field: 'name', message: 'Another method already has this name.' },
  delivery_rates_pkey: { message: 'Someone else has just added one of these fees. Reload the page and try again.' },
};

const invalid = (field: string, message: string) => new AppError('VALIDATION_ERROR', message, { [field]: message });
const refuse = (code: 'VALIDATION_ERROR' | 'CONFLICT' | 'NOT_FOUND', errors: FieldErrors) => {
  const [first] = Object.values(errors);
  if (first !== undefined) throw new AppError(code, first, errors);
};
const changedMeanwhile = 'This was changed while you were editing. Reload it and try again.';

interface TextAnswer {
  changesTerms?: boolean | undefined;
  changeNote?: string | undefined;
}

/**
 * Applies the rules in docs/delivery-design.md, section 11. Software cannot tell
 * a spelling correction from a change of terms, so the administrator must say.
 */
async function judgeTextEdit(
  { changesTerms, changeNote }: TextAnswer,
  textChanged: boolean,
  lastAnswerWasWording: () => Promise<boolean>,
): Promise<{ raisesTerms: boolean; note: string | null }> {
  if (textChanged) {
    if (changesTerms === undefined) throw invalid('changesTerms', 'Say whether this changes what customers agree to.');
    if (!changesTerms && changeNote === undefined) throw invalid('changeNote', 'Say why this is only a change of wording.');
    return { raisesTerms: changesTerms, note: changeNote ?? null };
  }
  if (changesTerms === undefined) {
    if (changeNote !== undefined) throw invalid('changeNote', 'A note belongs to a change of text.');
    return { raisesTerms: false, note: null };
  }
  // No new text: only a correction of "it was just wording".
  if (!changesTerms || !(await lastAnswerWasWording())) throw invalid('changesTerms', 'The text has not changed.');
  if (changeNote === undefined) throw invalid('changeNote', 'Say why the earlier answer was wrong.');
  return { raisesTerms: true, note: changeNote };
}

/** Whether the newest text edit was called wording. If the terms have risen since, there is nothing left to correct. */
async function lastWasWording(tx: Database, column: 'area_id' | 'method_id', id: string): Promise<boolean> {
  const last = await tx
    .selectFrom('delivery_changes')
    .select('change_type')
    .where('entity', '=', column === 'area_id' ? 'area' : 'method')
    .where(column, '=', id)
    .where('change_type', '<>', 'settings')
    .orderBy('version', 'desc')
    .limit(1)
    .executeTakeFirst();
  return last?.change_type === 'wording';
}

/**
 * The only code that changes delivery configuration. The database sets versions
 * and writes the history. Locks are taken in the order given in locks.ts.
 */
export function createDeliveryWriter(db: Database, maxFeeKobo?: number) {
  const change = <T>(run: (tx: Database) => Promise<T>): Promise<T> => translateViolations(VIOLATIONS, () => runTransaction(db, run));

  return {
    /** All or none. */
    saveStates(actorId: string, input: z.output<typeof saveStatesBody>): Promise<z.infer<typeof savedStatesResponse>> {
      return change(async (tx) => {
        const current = new Map((await lockDeliveryStates(tx, input.states.map((s) => s.state), 'change')).map((row) => [row.state, row]));
        const unknown: FieldErrors = {};
        const outdated: FieldErrors = {};
        for (const [i, { state, version }] of input.states.entries()) {
          const row = current.get(state);
          if (!row) unknown[`states.${i}.state`] = 'State not found.';
          else if (row.version !== version) outdated[`states.${i}.version`] = changedMeanwhile;
        }
        refuse('NOT_FOUND', unknown);
        refuse('CONFLICT', outdated);

        for (const { state, isActive } of input.states) {
          if (current.get(state)?.is_active === isActive) continue;
          const row = await tx
            .updateTable('delivery_states')
            .set({ is_active: isActive, updated_by: actorId })
            .where('state', '=', state)
            .returningAll()
            .executeTakeFirstOrThrow();
          current.set(state, row);
        }
        return { states: [...current.values()].map(toState) };
      });
    },

    createArea(actorId: string, input: z.output<typeof createAreaBody>): Promise<z.infer<typeof areaResponse>> {
      return change(async (tx) => {
        const [state] = await lockDeliveryStates(tx, [input.state], 'change');
        if (!state) throw new AppError('NOT_FOUND', 'State not found.');
        await lockDeliveryAreas(tx, { state: input.state }, 'change'); // The statewide area may change too.
        const row = await tx
          .insertInto('delivery_areas')
          .values({
            state: input.state,
            name: input.name ?? null,
            covers: input.covers,
            is_statewide: input.isStatewide,
            is_active: input.isActive,
            updated_by: actorId,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
        return toArea(row);
      });
    },

    updateArea(actorId: string, id: string, input: z.output<typeof updateAreaBody>): Promise<z.infer<typeof areaResponse>> {
      return change(async (tx) => {
        const place = await tx.selectFrom('delivery_areas').select('state').where('id', '=', id).executeTakeFirst();
        if (!place) throw new AppError('NOT_FOUND', 'Delivery area not found.');
        await lockDeliveryStates(tx, [place.state], 'change');
        const area = (await lockDeliveryAreas(tx, { state: place.state }, 'change')).find((a) => a.id === id);
        if (!area) throw new AppError('NOT_FOUND', 'Delivery area not found.');
        if (area.version !== input.version) throw new AppError('CONFLICT', changedMeanwhile, { version: changedMeanwhile });

        if (area.is_statewide && input.name !== undefined) throw invalid('name', 'A statewide area is named from its state.');
        const name = input.name ?? area.name;
        const covers = input.covers ?? area.covers;
        if (!area.is_statewide && [...covers].length < 2) throw invalid('covers', 'Say which places this covers.');
        const isActive = input.isActive ?? area.is_active;

        const textChanged = name !== area.name || covers !== area.covers;
        const { raisesTerms, note } = await judgeTextEdit(input, textChanged, () => lastWasWording(tx, 'area_id', id));
        if (!textChanged && !raisesTerms && isActive === area.is_active) return toArea(area);
        const row = await tx
          .updateTable('delivery_areas')
          .set({
            name,
            covers,
            is_active: isActive,
            terms_version: area.terms_version + (raisesTerms ? 1 : 0),
            change_note: note,
            updated_by: actorId,
          })
          .where('id', '=', id)
          .returningAll()
          .executeTakeFirstOrThrow();
        return toArea(row);
      });
    },

    createMethod(actorId: string, input: z.output<typeof createMethodBody>): Promise<z.infer<typeof methodResponse>> {
      return change(async (tx) => {
        const row = await tx
          .insertInto('delivery_methods')
          .values({
            name: input.name,
            description: input.description,
            sort_order: input.sortOrder ?? sql<number>`(SELECT coalesce(max(sort_order), 0) + 1 FROM delivery_methods)`,
            is_active: input.isActive,
            updated_by: actorId,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
        return toMethod(row);
      });
    },

    updateMethod(actorId: string, id: string, input: z.output<typeof updateMethodBody>): Promise<z.infer<typeof methodResponse>> {
      return change(async (tx) => {
        const [method] = await lockDeliveryMethods(tx, [id], 'change');
        if (!method) throw new AppError('NOT_FOUND', 'Delivery method not found.');
        if (method.version !== input.version) throw new AppError('CONFLICT', changedMeanwhile, { version: changedMeanwhile });

        const name = input.name ?? method.name;
        const description = input.description ?? method.description;
        const isActive = input.isActive ?? method.is_active;
        const sortOrder = input.sortOrder ?? method.sort_order;

        const textChanged = name !== method.name || description !== method.description;
        const { raisesTerms, note } = await judgeTextEdit(input, textChanged, () => lastWasWording(tx, 'method_id', id));
        if (!textChanged && !raisesTerms && isActive === method.is_active && sortOrder === method.sort_order) return toMethod(method);
        const row = await tx
          .updateTable('delivery_methods')
          .set({
            name,
            description,
            sort_order: sortOrder,
            is_active: isActive,
            terms_version: method.terms_version + (raisesTerms ? 1 : 0),
            change_note: note,
            updated_by: actorId,
          })
          .where('id', '=', id)
          .returningAll()
          .executeTakeFirstOrThrow();
        return toMethod(row);
      });
    },

    /** All or none. */
    saveRates(actorId: string, input: z.output<typeof saveRatesBody>): Promise<z.infer<typeof savedRatesResponse>> {
      const areaIds = [...new Set(input.rates.map((r) => r.areaId))];
      const methodIds = [...new Set(input.rates.map((r) => r.methodId))];
      const keyOf = (areaId: string, methodId: string) => `${areaId} ${methodId}`;

      return change(async (tx) => {
        const places = await tx.selectFrom('delivery_areas').select('state').distinct().where('id', 'in', areaIds).execute();
        if (places.length > 0) await lockDeliveryStates(tx, places.map((p) => p.state), 'read');
        const areas = new Map((await lockDeliveryAreas(tx, { ids: areaIds }, 'read')).map((a) => [a.id, a]));
        const methods = new Set((await lockDeliveryMethods(tx, methodIds, 'read')).map((m) => m.id));
        const existing = await tx
          .selectFrom('delivery_rates')
          .selectAll()
          .where('area_id', 'in', areaIds)
          .where('method_id', 'in', methodIds)
          .orderBy('area_id')
          .orderBy('method_id')
          .forUpdate()
          .execute();
        const current = new Map(existing.map((r) => [keyOf(r.area_id, r.method_id), r]));

        const unknown: FieldErrors = {};
        const outdated: FieldErrors = {};
        const wrong: FieldErrors = {};
        for (const [i, rate] of input.rates.entries()) {
          const at = `rates.${i}`;
          const area = areas.get(rate.areaId);
          if (!area) unknown[`${at}.areaId`] = 'Delivery area not found.';
          if (!methods.has(rate.methodId)) unknown[`${at}.methodId`] = 'Delivery method not found.';
          const row = current.get(keyOf(rate.areaId, rate.methodId));
          if ((row?.version ?? null) !== rate.version) outdated[`${at}.version`] = changedMeanwhile;

          // Only for a new fee: a lower limit must not stop anyone switching an old one off.
          if (maxFeeKobo !== undefined && rate.feeKobo > maxFeeKobo && rate.feeKobo !== row?.fee_kobo) {
            wrong[`${at}.feeKobo`] = `This is above the shop's limit of ₦${(maxFeeKobo / 100).toLocaleString('en-NG')}.`;
          }
          if (rate.coverageNote !== undefined && !(area?.is_statewide && rate.isActive)) {
            wrong[`${at}.coverageNote`] = 'This belongs only to a statewide fee that is switched on.';
          }
          if (area?.is_statewide && rate.isActive && !row?.is_active && rate.coverageNote === undefined) {
            wrong[`${at}.courierCoversWholeState`] = 'The courier must confirm that it covers the whole state.';
          }
        }
        refuse('NOT_FOUND', unknown);
        refuse('CONFLICT', outdated);
        refuse('VALIDATION_ERROR', wrong);

        // Always in the same order: two requests adding the same fees then queue instead of blocking each other.
        const inOrder = [...input.rates].sort((a, b) => (keyOf(a.areaId, a.methodId) < keyOf(b.areaId, b.methodId) ? -1 : 1));
        for (const rate of inOrder) {
          const key = keyOf(rate.areaId, rate.methodId);
          const row = current.get(key);
          const values = {
            fee_kobo: rate.feeKobo,
            min_days: rate.minDays,
            max_days: rate.maxDays,
            is_active: rate.isActive,
            coverage_note: rate.coverageNote ?? (rate.isActive ? (row?.coverage_note ?? null) : null),
          };
          if (!row) {
            const added = { area_id: rate.areaId, method_id: rate.methodId, ...values, updated_by: actorId };
            current.set(key, await tx.insertInto('delivery_rates').values(added).returningAll().executeTakeFirstOrThrow());
          } else if ((Object.keys(values) as (keyof typeof values)[]).some((column) => values[column] !== row[column])) {
            const saved = await tx
              .updateTable('delivery_rates')
              .set({ ...values, updated_by: actorId })
              .where('area_id', '=', rate.areaId)
              .where('method_id', '=', rate.methodId)
              .returningAll()
              .executeTakeFirstOrThrow();
            current.set(key, saved);
          }
        }
        return { rates: input.rates.flatMap((r) => current.get(keyOf(r.areaId, r.methodId)) ?? []).map(toRate) };
      });
    },
  };
}
