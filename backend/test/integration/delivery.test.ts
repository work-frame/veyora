import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { z } from 'zod';
import { createApp } from '../../src/app.ts';
import {
  areasResponse, changesResponse, configurationResponse, createAreaBody, MAX_FEE_KOBO, optionsResponse, saveRatesBody,
} from '../../src/modules/delivery/delivery.schemas.ts';
import { deliveryTermsKey, lockDeliveryTerms } from '../../src/modules/delivery/delivery.terms.ts';
import { silentLogger, testEnv, testImages, withServer } from '../helpers.ts';
import { setUpAdmin } from './catalog-fixtures.ts';
import { assertHistoryComplete, deliveryFixtures, ok, type Area, type Method, type Rate } from './delivery-fixtures.ts';
import { Client, createHarness } from './harness.ts';

const h = await createHarness('delivery');
after(() => h.close());
const admin = await setUpAdmin(h);
const { config, addArea, addStatewide, addMethod, rate, saveRates, switchState } = deliveryFixtures(admin);
const visitor = h.client();

const areasIn = async (state: string) =>
  areasResponse.parse(await ok(visitor.get('/delivery-areas'))).states.find((s) => s.state === state)?.areas.map((a) => a.name) ?? null;
const options = async (area: Area) => optionsResponse.parse(await ok(visitor.get(`/delivery-options?areaId=${area.id}`))).options;
const changes = async (query: string) => changesResponse.parse(await ok(admin.get(`/admin/delivery/changes?${query}`)));
const key = async (area: Area, method: Method) => {
  const terms = await h.db.transaction().execute((tx) => lockDeliveryTerms(tx, area.id, method.id));
  return terms && deliveryTermsKey(terms);
};
const refused = async (request: Promise<{ status: number; body: any }>, status: number, field?: string) => {
  const res = await request;
  assert.equal(res.status, status, JSON.stringify(res.body));
  if (field) assert.deepEqual(Object.keys(res.body.error.fieldErrors ?? {}), [field]);
  return res.body.error;
};

test('at first nothing is configured, offered or invented', async () => {
  assert.deepEqual(await ok(visitor.get('/delivery-areas')), { states: [] });
  const start = configurationResponse.parse(await config());
  assert.equal(start.states.length, 37);
  assert.ok(start.states.every((s) => !s.isActive && s.version === 1));
  assert.deepEqual([start.areas, start.methods, start.rates, start.warnings], [[], [], [], []]);
  assert.equal((await changes('')).total, 0);
});

test('only administrators can see or change the configuration', async () => {
  await h.createUser('customer@example.test');
  const customer = await h.signIn('customer@example.test');
  const id = '00000000-0000-4000-8000-000000000000';
  const calls = [
    ['GET', '/admin/delivery'], ['GET', '/admin/delivery/changes'], ['PUT', '/admin/delivery/states'], ['POST', '/admin/delivery/areas'],
    ['PATCH', `/admin/delivery/areas/${id}`], ['POST', '/admin/delivery/methods'], ['PATCH', `/admin/delivery/methods/${id}`], ['PUT', '/admin/delivery/rates'],
  ] as const;
  for (const [method, path] of calls) {
    const body = method === 'GET' ? undefined : { name: 'Mine', isActive: true };
    assert.equal((await visitor.request(method, path, body)).status, 401, path);
    assert.equal((await customer.request(method, path, body)).status, 403, path);
    if (method !== 'GET') assert.equal((await admin.request(method, path, body, { origin: 'https://evil.example' })).status, 403, path);
  }
  for (const [method, path] of [['DELETE', `/admin/delivery/areas/${id}`], ['DELETE', '/admin/delivery/rates'], ['DELETE', '/admin/delivery/changes']] as const) {
    assert.equal((await admin.request(method, path)).status, 404, 'nothing can be deleted');
  }
  assert.equal((await changes('')).total, 0);
});

