import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { sql } from 'kysely';
import { createDatabase, type Database } from '../../src/db/pool.ts';
import { runTransaction } from '../../src/db/transaction.ts';
import { AppError } from '../../src/lib/errors.ts';
import { deliveryTermsKey, lockDeliveryTerms } from '../../src/modules/delivery/delivery.terms.ts';
import { createDeliveryWriter } from '../../src/modules/delivery/delivery.writer.ts';
import { placeOrder } from '../../src/modules/orders/order-stock.ts';
import { silentLogger } from '../helpers.ts';
import { createCategory, createProduct, setUpAdmin } from './catalog-fixtures.ts';
import { assertHistoryComplete, deliveryFixtures, type Area, type Method } from './delivery-fixtures.ts';
import { createHarness } from './harness.ts';
import { apply, assertStockConsistent, newOrder } from './order-fixtures.ts';

/** Real sessions that overlap. An "order" here takes the locks that placing an order will take. */
const h = await createHarness('delivery_concurrency');
after(() => h.close());
const admin = await setUpAdmin(h);
const adminId = (await admin.get('/me')).body.data.id as string;
const { config, addArea, addStatewide, addMethod, rate, saveRates, switchState } = deliveryFixtures(admin);
const writer = createDeliveryWriter(h.db);

async function served(state: string) {
  const [area, wide, method] = [await addArea(state), await addStatewide(state), await addMethod()];
  await saveRates(rate(area, method), rate(wide, method));
  await switchState(state);
  return { area, wide, method };
}
const keyIn = async (tx: Database, area: Area, method: Method) => {
  const terms = await lockDeliveryTerms(tx, area.id, method.id);
  return terms && deliveryTermsKey(terms);
};
const quote = (area: Area, method: Method) => h.db.transaction().execute((tx) => keyIn(tx, area, method));

