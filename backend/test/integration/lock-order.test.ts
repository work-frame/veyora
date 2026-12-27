import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { sql } from 'kysely';
import pg from 'pg';
import { pino } from 'pino';
import { createApp } from '../../src/app.ts';
import { lockVariants } from '../../src/db/locks.ts';
import { createDatabase, type Database } from '../../src/db/pool.ts';
import { runTransaction } from '../../src/db/transaction.ts';
import { AppError } from '../../src/lib/errors.ts';
import { createCartService } from '../../src/modules/cart/cart.service.ts';
import type { addItemBody } from '../../src/modules/cart/cart.schemas.ts';
import { createProductBody, replaceVariantsBody, updateProductBody } from '../../src/modules/catalog/catalog.schemas.ts';
import { createProductWriter } from '../../src/modules/catalog/product-writer.ts';
import { adjustStock } from '../../src/modules/inventory/inventory.service.ts';
import { silentLogger, testEnv, testImages, withServer } from '../helpers.ts';
import { createCategory, createProduct, setUpAdmin, unique } from './catalog-fixtures.ts';
import { Client, createHarness } from './harness.ts';
import { apply, assertStockConsistent, place } from './order-fixtures.ts';

/**
 * Runs the real functions in two database sessions that are made to overlap.
 * The lock order they must follow is described in src/db/locks.ts.
 */
const h = await createHarness('lock_order');
after(() => h.close());
const admin = await setUpAdmin(h);
const category = await createCategory(admin);
const adminId = (await admin.get('/me')).body.data.id as string;

// The first session stops at its first change to a chosen table until the second one is waiting for a lock,
// and fails if that never happens: a test in which they do not collide proves nothing.
await sql`
  CREATE FUNCTION wait_for_second_session() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF current_setting('test.pause_on', true) = TG_TABLE_NAME THEN
      PERFORM set_config('test.pause_on', '', false);
      FOR i IN 1..150 LOOP
        PERFORM pg_sleep(0.02), pg_stat_clear_snapshot();
        IF EXISTS (SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database() AND application_name = 'second' AND wait_event_type = 'Lock') THEN RETURN NEW; END IF;
      END LOOP;
      RAISE EXCEPTION 'The two sessions never collided';
    END IF;
    RETURN NEW;
  END $$`.execute(h.db);
// After: the foreign key has locked the item's variant by then.
await sql`CREATE TRIGGER zz_wait AFTER INSERT ON cart_items FOR EACH ROW EXECUTE FUNCTION wait_for_second_session()`.execute(h.db);
// Before: the row is already locked, but others are not. When images are removed, PostgreSQL
// holds back "after" triggers until every variant has been updated, which would be too late.
await sql`CREATE TRIGGER zz_wait BEFORE UPDATE ON product_variants FOR EACH ROW EXECUTE FUNCTION wait_for_second_session()`.execute(h.db);

function connect(name: string, max: number, pauseOn = ''): Database {
  const url = new URL(h.databaseUrl);
  url.searchParams.set('application_name', name);
  url.searchParams.set('options', `-c test.pause_on=${pauseOn}`);
  return createDatabase({ DATABASE_URL: url.href, DATABASE_POOL_MAX: max }, silentLogger);
}

const isTrue = async (condition: ReturnType<typeof sql<boolean>>) =>
  (await sql<{ yes: boolean }>`SELECT ${condition} AS yes`.execute(h.db)).rows[0]?.yes === true;
const session = (name: string, condition: string) =>
  sql<boolean>`EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = ${name} AND ${sql.raw(condition)})`;

async function until(description: string, condition: ReturnType<typeof sql<boolean>>): Promise<void> {
  for (let i = 0; i < 250; i += 1) {
    if (await isTrue(condition)) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`Never happened: ${description}`);
}

/** PostgreSQL's own count, so a deadlock hidden by a retry is still seen. Sessions report it when they close. */
async function countDeadlocks(connections: Database[]): Promise<number> {
  await Promise.all(connections.map((c) => c.destroy()));
  await until('sessions closed', sql<boolean>`NOT ${session('first', 'true')} AND NOT ${session('second', 'true')}`);
  const { rows } = await sql<{ n: number }>`SELECT deadlocks AS n FROM pg_stat_database WHERE datname = current_database()`.execute(h.db);
  return rows[0]?.n ?? 0;
}