test('a method is offered only while state, area, method and fee are all switched on', async () => {
  const area = await addArea('Lagos', { name: 'Ikeja and Maryland', covers: ' Allen, Opebi ' });
  assert.equal(area.covers, 'Allen, Opebi');
  const standard = await addMethod({ name: 'Standard', description: 'By courier' });
  const other = await addMethod({ name: 'Other', isActive: false });
  let [fee] = (await saveRates(rate(area, standard), rate(area, other))) as [Rate];
  const gone = async (why: string) => {
    assert.equal(await areasIn('Lagos'), null, why);
    const error = await refused(visitor.get(`/delivery-options?areaId=${area.id}`), 404);
    assert.deepEqual(error, (await visitor.get('/delivery-options?areaId=00000000-0000-4000-8000-000000000000')).body.error, 'the same as for an unknown area');
    assert.equal(await key(area, standard), null);
  };
  await gone('the state is off');
  await switchState('Lagos');
  assert.deepEqual(await areasIn('Lagos'), ['Ikeja and Maryland']);
  assert.deepEqual(await options(area), [{ methodId: standard.id, name: 'Standard', description: 'By courier', feeKobo: 123_400, minDays: 2, maxDays: 5 }]);
  assert.equal(await key(area, other), null, 'never another method instead');

  const steps: [string, (isActive: boolean) => Promise<unknown>][] = [
    ['state', (isActive) => switchState('Lagos', isActive)],
    ['area', async (isActive) => ok(admin.patch(`/admin/delivery/areas/${area.id}`, { isActive, version: (await config()).areas.find((a) => a.id === area.id)?.version }))],
    ['method', async (isActive) => ok(admin.patch(`/admin/delivery/methods/${standard.id}`, { isActive, version: (await config()).methods.find((m) => m.id === standard.id)?.version }))],
    ['fee', async (isActive) => { [fee] = (await saveRates(rate(area, standard, { isActive, version: fee.version }))) as [Rate]; }],
  ];
  const before = await key(area, standard);
  for (const [what, set] of steps) {
    await set(false);
    await gone(`the ${what} is off`);
    if (what !== 'state') assert.deepEqual((await config()).warnings.map((w) => w.state), ['Lagos'], what);
    await set(true);
    assert.equal(await key(area, standard), before, 'switching off and on is not a change of terms');
  }
  assert.deepEqual((await config()).warnings, []);
  await refused(visitor.get('/delivery-options'), 400, 'areaId');
  await refused(visitor.get('/delivery-options?areaId=x'), 400, 'areaId');
  assert.equal((await visitor.get(`/delivery-options?areaId=${area.id}&feeKobo=1`)).status, 400);
});

test('a statewide area changes its name and terms with the named areas beside it', async () => {
  const method = await addMethod();
  const fallback = await addStatewide('Oyo');
  await saveRates(rate(fallback, method));
  await switchState('Oyo');
  assert.deepEqual(await areasIn('Oyo'), ['Anywhere in Oyo']);
  const keys = [await key(fallback, method)];
  const renewed = async (expected: boolean, why: string) => {
    const now = await key(fallback, method);
    assert.equal(now !== keys.at(-1), expected, why);
    keys.push(now);
  };

  let ibadan = await addArea('Oyo', { name: 'Ibadan', isActive: false });
  await renewed(false, 'a named area that is off');
  const edit = async (body: object) => { ibadan = await ok(admin.patch(`/admin/delivery/areas/${ibadan.id}`, { ...body, version: ibadan.version })); };
  await edit({ covers: 'Bodija', changesTerms: true });
  await renewed(false, 'changed while off');
  await edit({ isActive: true });
  await renewed(true, 'switched on');
  await saveRates(rate(ibadan, method));
  assert.deepEqual(await areasIn('Oyo'), ['Ibadan', 'Anywhere else in Oyo']);
  await edit({ covers: 'Bodija, Mokola', changesTerms: true });
  await renewed(true, 'covers more');
  await edit({ covers: 'Bodija and Mokola', changesTerms: false, changeNote: 'Same places' });
  await renewed(false, 'only wording');
  await edit({ isActive: false });
  await renewed(true, 'switched off');
  assert.deepEqual(await areasIn('Oyo'), ['Anywhere in Oyo']);
  await addArea('Oyo', { name: 'Ogbomosho' });
  await renewed(true, 'created switched on');
  await addArea('Ogun');
  await renewed(false, 'another state');

  const history = (await changes(`areaId=${fallback.id}`)).items.filter((c) => c.entity === 'area');
  assert.deepEqual(history.map((c) => c.changeNote), [
    'Automatic: the area "Ogbomosho" was switched on', 'Automatic: the area "Ibadan" was switched off',
    'Automatic: the area "Ibadan" was changed', 'Automatic: the area "Ibadan" was switched on', null,
  ]);
  assert.equal(history[0]?.actor.fullName, 'Test Person');
  await refused(admin.post('/admin/delivery/areas', { state: 'Oyo', isStatewide: true }), 409, 'isStatewide');
  await refused(admin.post('/admin/delivery/areas', { state: 'Kano', isStatewide: true, name: 'All' }), 400, 'name');
});