/** Waits until another session is waiting for a lock, or fails: without a collision the test proves nothing. */
async function untilBlocked() {
  for (let i = 0; i < 300; i += 1) {
    const { rows } = await sql`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`.execute(h.db);
    if (rows.length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail('The two sessions never collided');
}
/** PostgreSQL's own count, so a deadlock hidden by a retry is still seen. */
const deadlocks = async () => (await sql<{ n: number }>`SELECT deadlocks AS n FROM pg_stat_database WHERE datname = current_database()`.execute(h.db)).rows[0]?.n;
const feeOf = (area: Area, method: Method) =>
  h.db.selectFrom('delivery_rates').selectAll().where('area_id', '=', area.id).where('method_id', '=', method.id).executeTakeFirstOrThrow();

test('a change of terms waits for an order that is being saved, and the next one sees it', async () => {
  const { area, wide, method } = await served('Lagos');
  const newFee = async () => {
    const { version } = await feeOf(area, method);
    return writer.saveRates(adminId, { rates: [{ areaId: area.id, methodId: method.id, feeKobo: version * 1000, minDays: 1, maxDays: 2, isActive: true, version }] });
  };
  const edits: [string, Area, () => Promise<unknown>][] = [
    ['fee', area, newFee],
    ['area text', area, async () => writer.updateArea(adminId, area.id, { covers: 'Fewer places', changesTerms: true, version: 1 })],
    ['method text', area, async () => writer.updateMethod(adminId, method.id, { description: 'Slower', changesTerms: true, version: 1 })],
    ['new named area beside a statewide one', wide, async () => writer.createArea(adminId, { state: 'Lagos', name: 'New', covers: 'New places', isStatewide: false, isActive: true })],
    ['state off', area, async () => writer.saveStates(adminId, { states: [{ state: 'Lagos', isActive: false, version: 2 }] })],
  ];
  for (const [what, chosen, edit] of edits) {
    const quoted = await quote(chosen, method);
    let editing: Promise<unknown> | undefined;
    let finished = false;
    await h.db.transaction().execute(async (tx) => {
      assert.equal(await keyIn(tx, chosen, method), quoted);
      editing = edit().then(() => (finished = true));
      await untilBlocked();
      assert.equal(finished, false, what);
      assert.equal(await keyIn(tx, chosen, method), quoted, `${what}: the terms hold until the order is saved`);
    });
    await editing;
    assert.notEqual(await quote(chosen, method), quoted, `${what}: the old quote no longer matches`);
  }
  assert.equal(await quote(area, method), null, 'the state is off');
});

test('an order waits for a change that is being saved, and then uses the new terms', async () => {
  const { area, wide, method } = await served('Oyo');
  const [first, wideBefore] = [await quote(area, method), await quote(wide, method)];
  let ordering: Promise<unknown[]> | undefined;
  await h.db.transaction().execute(async (tx) => {
    await sql`SELECT 1 FROM delivery_states WHERE state = 'Oyo' FOR UPDATE`.execute(tx);
    await sql`UPDATE delivery_areas SET covers = 'Other', terms_version = terms_version + 1 WHERE id = ${area.id}`.execute(tx);
    ordering = Promise.all([quote(area, method), quote(wide, method)]);
    await untilBlocked();
  });
  const [now, wideNow] = (await ordering) ?? [];
  assert.ok(now && now !== first);
  assert.ok(wideNow && wideNow !== wideBefore, '"anywhere else" changed with it');
});

test('orders do not wait for each other', async () => {
  const { area, method } = await served('Kano');
  await h.db.transaction().execute(async (one) => {
    await keyIn(one, area, method);
    const second = await Promise.race([quote(area, method), new Promise((resolve) => setTimeout(resolve, 3000, 'waited').unref())]);
    assert.notEqual(second, 'waited');
  });
});

test('of several administrators changing the same thing at once, one succeeds and the rest are told', async () => {
  const { area, method } = await served('Edo');
  const five = <T>(run: (n: number) => Promise<T>) => Promise.all(Array.from({ length: 5 }, (_, n) => run(n)));
  const statuses = async (run: (n: number) => Promise<{ status: number }>) => (await five(run)).map((r) => r.status).sort();
  const once = [200, 409, 409, 409, 409];

  assert.deepEqual(await statuses((n) => admin.put('/admin/delivery/rates', { rates: [rate(area, method, { feeKobo: 1000 + n, version: 1 })] })), once);
  assert.deepEqual(await statuses((n) => admin.patch(`/admin/delivery/areas/${area.id}`, { covers: `Places ${n}`, changesTerms: true, version: 1 })), once);
  assert.deepEqual(await statuses((n) => admin.patch(`/admin/delivery/methods/${method.id}`, { sortOrder: 50 + n, version: 1 })), once);
  assert.deepEqual(await statuses(() => admin.put('/admin/delivery/states', { states: [{ state: 'Edo', isActive: false, version: 2 }] })), once);
  assert.deepEqual(await statuses(() => admin.post('/admin/delivery/areas', { state: 'Imo', isStatewide: true })), [201, 409, 409, 409, 409]);
  assert.deepEqual(await statuses(() => admin.post('/admin/delivery/areas', { state: 'Imo', name: 'Same', covers: 'Same' })), [201, 409, 409, 409, 409]);
  assert.deepEqual(await statuses(() => admin.post('/admin/delivery/methods', { name: 'Same' })), [201, 409, 409, 409, 409]);
  // New fees, sent in opposite orders.
  const more = [await addMethod(), await addMethod(), await addMethod()];
  const list = more.map((m) => rate(area, m));
  assert.deepEqual(await statuses((n) => admin.put('/admin/delivery/rates', { rates: n % 2 ? list : list.toReversed() })), once);
  assert.equal((await config()).rates.filter((r) => r.areaId === area.id).length, 4);
});

test('two requests adding the same fees in opposite orders queue instead of blocking each other', async () => {
  const [area, one, two] = [await addArea('Ekiti'), await addMethod(), await addMethod()];
  const [low, high] = [one, two].sort((a, b) => (a.id < b.id ? -1 : 1)) as [Method, Method];
  const second = createDatabase({ DATABASE_URL: h.databaseUrl, DATABASE_POOL_MAX: 1 }, silentLogger);
  const before = await deadlocks();
  let adding: Promise<unknown> | undefined;
  await h.db.transaction().execute(async (tx) => {
    const add = (m: Method) =>
      tx.insertInto('delivery_rates').values({ area_id: area.id, method_id: m.id, fee_kobo: 1, min_days: 1, max_days: 1, updated_by: adminId }).execute();
    await add(low);
    const fee = (m: Method) => ({ areaId: area.id, methodId: m.id, feeKobo: 2, minDays: 1, maxDays: 1, isActive: true, version: null });
    adding = createDeliveryWriter(second).saveRates(adminId, { rates: [fee(high), fee(low)] }).then(() => 'saved', (err: unknown) => err);
    await untilBlocked();
    await add(high);
  });
  const outcome = await adding;
  assert.ok(outcome instanceof AppError && outcome.code === 'CONFLICT');
  await second.destroy();
  await new Promise((resolve) => setTimeout(resolve, 300)); // Sessions report their counts when they close.
  assert.equal(await deadlocks(), before, 'a retry must not hide a deadlock');
});

test('orders, cancellations and every kind of delivery change together: no deadlock, nothing lost', async () => {
  const { area, wide, method } = await served('Abia');
  const other = await served('Benue');
  const category = await createCategory(admin);
  const variants: string[] = [];
  for (let i = 0; i < 2; i += 1) variants.push((await createProduct(admin, category.id, { stockQty: 1000 })).variants[0].id);
  const busy = createDatabase({ DATABASE_URL: h.databaseUrl, DATABASE_POOL_MAX: 16 }, silentLogger);
  const before = await deadlocks();
  const edit = createDeliveryWriter(busy);
  const done: Record<string, number> = {};
  const attempt = async (what: string, run: () => Promise<unknown>) => {
    try {
      await run();
      done[what] = (done[what] ?? 0) + 1;
    } catch (err) {
      // Someone else was faster: the only failure allowed.
      if (!(err instanceof AppError && err.message.startsWith('This was changed while'))) throw err;
    }
  };
  const areaVersion = async (id: string) => (await busy.selectFrom('delivery_areas').select('version').where('id', '=', id).executeTakeFirstOrThrow()).version;
  const order = async (n: number) => {
    const details = await newOrder(busy, (n % 2 ? variants : variants.toReversed()).map((variantId) => [variantId, 1]));
    return runTransaction(busy, async (tx) => {
      const id = await placeOrder(tx, details);
      const chosen = [area, wide, other.area, other.wide][n % 4] ?? area;
      await lockDeliveryTerms(tx, chosen.id, n % 4 < 2 ? method.id : other.method.id);
      return id;
    });
  };
  const saveFees = async (n: number) => {
    const rows = await busy.selectFrom('delivery_rates').selectAll().where('area_id', 'in', [area.id, wide.id, other.area.id, other.wide.id]).execute();
    const rates = rows.map((r) => ({ areaId: r.area_id, methodId: r.method_id, feeKobo: 1000 + n, minDays: 1, maxDays: 9, isActive: true, version: r.version }));
    await edit.saveRates(adminId, { rates: n % 2 ? rates : rates.reverse() });
  };
  await Promise.all(Array.from({ length: 8 }, async (_, worker) => {
    for (let n = worker; n < 160; n += 8) {
      const target = n % 3 ? area : other.area;
      if (n % 8 < 3) await attempt('orders', async () => apply(busy, await order(n), 'cancelledByCustomer'));
      else if (n % 8 === 3) await attempt('fees', () => saveFees(n));
      else if (n % 8 === 4) await attempt('areas', async () => edit.updateArea(adminId, target.id, { covers: `Places ${n}`, changesTerms: true, version: await areaVersion(target.id) }));
      else if (n % 8 === 5) await attempt('statewide', async () => edit.updateArea(adminId, wide.id, { covers: `Rest ${n}`, changesTerms: true, version: await areaVersion(wide.id) }));
      else if (n % 8 === 6) await attempt('methods', async () => {
        const { version } = await busy.selectFrom('delivery_methods').select('version').where('id', '=', method.id).executeTakeFirstOrThrow();
        await edit.updateMethod(adminId, method.id, { description: `Text ${n}`, changesTerms: true, version });
      });
      else await attempt('states', async () => {
        const states = await busy.selectFrom('delivery_states').selectAll().where('state', 'in', ['Abia', 'Benue']).execute();
        await edit.saveStates(adminId, { states: states.map((s) => ({ state: s.state, isActive: !s.is_active, version: s.version })) });
      });
    }
  }));
  await busy.destroy();
  await new Promise((resolve) => setTimeout(resolve, 300)); // Sessions report their counts when they close.
  assert.equal(await deadlocks(), before, 'PostgreSQL reported a deadlock');
  assert.equal(done.orders, 60);
  for (const what of ['fees', 'areas', 'statewide', 'methods', 'states']) assert.ok((done[what] ?? 0) > 0, `${what}: ${JSON.stringify(done)}`);
  await assertStockConsistent(h.db);
  await assertHistoryComplete(h.db);
});
