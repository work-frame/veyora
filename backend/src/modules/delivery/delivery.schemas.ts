import { z } from 'zod';
import { pageOf, pageQuery } from '../../lib/pagination.ts';

/** Technical limits (D29): not business rules. The database enforces the same ones. */
export const MAX_FEE_KOBO = 100_000_000_000; // ₦1 billion
const MAX_DAYS = 365;
/** Keeps the largest possible request below the server's 100 KB. */
const MAX_RATES_PER_REQUEST = 50;

const text = (min: number, max: number, message: string) =>
  z.string(message).trim().min(min, message).max(max, `Use ${max} characters or fewer.`);
/** Lower case, so that one ID cannot appear twice in a list. */
const id = z.uuid().toLowerCase();
const version = z.int('Send the version you were looking at.').min(1);
const isActive = z.boolean();
const note = text(3, 300, 'Give a short reason.');
const days = z.int('Enter a whole number of days.').min(1, 'Enter 1 or more.').max(MAX_DAYS, `Enter ${MAX_DAYS} or less.`);

const areaName = text(2, 80, 'Enter a name.');
const covers = z.string('Say which places this covers.').trim().max(300, 'Use 300 characters or fewer.');
const methodName = text(2, 60, 'Enter a name.');
const description = z.string().trim().max(200, 'Use 200 characters or fewer.');
const sortOrder = z.int().min(0).max(100_000);
const state = z.string('Choose a state.').max(50);

const noRepeats = <T>(key: (item: T) => string) => (items: T[]) => new Set(items.map(key)).size === items.length;

export const optionsQuery = z.strictObject({ areaId: z.uuid('Choose a delivery area.') });

export const saveStatesBody = z.strictObject({
  states: z
    .array(z.strictObject({ state, isActive, version }))
    .min(1, 'Send at least one state.')
    .max(37, 'Send each state once.')
    .refine(noRepeats((s: { state: string }) => s.state), 'Send each state once.'),
});

export const createAreaBody = z
  .strictObject({
    state,
    name: areaName.optional(),
    covers: covers.default(''),
    isStatewide: z.boolean().default(false),
    isActive: isActive.default(false),
  })
  .superRefine((area, ctx) => {
    if (area.isStatewide && area.name !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['name'], message: 'A statewide area is named from its state.' });
    }
    if (!area.isStatewide && area.name === undefined) ctx.addIssue({ code: 'custom', path: ['name'], message: 'Enter a name.' });
    if (!area.isStatewide && [...area.covers].length < 2) {
      ctx.addIssue({ code: 'custom', path: ['covers'], message: 'Say which places this covers.' });
    }
  });

/** Whether a text edit changes what customers agree to. Never assumed: see section 11 of the design. */
const answer = { changesTerms: z.boolean('Say whether this changes what customers agree to.').optional(), changeNote: note.optional() };

export const updateAreaBody = z.strictObject({
  name: areaName.optional(),
  covers: covers.optional(),
  isActive: isActive.optional(),
  ...answer,
  version,
});

export const createMethodBody = z.strictObject({
  name: methodName,
  description: description.default(''),
  sortOrder: sortOrder.optional(),
  isActive: isActive.default(false),
});
export const updateMethodBody = z.strictObject({
  name: methodName.optional(),
  description: description.optional(),
  sortOrder: sortOrder.optional(),
  isActive: isActive.optional(),
  ...answer,
  version,
});