test('a text edit must say whether it changes the terms', async () => {
  const method = await addMethod({ description: 'By courier' });
  let area = await addArea('Rivers', { name: 'Opbei', covers: 'Allen, Ojota' });
  await saveRates(rate(area, method));
  await switchState('Rivers');
  const patch = (body: object) => admin.patch(`/admin/delivery/areas/${area.id}`, { version: area.version, ...body });
  const quoted = await key(area, method);

  await refused(patch({ covers: 'Allen' }), 400, 'changesTerms');
  await refused(patch({ name: 'OPBEI' }), 400, 'changesTerms');
  await refused(patch({ name: 'Opebi', changesTerms: false }), 400, 'changeNote');
  await refused(patch({ name: 'Opebi', changesTerms: false, changeNote: ' a ' }), 400, 'changeNote');
  for (const changesTerms of [true, false]) await refused(patch({ name: ' Opbei ', changesTerms, changeNote: 'Same text' }), 400, 'changesTerms');
  await refused(patch({ isActive: true, changeNote: 'Why?' }), 400, 'changeNote');
  await refused(patch({ covers: '' , changesTerms: true }), 400, 'covers');
  await refused(patch({ covers: 'Allen', changesTerms: true, version: area.version + 1 }), 409, 'version');
  for (const extra of [{ state: 'Lagos' }, { isStatewide: true }, { termsVersion: 9 }]) assert.equal((await patch(extra)).status, 400);
  assert.deepEqual((await config()).areas.find((a) => a.id === area.id), area, 'nothing was saved');
  assert.deepEqual(await ok(patch({ isActive: true, name: 'Opbei' })), area, 'no change, no new version');

  // Wording: the quote stays valid, and the reason is kept.
  area = await ok<Area>(patch({ name: 'Opebi', changesTerms: false, changeNote: 'Spelling' }));
  assert.deepEqual([area.name, area.termsVersion], ['Opebi', 1]);
  assert.equal(await key(area, method), quoted);
  // The answer was wrong: corrected without new text, once.
  await refused(patch({ changesTerms: true }), 400, 'changeNote');
  area = await ok<Area>(patch({ name: 'Opebi', changesTerms: true, changeNote: 'It is another place' }));
  assert.equal(area.termsVersion, 2);
  assert.notEqual(await key(area, method), quoted);
  await refused(patch({ changesTerms: true, changeNote: 'Again' }), 400, 'changesTerms');
  // Material.
  area = await ok<Area>(patch({ covers: 'Allen', changesTerms: true }));
  assert.equal(area.termsVersion, 3);

  const history = (await changes(`areaId=${area.id}`)).items.filter((c) => c.entity === 'area');
  assert.deepEqual(history.map((c) => [c.changeType, c.changeNote]), [
    ['material', null], ['material', 'It is another place'], ['wording', 'Spelling'], ['created', null],
  ]);
  assert.deepEqual([history[2]?.oldValue, history[2]?.newValue], [
    { name: 'Opbei', covers: 'Allen, Ojota', isActive: true, termsVersion: 1 }, { name: 'Opebi', covers: 'Allen, Ojota', isActive: true, termsVersion: 1 },
  ]);

  // Methods follow the same rules.
  const patchMethod = (body: object, version: number) => admin.patch(`/admin/delivery/methods/${method.id}`, { version, ...body });
  await refused(patchMethod({ description: 'By bike' }, 1), 400, 'changesTerms');
  assert.equal((await ok<Method>(patchMethod({ description: 'By  courier', changesTerms: false, changeNote: 'Spacing' }, 1))).termsVersion, 1);
  assert.equal((await ok<Method>(patchMethod({ description: 'By bike', changesTerms: true }, 2))).termsVersion, 2);
  assert.equal((await ok<Method>(patchMethod({ sortOrder: 7 }, 3))).termsVersion, 2);
  await refused(patchMethod({ sortOrder: 8 }, 3), 409, 'version');
  await refused(admin.post('/admin/delivery/methods', { name: method.name.toUpperCase() }), 409, 'name');
});