/** Starts `second` once `first` has stopped halfway. Both must succeed, without a deadlock. */
async function collide(pauseOn: string, first: (db: Database) => Promise<unknown>, second: (db: Database) => Promise<unknown>) {
  const before = await countDeadlocks([]);
  const one = connect('first', 1, pauseOn);
  const two = connect('second', 1);
  const running: Promise<unknown>[] = [];
  let deadlocks: number;
  try {
    running.push(first(one));
    await Promise.race([running[0], until('the first session stopped halfway', session('first', "wait_event = 'PgSleep'"))]);
    running.push(second(two));
  } finally {
    await Promise.allSettled(running);
    deadlocks = (await countDeadlocks([one, two])) - before;
  }
  await Promise.all(running);
  assert.equal(deadlocks, 0, 'PostgreSQL reported a deadlock');
}

/** A product with two sizes, each using its own image. Images are removed in the order they were added. */
async function twoVariants(firstImageBelongsTo: 'low' | 'high' = 'low') {
  const product = await createProduct(admin, category.id, {
    options: [{ name: 'Size', values: ['Small', 'Large'] }],
    variants: ['Small', 'Large'].map((Size) => ({ options: { Size }, priceKobo: 100_000, stockQty: 50 })),
    images: [{ url: 'https://images.example/1.jpg', alt: 'One' }, { url: 'https://images.example/2.jpg', alt: 'Two' }],
  });
  const [low, high] = (product.variants as { id: string }[]).map((v) => v.id).sort() as [string, string];
  const images = firstImageBelongsTo === 'low' ? [low, high] : [high, low];
  const res = await admin.put(`/admin/products/${product.id}/variants`, {
    options: product.options,
    variants: images.map((id, i) => ({ id, imageId: product.images[i].id })),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { id: product.id as string, options: product.options, low, high };
}
type TwoVariants = Awaited<ReturnType<typeof twoVariants>>;

/** A guest who added the items in the opposite order to their IDs, ready to merge into a new account. */
async function guestWith(variantIds: string[]) {
  const carts = createCartService(h.db, testImages);
  const userId = await h.createUser(`${unique('merger')}@example.test`);
  let token = '';
  for (const variantId of variantIds) {
    const change = await carts.add(token ? { guestToken: token } : null, { variantId, quantity: 1 } satisfies ReturnType<typeof addItemBody.parse>);
    token = change.guestCookie?.token ?? '';
  }
  return {
    merge: (db: Database) => createCartService(db, testImages).merge(userId, token),
    async assertMerged() {
      const items = await h.db.selectFrom('cart_items as i').innerJoin('carts as c', 'c.id', 'i.cart_id')
        .select(['i.variant_id', 'i.quantity']).where('c.user_id', '=', userId).orderBy('i.variant_id').execute();
      assert.deepEqual(items, variantIds.toSorted().map((variant_id) => ({ variant_id, quantity: 1 })));
      assert.equal(await carts.exists({ guestToken: token }), false);
    },
  };
}

const replaceVariants = (db: Database, p: TwoVariants, ids: string[]) =>
  createProductWriter(db, testImages).replaceVariants(
    p.id, replaceVariantsBody.parse({ options: p.options, variants: ids.map((id) => ({ id, priceKobo: 200_000 })) }), adminId);
const update = (db: Database, p: TwoVariants, body: object) =>
  createProductWriter(db, testImages).update(p.id, updateProductBody.parse(body));
const variantsOf = (p: TwoVariants) =>
  h.db.selectFrom('product_variants').selectAll().where('product_id', '=', p.id).orderBy('id').execute();

test('a merge that started first does not deadlock with replacing variants', async () => {
  const p = await twoVariants();
  const guest = await guestWith([p.high, p.low]);
  await collide('cart_items', guest.merge, (db) => replaceVariants(db, p, [p.low, p.high]));
  await guest.assertMerged();
  assert.deepEqual((await variantsOf(p)).map((v) => v.price_kobo), [200_000, 200_000]);
});

test('replacing variants that started first does not deadlock with a merge', async () => {
  const p = await twoVariants();
  const guest = await guestWith([p.high, p.low]);
  await collide('product_variants', (db) => replaceVariants(db, p, [p.high, p.low]), guest.merge);
  await guest.assertMerged();
  assert.deepEqual((await variantsOf(p)).map((v) => v.price_kobo), [200_000, 200_000]);
});

test('a merge that started first does not deadlock with removing images', async () => {
  const p = await twoVariants('low');
  const guest = await guestWith([p.high, p.low]);
  await collide('cart_items', guest.merge, (db) => update(db, p, { images: [] }));
  await guest.assertMerged();
  assert.deepEqual((await variantsOf(p)).map((v) => v.image_id), [null, null]);
});

test('removing images that started first does not deadlock with a merge', async () => {
  const p = await twoVariants('high');
  const guest = await guestWith([p.high, p.low]);
  await collide('product_variants', (db) => update(db, p, { images: [] }), guest.merge);
  await guest.assertMerged();
  assert.deepEqual((await variantsOf(p)).map((v) => v.image_id), [null, null]);
});

test('a merge does not deadlock with archiving a product or adjusting stock', async () => {
  const p = await twoVariants();
  const guest = await guestWith([p.high, p.low]);
  await collide('cart_items', guest.merge, (db) => createProductWriter(db, testImages).remove(p.id));
  await guest.assertMerged();

  const q = await twoVariants();
  const other = await guestWith([q.high, q.low]);
  await collide('cart_items', other.merge, (db) => adjustStock(db, q.low, adminId, { mode: 'add', amount: 5, reason: 'Restock' }));
  await other.assertMerged();
  assert.deepEqual((await variantsOf(q)).map((v) => v.on_hand_qty), [55, 50]);
});

test('many merges, edits and stock changes at once never deadlock', async () => {
  const products = await Promise.all([twoVariants('low'), twoVariants('high')]);
  const ids = products.flatMap((p) => [p.low, p.high]);
  const orders = [ids, ids.toReversed(), [ids[2], ids[1], ids[3], ids[0]] as string[], [ids[1], ids[3], ids[0], ids[2]] as string[]];
  const guests = await Promise.all(Array.from({ length: 24 }, (_, i) => guestWith(orders[i % 4] as string[])));
  const before = await countDeadlocks([]);
  const db = connect('first', 10);
  const results = await Promise.allSettled(guests.flatMap((guest, i) => {
    const p = products[i % 2] as TwoVariants;
    return [
      guest.merge(db),
      i % 3 === 0 ? update(db, p, { images: [{ url: `https://images.example/${i}.jpg`, alt: 'New' }] })
        : replaceVariants(db, p, i % 2 ? [p.low, p.high] : [p.high, p.low]),
      adjustStock(db, ids[i % 4] as string, adminId, { mode: 'add', amount: 1, reason: 'Restock' }),
    ];
  }));
  assert.equal((await countDeadlocks([db])) - before, 0, 'PostgreSQL reported a deadlock');
  assert.deepEqual(results.filter((r) => r.status === 'rejected'), []);
  for (const guest of guests) await guest.assertMerged();
  assert.deepEqual((await Promise.all(products.map(variantsOf))).flat().map((v) => v.on_hand_qty), [56, 56, 56, 56]);
});

test('placing an order does not deadlock with a merge, a product edit or another order', async () => {
  const p = await twoVariants();
  const guest = await guestWith([p.high, p.low]);
  await collide('cart_items', guest.merge, (db) => place(db, { [p.high]: 1, [p.low]: 1 }));
  await guest.assertMerged();
  await collide('product_variants', (db) => replaceVariants(db, p, [p.high, p.low]), (db) => place(db, { [p.high]: 1, [p.low]: 1 }));
  await collide('product_variants', (db) => place(db, { [p.high]: 1, [p.low]: 1 }), (db) => place(db, { [p.low]: 1, [p.high]: 1 }));
  assert.deepEqual((await variantsOf(p)).map((v) => [v.on_hand_qty, v.reserved_qty]), [[50, 4], [50, 4]]);
});

test('orders, payments, expiry, merges, edits and stock changes at once never deadlock', async () => {
  const products = await Promise.all([twoVariants('low'), twoVariants('high')]);
  const ids = products.flatMap((p) => [p.low, p.high]);
  const pick = (i: number) => (i % 2 ? ids : ids.toReversed());
  const items = (i: number) => Object.fromEntries(pick(i).map((id) => [id, 1]));
  const guests = await Promise.all(Array.from({ length: 12 }, (_, i) => guestWith(pick(i))));
  const orders = await Promise.all(Array.from({ length: 12 }, (_, i) => place(h.db, items(i))));
  const before = await countDeadlocks([]);
  const db = connect('first', 10);
  const results = await Promise.allSettled(guests.flatMap((guest, i) => {
    const p = products[i % 2] as TwoVariants;
    return [
      guest.merge(db),
      place(db, items(i)),
      apply(db, orders[i] as string, 'paid'),
      apply(db, orders[i] as string, 'expired'),
      replaceVariants(db, p, i % 3 ? [p.low, p.high] : [p.high, p.low]),
      adjustStock(db, ids[i % 4] as string, adminId, { mode: 'add', amount: 1, reason: 'Restock' }),
    ];
  }));
  assert.equal((await countDeadlocks([db])) - before, 0, 'PostgreSQL reported a deadlock');
  assert.deepEqual(results.filter((r) => r.status === 'rejected'), []);
  await assertStockConsistent(h.db);
});

test('a deadlock that happens anyway is counted, and retried once', async () => {
  const p = await twoVariants();
  const before = await countDeadlocks([]);
  const db = connect('first', 2);
  let attempts = 0;
  let holding = 0;
  let bothHoldOne = () => {};
  const ready = new Promise<void>((resolve) => { bothHoldOne = resolve; });
  // Deliberately breaks the lock order: each takes one variant, then wants the other's.
  const wrongOrder = (ids: string[]) =>
    runTransaction(db, async (tx) => {
      attempts += 1;
      await lockVariants(tx, { ids: ids.slice(0, 1) }, 'change');
      holding += 1;
      if (holding === 2) bothHoldOne();
      await ready;
      await lockVariants(tx, { ids: ids.slice(1) }, 'change');
      return 'done';
    });
  assert.deepEqual(await Promise.all([wrongOrder([p.low, p.high]), wrongOrder([p.high, p.low])]), ['done', 'done']);
  assert.equal(attempts, 3);
  assert.equal((await countDeadlocks([db])) - before, 1);
});

test('a second deadlock asks the user to try again; other errors are never retried', async () => {
  const failWith = async (code: string) => {
    let attempts = 0;
    const error = await runTransaction(h.db, async () => {
      attempts += 1;
      throw Object.assign(new Error('database error'), { code });
    }).catch((err: unknown) => err);
    return { attempts, error };
  };
  const deadlock = await failWith('40P01');
  assert.equal(deadlock.attempts, 2);
  assert.ok(deadlock.error instanceof AppError && deadlock.error.status === 409);
  const duplicate = await failWith('23505');
  assert.equal(duplicate.attempts, 1);
  assert.ok(!(duplicate.error instanceof AppError));
});

/**
 * A session that holds its locks for as long as the test wants, and is never the one PostgreSQL cancels.
 * Blockers can share a row with each other, but not with a session that wants to change it.
 */
async function blocker(name: string) {
  const client = new pg.Client({ connectionString: h.databaseUrl, application_name: name });
  await client.connect();
  await client.query(`SET deadlock_timeout = '30s'`);
  await client.query('BEGIN');
  return {
    lock: (id: string) => client.query('SELECT id FROM product_variants WHERE id = $1 FOR SHARE', [id]),
    commit: () => client.query('COMMIT'),
    close: () => client.end(),
  };
}

test('two real deadlocks in a row: the user is asked to try again, and PostgreSQL\'s error is logged', async () => {
  const p = await twoVariants();
  const logged: any[] = [];
  const logger = pino({ level: 'warn' }, { write: (line: string) => void logged.push(JSON.parse(line)) });
  const db = connect('second', 2);
  const app = createApp({ env: testEnv, logger, db, mailer: { send: async () => {} }, background: h.background, images: testImages });
  const before = await countDeadlocks([]);
  const [one, two] = [await blocker('blocker_one'), await blocker('blocker_two')];
  let reply: Awaited<ReturnType<Client['patch']>> | undefined;
  try {
    await withServer(app, async (baseUrl) => {
      const client = new Client(baseUrl);
      client.cookie = admin.cookie;
      // Both blockers lock in the wrong order: high, then low.
      await one.lock(p.high);
      await two.lock(p.high);
      const request = client.patch(`/admin/products/${p.id}`, { name: 'Never saved' });
      await until('the request held one variant and waited', session('second', "wait_event_type = 'Lock'"));
      await one.lock(p.low); // First deadlock: returns once the request has been cancelled.
      await until('the retry waited', session('second', "wait_event_type = 'Lock'"));
      await one.commit();
      await until('the retry waited again', session('second', "wait_event_type = 'Lock'"));
      await two.lock(p.low); // Second deadlock.
      reply = await request;
      await two.commit();
    });
  } finally {
    await Promise.all([one.close(), two.close()]);
  }
  assert.equal((await countDeadlocks([db])) - before, 2, 'one attempt and one retry');

  // The whole reply, so nothing about the database can be hiding in it.
  assert.equal(reply?.status, 409);
  assert.deepEqual(reply?.body, {
    ok: false,
    data: null,
    error: { code: 'CONFLICT', message: 'Someone else was changing the same items. Please try again.' },
  });
  assert.doesNotMatch(JSON.stringify([...(reply?.headers ?? [])]), /deadlock|40P01|product_variants/i);

  const errors = logged.filter((entry) => entry.err); // The usual line for the request itself has none.
  assert.equal(errors.length, 1);
  assert.equal(errors[0].err.code, '40P01');
  assert.equal(errors[0].err.message, 'deadlock detected');
  assert.match(errors[0].err.detail, /waits for/);
  assert.equal(errors[0].requestId, reply?.headers.get('x-request-id'));
  assert.notEqual((await h.db.selectFrom('products').select('name').where('id', '=', p.id).executeTakeFirstOrThrow()).name, 'Never saved');
});

test('the error after a failed retry carries PostgreSQL\'s own error; no other error is retried or changed', async () => {
  const attempt = async (errors: Error[]) => {
    let attempts = 0;
    const thrown = await runTransaction(h.db, async () => { throw errors[attempts++]; }).catch((err: unknown) => err);
    return { attempts, thrown };
  };
  const databaseError = (code: string) => Object.assign(new Error(`database error ${code}`), { code });
  const [first, second] = [databaseError('40P01'), databaseError('40P01')];
  const exhausted = await attempt([first, second]);
  assert.equal(exhausted.attempts, 2);
  assert.ok(exhausted.thrown instanceof AppError);
  assert.equal(exhausted.thrown.cause, second);

  for (const code of ['40001', '55P03', '57014', '23505', '08006']) {
    const error = databaseError(code);
    assert.deepEqual(await attempt([error]), { attempts: 1, thrown: error });
    const afterDeadlock = await attempt([databaseError('40P01'), error]);
    assert.equal(afterDeadlock.attempts, 2);
    assert.equal(afterDeadlock.thrown, error);
  }
});

test('two new products competing for the same SKUs: one is saved, the other is told, whatever the order', async () => {
  for (const { order, expectedDeadlocks } of [
    // The lock order cannot prevent this one: a SKU that is not saved yet has no row to lock.
    { order: 'opposite', expectedDeadlocks: 1 },
    { order: 'same', expectedDeadlocks: 0 },
  ]) {
    const skus = [unique('SKU'), unique('SKU')];
    const name = unique('Competitor');
    const create = (db: Database, list: string[]) =>
      createProductWriter(db, testImages).create(createProductBody.parse({
        name, slug: unique('competitor'), categoryId: category.id, options: [{ name: 'Size', values: ['Small', 'Large'] }],
        variants: list.map((sku, i) => ({ sku, options: { Size: i ? 'Large' : 'Small' }, priceKobo: 100_000, stockQty: 3 })),
      }), adminId);
    const before = await countDeadlocks([]);
    const [one, two] = [connect('first', 1, 'product_variants'), connect('second', 1)];
    const first = create(one, skus);
    first.catch(() => {});
    await until('the first product was half saved', session('first', "wait_event = 'PgSleep'"));
    const results = await Promise.allSettled([first, create(two, order === 'same' ? skus : skus.toReversed())]);
    assert.equal((await countDeadlocks([one, two])) - before, expectedDeadlocks, order);

    const refused = results.filter((r) => r.status === 'rejected').map((r) => r.reason);
    assert.equal(refused.length, 1, order);
    assert.ok(refused[0] instanceof AppError && refused[0].status === 409);
    assert.deepEqual(refused[0].fieldErrors, { sku: 'Another product or variant already uses this SKU.' });
    // One whole product, with its opening stock recorded once; nothing of the other.
    const saved = await h.db.selectFrom('products as p').innerJoin('product_variants as v', 'v.product_id', 'p.id')
      .innerJoin('inventory_movements as m', 'm.variant_id', 'v.id')
      .select(['v.sku', 'v.on_hand_qty', 'm.delta']).where('p.name', '=', name).orderBy('v.sku').execute();
    assert.deepEqual(saved, skus.toSorted().map((sku) => ({ sku, on_hand_qty: 3, delta: 3 })));
    assert.equal((await h.db.selectFrom('products').select('id').where('name', '=', name).execute()).length, 1);
  }
});
