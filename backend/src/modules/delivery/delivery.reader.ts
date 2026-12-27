import { sql, type Expression, type SqlBool } from 'kysely';
import type { z } from 'zod';
import type { Database } from '../../db/pool.ts';
import type { DeliveryAreaRow, DeliveryEntity, DeliveryMethodRow, DeliveryRateRow, DeliveryStateRow } from '../../db/schema.ts';
import { AppError } from '../../lib/errors.ts';
import { paginate } from '../../lib/pagination.ts';
import type {
  areaResponse, areasResponse, changeResponse, changesQuery, changesResponse, configurationResponse, methodResponse, optionsResponse, rateResponse, stateResponse,
} from './delivery.schemas.ts';
import { areaNameFor } from './delivery.terms.ts';

export const toState = (row: DeliveryStateRow): z.infer<typeof stateResponse> => ({ state: row.state, isActive: row.is_active, version: row.version });
export const toArea = (row: DeliveryAreaRow): z.infer<typeof areaResponse> => ({
  id: row.id,
  state: row.state,
  name: row.name,
  covers: row.covers,
  isStatewide: row.is_statewide,
  isActive: row.is_active,
  termsVersion: row.terms_version,
  version: row.version,
});
export const toMethod = (row: DeliveryMethodRow): z.infer<typeof methodResponse> => ({
  id: row.id,
  name: row.name,
  description: row.description,
  sortOrder: row.sort_order,
  isActive: row.is_active,
  termsVersion: row.terms_version,
  version: row.version,
});
export const toRate = (row: DeliveryRateRow): z.infer<typeof rateResponse> => ({
  areaId: row.area_id,
  methodId: row.method_id,
  feeKobo: row.fee_kobo,
  minDays: row.min_days,
  maxDays: row.max_days,
  isActive: row.is_active,
  coverageNote: row.coverage_note,
  termsVersion: row.terms_version,
  version: row.version,
});

type Values = NonNullable<z.infer<typeof changeResponse>['oldValue']>;
const SHOWN: Record<DeliveryEntity, Record<string, string>> = {
  state: { is_active: 'isActive' },
  area: { name: 'name', covers: 'covers', is_active: 'isActive', terms_version: 'termsVersion' },
  method: { name: 'name', description: 'description', sort_order: 'sortOrder', is_active: 'isActive', terms_version: 'termsVersion' },
  rate: { fee_kobo: 'feeKobo', min_days: 'minDays', max_days: 'maxDays', is_active: 'isActive', coverage_note: 'coverageNote', terms_version: 'termsVersion' },
};
const toValues = (entity: DeliveryEntity, row: Values): Values =>
  Object.fromEntries(Object.entries(SHOWN[entity]).map(([column, field]) => [field, row[column] ?? null]));