test('fees: exact amounts, deliberate zero, all or none', async () => {
  const [area, one, two] = [await addArea('Enugu'), await addMethod(), await addMethod()];
  await switchState('Enugu');
  const put = (...rates: object[]) => admin.put('/admin/delivery/rates', { rates });
  const wrong: [object, string][] = [
    [{ feeKobo: -1 }, 'feeKobo'], [{ feeKobo: 10.5 }, 'feeKobo'], [{ feeKobo: '100' }, 'feeKobo'], [{ feeKobo: null }, 'feeKobo'],
    [{ feeKobo: MAX_FEE_KOBO + 1 }, 'feeKobo'], [{ feeKobo: 0 }, 'confirmFree'], [{ minDays: 0 }, 'minDays'], [{ maxDays: 366 }, 'maxDays'],
    [{ minDays: 6 }, 'maxDays'], [{ coverageNote: 'By phone' }, 'coverageNote'], [{ courierCoversWholeState: true }, 'coverageNote'],
    [{ courierCoversWholeState: true, coverageNote: 'By phone' }, 'coverageNote'], [{ version: undefined }, 'version'],
  ];
  for (const [change, field] of wrong) await refused(put(rate(area, two), rate(area, one, change)), 400, `rates.1.${field}`);
  assert.equal((await put(rate(area, one, { freeAbove: 1 }))).status, 400);
  await refused(put(rate(area, one), rate(area, one, { areaId: area.id.toUpperCase() })), 400, 'rates');
  await refused(put(), 400, 'rates');
  await refused(put(rate(area, two), { ...rate(area, one), areaId: '00000000-0000-4000-8000-000000000000' }), 404, 'rates.1.areaId');
  await refused(put({ ...rate(area, one), methodId: area.id }), 404, 'rates.0.methodId');
  await refused(put(rate(area, two), rate(area, one, { version: 1 })), 409, 'rates.1.version');
  assert.deepEqual((await config()).rates.filter((r) => r.areaId === area.id), [], 'none of the good ones were saved either');
  await refused(visitor.get(`/delivery-options?areaId=${area.id}`), 404);

  const [free, dearest] = await saveRates(rate(area, one, { feeKobo: 0, confirmFree: true }), rate(area, two, { feeKobo: MAX_FEE_KOBO, minDays: 1, maxDays: 365 }));
  assert.deepEqual((await options(area)).map((o) => o.feeKobo), [0, MAX_FEE_KOBO]);
  await refused(put(rate(area, one)), 409, 'rates.0.version');
  // Same values: saved again without a new version.
  assert.deepEqual(await saveRates(rate(area, two, { feeKobo: MAX_FEE_KOBO, minDays: 1, maxDays: 365, version: 1 })), [dearest]);
  const quoted = await key(area, one);
  const [dearer] = await saveRates(rate(area, one, { feeKobo: 100, version: 1 }));
  const [back] = await saveRates(rate(area, one, { feeKobo: 0, confirmFree: true, version: 2 }));
  assert.deepEqual([free?.termsVersion, dearer?.termsVersion, back?.termsVersion], [1, 2, 3]);
  assert.notEqual(await key(area, one), quoted, 'changed and changed back is still out of date');
  const [latest] = (await changes(`areaId=${area.id}&methodId=${one.id}&pageSize=1`)).items;
  assert.deepEqual([latest?.changeType, latest?.oldValue?.feeKobo, latest?.newValue.feeKobo, latest?.state], ['material', 100, 0, 'Enugu']);
});