export const saveRatesBody = z.strictObject({
  rates: z
    .array(
      z
        .strictObject({
          areaId: id,
          methodId: id,
          feeKobo: z.int('Enter the fee in whole kobo.').min(0, 'Enter 0 or more.').max(MAX_FEE_KOBO, 'This fee is too high.'),
          minDays: days,
          maxDays: days,
          isActive,
          /** A fee of 0 is never saved by accident. */
          confirmFree: z.literal(true).optional(),
          /** Both needed to switch on a statewide rate. */
          courierCoversWholeState: z.literal(true, 'The courier must confirm that it covers the whole state.').optional(),
          coverageNote: text(3, 300, 'Say who confirmed it, and when.').optional(),
          /** Null for a rate that does not exist yet. */
          version: version.nullable(),
        })
        .refine((r) => r.minDays <= r.maxDays, { path: ['maxDays'], message: 'This cannot be less than the shortest time.' })
        .refine((r) => r.feeKobo !== 0 || r.confirmFree, { path: ['confirmFree'], message: 'Confirm that delivery is free here.' })
        .refine((r) => (r.courierCoversWholeState === undefined) === (r.coverageNote === undefined), {
          path: ['coverageNote'],
          message: 'Send the courier\'s confirmation and a note together.',
        }),
    )
    .min(1, 'Send at least one fee.')
    .max(MAX_RATES_PER_REQUEST, `Send ${MAX_RATES_PER_REQUEST} fees or fewer at a time.`)
    .refine(noRepeats((r: { areaId: string; methodId: string }) => `${r.areaId} ${r.methodId}`), 'Send each fee once.'),
});

export const changesQuery = z.strictObject({
  ...pageQuery,
  state: state.optional(),
  areaId: z.uuid().optional(),
  methodId: z.uuid().optional(),
});

/** Public. */
export const areasResponse = z.object({
  states: z.array(
    z.object({
      state: z.string(),
      areas: z.array(z.object({ id: z.uuid(), name: z.string(), covers: z.string(), isStatewide: z.boolean() })),
    }),
  ),
});
export const optionsResponse = z.object({
  areaId: z.uuid(),
  options: z.array(
    z.object({ methodId: z.uuid(), name: z.string(), description: z.string(), feeKobo: z.int(), minDays: z.int(), maxDays: z.int() }),
  ),
});

/** Administrators. */
export const stateResponse = z.object({ state: z.string(), isActive: z.boolean(), version: z.int() });
export const areaResponse = z.object({
  id: z.uuid(),
  state: z.string(),
  /** Null for a statewide area. */
  name: z.string().nullable(),
  covers: z.string(),
  isStatewide: z.boolean(),
  isActive: z.boolean(),
  termsVersion: z.int(),
  version: z.int(),
});
export const methodResponse = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string(),
  sortOrder: z.int(),
  isActive: z.boolean(),
  termsVersion: z.int(),
  version: z.int(),
});
export const rateResponse = z.object({
  areaId: z.uuid(),
  methodId: z.uuid(),
  feeKobo: z.int(),
  minDays: z.int(),
  maxDays: z.int(),
  isActive: z.boolean(),
  coverageNote: z.string().nullable(),
  termsVersion: z.int(),
  version: z.int(),
});
export const configurationResponse = z.object({
  states: z.array(stateResponse),
  areas: z.array(areaResponse),
  methods: z.array(methodResponse),
  rates: z.array(rateResponse),
  warnings: z.array(z.object({ state: z.string(), message: z.string() })),
});
export const savedStatesResponse = z.object({ states: z.array(stateResponse) });
export const savedRatesResponse = z.object({ rates: z.array(rateResponse) });

const values = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]));
export const changeResponse = z.object({
  id: z.uuid(),
  entity: z.enum(['state', 'area', 'method', 'rate']),
  state: z.string().nullable(),
  areaId: z.uuid().nullable(),
  /** Today's names. The names at the time are in the values. */
  areaName: z.string().nullable(),
  methodId: z.uuid().nullable(),
  methodName: z.string().nullable(),
  changeType: z.enum(['created', 'material', 'wording', 'settings']),
  changeNote: z.string().nullable(),
  oldValue: values.nullable(),
  newValue: values,
  actor: z.object({ id: z.uuid(), fullName: z.string() }),
  createdAt: z.iso.datetime(),
});
export const changesResponse = pageOf(changeResponse);