export function createDeliveryReader(db: Database) {
  /** The one definition of "can be ordered now". */
  const offered = () =>
    db
      .selectFrom('delivery_rates as r')
      .innerJoin('delivery_areas as a', 'a.id', 'r.area_id')
      .innerJoin('delivery_states as s', 's.state', 'a.state')
      .innerJoin('delivery_methods as m', 'm.id', 'r.method_id')
      .where('r.is_active', '=', true)
      .where('a.is_active', '=', true)
      .where('s.is_active', '=', true)
      .where('m.is_active', '=', true);

  return {
    /** Every area that can be ordered to, named areas first. */
    async listAreas(): Promise<z.infer<typeof areasResponse>> {
      const rows = await offered()
        .select(['a.id', 'a.state', 'a.name', 'a.covers', 'a.is_statewide'])
        .select(sql<boolean>`EXISTS (SELECT 1 FROM delivery_areas n WHERE n.state = a.state AND NOT n.is_statewide AND n.is_active)`.as('has_named'))
        .distinct()
        .orderBy('a.state')
        .orderBy('a.is_statewide')
        .orderBy('a.name')
        .orderBy('a.id')
        .execute();
      const states: z.infer<typeof areasResponse>['states'] = [];
      for (const row of rows) {
        if (states.at(-1)?.state !== row.state) states.push({ state: row.state, areas: [] });
        states.at(-1)?.areas.push({ id: row.id, name: areaNameFor(row, row.has_named), covers: row.covers, isStatewide: row.is_statewide });
      }
      return { states };
    },

    /** What one area offers. Empty if it is unknown, inactive or offers nothing. */
    optionsFor(areaId: string): Promise<z.infer<typeof optionsResponse>['options']> {
      return offered()
        .select([
          'm.id as methodId', 'm.name', 'm.description', 'r.fee_kobo as feeKobo', 'r.min_days as minDays', 'r.max_days as maxDays',
        ])
        .where('a.id', '=', areaId)
        .orderBy('m.sort_order')
        .orderBy('m.name')
        .execute();
    },

    async listOptions(areaId: string): Promise<z.infer<typeof optionsResponse>> {
      const options = await this.optionsFor(areaId);
      // One answer for unknown, inactive and empty areas, so it reveals no unpublished configuration.
      if (options.length === 0) throw new AppError('NOT_FOUND', 'We do not deliver to this area yet.');
      return { areaId, options };
    },

    /** Everything, as it was at one moment. */
    configuration(): Promise<z.infer<typeof configurationResponse>> {
      return db.transaction().setIsolationLevel('repeatable read').setAccessMode('read only').execute(async (tx) => {
        const states = await tx.selectFrom('delivery_states').selectAll().orderBy('state').execute();
        const areas = await tx.selectFrom('delivery_areas').selectAll().orderBy('state').orderBy('is_statewide').orderBy('name').execute();
        const methods = await tx.selectFrom('delivery_methods').selectAll().orderBy('sort_order').orderBy('name').execute();
        const rates = await tx.selectFrom('delivery_rates').selectAll().orderBy('area_id').orderBy('method_id').execute();

        const activeMethods = new Set(methods.filter((m) => m.is_active).map((m) => m.id));
        const activeAreas = new Map(areas.filter((a) => a.is_active).map((a) => [a.id, a.state]));
        const served = new Set(rates.filter((r) => r.is_active && activeMethods.has(r.method_id)).map((r) => activeAreas.get(r.area_id)));
        return {
          states: states.map(toState),
          areas: areas.map(toArea),
          methods: methods.map(toMethod),
          rates: rates.map(toRate),
          warnings: states
            .filter((s) => s.is_active && !served.has(s.state))
            .map((s) => ({ state: s.state, message: `${s.state} is switched on, but nothing can be ordered there.` })),
        };
      });
    },

    /** Newest first. */
    async listChanges(query: z.output<typeof changesQuery>): Promise<z.infer<typeof changesResponse>> {
      const matching = db
        .selectFrom('delivery_changes as c')
        .leftJoin('delivery_areas as a', 'a.id', 'c.area_id')
        .leftJoin('delivery_methods as m', 'm.id', 'c.method_id')
        .innerJoin('users as u', 'u.id', 'c.actor_user_id')
        .where((eb) => {
          const filters: Expression<SqlBool>[] = [];
          if (query.state !== undefined) filters.push(eb.or([eb('c.state', '=', query.state), eb('a.state', '=', query.state)]));
          if (query.areaId) filters.push(eb('c.area_id', '=', query.areaId));
          if (query.methodId) filters.push(eb('c.method_id', '=', query.methodId));
          return eb.and(filters);
        });
      const page = await paginate(
        query,
        async () => (await matching.select(sql<number>`count(*)`.as('n')).executeTakeFirstOrThrow()).n,
        (limit, offset) =>
          matching
            .select([
              'c.id', 'c.entity', 'c.area_id', 'a.name as area_name', 'c.method_id', 'm.name as method_name', 'c.change_type',
              'c.change_note', 'c.old_value', 'c.new_value', 'c.created_at', 'u.id as actor_id', 'u.full_name as actor_name',
            ])
            .select(sql<string | null>`coalesce(c.state, a.state)`.as('state'))
            .orderBy('c.created_at', 'desc')
            .orderBy('c.id')
            .limit(limit)
            .offset(offset)
            .execute(),
      );
      return {
        ...page,
        items: page.items.map((c) => ({
          id: c.id,
          entity: c.entity,
          state: c.state,
          areaId: c.area_id,
          areaName: c.area_name,
          methodId: c.method_id,
          methodName: c.method_name,
          changeType: c.change_type,
          changeNote: c.change_note,
          oldValue: c.old_value && toValues(c.entity, c.old_value),
          newValue: toValues(c.entity, c.new_value),
          actor: { id: c.actor_id, fullName: c.actor_name },
          createdAt: c.created_at.toISOString(),
        })),
      };
    },
  };
}