test('a statewide fee needs a new confirmation whenever it is switched on', async () => {
  const [area, method] = [await addStatewide('Kwara'), await addMethod()];
  const put = (extra: object) => admin.put('/admin/delivery/rates', { rates: [rate(area, method, extra)] });
  const confirmed = { courierCoversWholeState: true, coverageNote: 'Confirmed by the courier' };
  const only = (body: { data: { rates: Rate[] } }) => body.data.rates[0];
  await refused(put({ version: null }), 400, 'rates.0.courierCoversWholeState');
  await refused(put({ version: null, courierCoversWholeState: false }), 400, 'rates.0.courierCoversWholeState');
  assert.equal(only((await put({ version: null, ...confirmed })).body)?.coverageNote, 'Confirmed by the courier');
  assert.equal(only((await put({ version: 1, feeKobo: 200 })).body)?.coverageNote, 'Confirmed by the courier', 'still on: kept');
  assert.equal(only((await put({ version: 2, isActive: false })).body)?.coverageNote, null);
  await refused(put({ version: 3, isActive: false, ...confirmed }), 400, 'rates.0.coverageNote');
  await refused(put({ version: 3 }), 400, 'rates.0.courierCoversWholeState');
  await put({ version: 3, ...confirmed });
  await switchState('Kwara');
  assert.ok(!JSON.stringify([await ok(visitor.get('/delivery-areas')), await options(area)]).includes('Confirmed'), 'customers never see the note');
  assert.deepEqual((await changes(`areaId=${area.id}&methodId=${method.id}`)).items.map((c) => c.newValue.coverageNote), [
    'Confirmed by the courier', null, 'Confirmed by the courier', 'Confirmed by the courier',
  ]);
});

test('states are switched together or not at all', async () => {
  const put = (...states: object[]) => admin.put('/admin/delivery/states', { states });
  const on = (state: string, version = 1) => ({ state, isActive: true, version });
  await refused(put(on('Kano'), on('Atlantis')), 404, 'states.1.state');
  await refused(put(on('Kano'), on('Abia', 2)), 409, 'states.1.version');
  await refused(put(on('Kano'), on('Kano')), 400, 'states');
  await refused(put(), 400, 'states');
  const find = async (state: string) => (await config()).states.find((s) => s.state === state);
  assert.deepEqual(await find('Kano'), { state: 'Kano', isActive: false, version: 1 });
  assert.deepEqual((await put(on('Kano'), on('Abia'))).body.data.states, [{ state: 'Abia', isActive: true, version: 2 }, { state: 'Kano', isActive: true, version: 2 }]);
  assert.deepEqual((await put(on('Kano', 2))).body.data.states, [{ state: 'Kano', isActive: true, version: 2 }], 'already on');
  assert.deepEqual((await config()).warnings.map((w) => w.state).filter((s) => ['Kano', 'Abia'].includes(s)), ['Abia', 'Kano']);
  const { items, total } = await changes('state=Kano');
  assert.deepEqual([total, items[0]?.entity, items[0]?.oldValue, items[0]?.newValue], [1, 'state', { isActive: false }, { isActive: true }]);
});

test('areas and methods are validated', async () => {
  const add = (extra: object) => admin.post('/admin/delivery/areas', { state: 'Imo', name: 'Owerri', covers: 'Town', ...extra });
  const wrong: [object, string][] = [
    [{ name: 'O' }, 'name'], [{ name: undefined }, 'name'], [{ name: 'x'.repeat(81) }, 'name'], [{ name: '😀' }, 'name'], [{ covers: '' }, 'covers'], [{ covers: '😀' }, 'covers'],
    [{ covers: 'x'.repeat(301) }, 'covers'], [{ covers: 5 }, 'covers'], [{ isActive: 'yes' }, 'isActive'], [{ state: null }, 'state'],
  ];
  for (const [change, field] of wrong) await refused(add(change), 400, field);
  assert.equal((await add({ state: 'Atlantis' })).status, 404);
  assert.equal((await add({ feeKobo: 5 })).status, 400);
  assert.equal((await add({ covers: 'To\0wn' })).status, 400);
  const owerri = await ok<Area>(add({ name: ' Owerri ' }), 201);
  assert.deepEqual([owerri.name, owerri.isActive, owerri.version, owerri.termsVersion], ['Owerri', false, 1, 1]);
  await refused(add({ name: 'OWERRI' }), 409, 'name');
  await ok(add({ state: 'Abia' }), 201);
  const aba = await ok<Area>(add({ name: 'Orlu' }), 201);
  await refused(admin.patch(`/admin/delivery/areas/${aba.id}`, { name: 'owerri', changesTerms: true, version: 1 }), 409, 'name');
  for (const [change, field] of [[{ name: '' }, 'name'], [{ description: 'x'.repeat(201) }, 'description'], [{ sortOrder: -1 }, 'sortOrder']] as const) {
    await refused(admin.post('/admin/delivery/methods', { name: 'Valid', ...change }), 400, field);
  }
  await refused(admin.patch('/admin/delivery/areas/not-an-id', { version: 1 }), 404);
  await refused(admin.patch(`/admin/delivery/methods/${aba.id}`, { version: 1 }), 404);
  const markup = '<img src=x onerror=alert(1)>';
  assert.equal((await ok<Area>(add({ name: 'Text', covers: markup }), 201)).covers, markup, 'stored as text; pages must insert it as text');
});

test('the shop\'s own fee limit stops new fees, not existing ones', async () => {
  const [area, method] = [await addArea('Osun'), await addMethod()];
  await saveRates(rate(area, method, { feeKobo: 500_000 }));
  const env = { ...testEnv, DELIVERY_MAX_FEE_KOBO: 300_000 };
  const app = createApp({ env, logger: silentLogger, db: h.db, mailer: { send: async () => {} }, background: h.background, images: testImages });
  await withServer(app, async (url) => {
    const limited = new Client(url);
    limited.cookie = admin.cookie;
    const put = (extra: object) => limited.put('/admin/delivery/rates', { rates: [rate(area, method, extra)] });
    const error = await refused(put({ feeKobo: 300_001, version: 1 }), 400, 'rates.0.feeKobo');
    assert.match(error.message, /₦3,000\./);
    assert.equal((await put({ feeKobo: 500_000, version: 1, isActive: false })).status, 200, 'an old fee can still be switched off');
    assert.equal((await put({ feeKobo: 300_000, version: 2 })).status, 200);
  });
});

test('the largest list that is allowed fits in one request, and is saved', async () => {
  const area = await addArea('Benue', { name: 'Largest' });
  const wide = await addStatewide('Benue');
  const methods: Method[] = [];
  for (let i = 0; i < 26; i += 1) methods.push(await addMethod());
  const all = [area, wide].flatMap((a) => methods.map((m) => rate(a, m, { feeKobo: MAX_FEE_KOBO, minDays: 100, maxDays: 365, version: null,
    ...(a.isStatewide ? { courierCoversWholeState: true, coverageNote: 'ẹ'.repeat(300) } : {}) })));
  await refused(admin.put('/admin/delivery/rates', { rates: all.slice(0, 51) }), 400, 'rates');
  assert.equal((await saveRates(...all.slice(-50))).length, 50);
  const longest = { ...all.at(-1), confirmFree: true, version: 2_147_483_647 };
  assert.ok(Buffer.byteLength(JSON.stringify({ rates: Array(50).fill(longest) })) < 102_400);
  assert.equal(saveRatesBody.safeParse({ rates: Array(50).fill(longest) }).error?.issues[0]?.message, 'Send each fee once.');
});

test('history is filtered, paged and complete', async () => {
  const all = await changes('pageSize=100');
  assert.ok(all.total > 100);
  const times = all.items.map((c) => Date.parse(c.createdAt));
  assert.deepEqual(times, [...times].sort((a, b) => b - a));
  const lagos = await changes('state=Lagos&pageSize=100');
  assert.ok(lagos.total > 5 && lagos.items.every((c) => c.state === 'Lagos'));
  assert.deepEqual(new Set(lagos.items.map((c) => c.entity)), new Set(['state', 'area', 'rate']));
  assert.equal((await admin.get('/admin/delivery/changes?areaId=x')).status, 400);
  assert.equal((await admin.get('/admin/delivery/changes?actor=1')).status, 400);
  await assertHistoryComplete(h.db);
});

// Only checks that the schema type and its examples in the design agree.
test('the examples in the design are valid requests', () => {
  const examples: z.input<typeof createAreaBody>[] = [
    { state: 'Lagos', name: 'Ikeja and Maryland', covers: 'Allen, Opebi, Maryland, Ojota', isActive: true },
    { state: 'Oyo', isStatewide: true, isActive: true },
  ];
  for (const example of examples) assert.ok(createAreaBody.safeParse(example).success);
});
