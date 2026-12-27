import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { sql } from 'kysely';
import type { Database } from '../../src/db/pool.ts';
import { AppError } from '../../src/lib/errors.ts';
import { placeOrder, type OrderEvent } from '../../src/modules/orders/order-stock.ts';
import { createCategory, createProduct, setUpAdmin, tshirt } from './catalog-fixtures.ts';
import { createHarness } from './harness.ts';
import { apply, assertStockConsistent, place, setOrder, stock } from './order-fixtures.ts';

const h = await createHarness('order_stock');
after(() => h.close());
const { db } = h;
const admin = await setUpAdmin(h);
const adminId = (await admin.get('/me')).body.data.id as string;
const category = await createCategory(admin);

const variant = async (stockQty: number): Promise<string> => (await createProduct(admin, category.id, { stockQty })).variants[0].id;
const adjust = (id: string, body: object) => admin.post(`/admin/variants/${id}/stock-adjustments`, { reason: 'Stock count', ...body });
const movements = async (id: string) => (await admin.get(`/admin/inventory/movements?variantId=${id}&pageSize=100`)).body.data.items;
const kinds = async (id: string) => (await movements(id)).map((m: { kind: string }) => m.kind);
const orderNow = (id: string) => db.selectFrom('orders').select(['status', 'payment_status', 'cancel_reason']).where('id', '=', id).executeTakeFirstOrThrow();
const outOfStock = (err: unknown) => err instanceof AppError && err.code === 'OUT_OF_STOCK';
/** Everything about stock and orders, to prove that nothing changed. */
const snapshot = async () => (await sql<{ all: string }>`
  SELECT concat((SELECT json_agg(t ORDER BY id) FROM orders t), (SELECT json_agg(t ORDER BY id) FROM order_items t),
    (SELECT json_agg(t ORDER BY id) FROM stock_reservations t), (SELECT json_agg(t ORDER BY id) FROM inventory_movements t),
    (SELECT json_agg(t ORDER BY id) FROM product_variants t)) AS all`.execute(db)).rows[0]?.all;

test('an order that is paid and dispatched: reserved, kept, then gone', async () => {
  const id = await variant(10);
  const order = await place(db, { [id]: 3 });
  assert.equal(await stock(db, id), '10/3/7');
  assert.equal(await apply(db, order, 'paid'), true);
  assert.equal(await stock(db, id), '10/3/7', 'payment releases nothing');
  await setOrder(db, order, { status: 'processing' });
  assert.equal(await apply(db, order, 'dispatched', adminId), true);
  assert.equal(await stock(db, id), '7/0/7');

  const items = await movements(id);
  assert.deepEqual(
    items.map((m: Record<string, unknown>) => [m.kind, m.delta, m.qtyBefore, m.qtyAfter, m.reservedDelta, m.reservedBefore, m.reservedAfter, m.reason]),
    [
      ['sale', -3, 10, 7, -3, 3, 0, 'Order dispatched'],
      ['order_reserved', 0, 10, 10, 3, 0, 3, 'Order placed'],
      ['initial', 10, 0, 10, 0, 0, 0, 'Opening stock'],
    ],
  );
  assert.deepEqual(items.map((m: { actor: { id: string } | null }) => m.actor?.id ?? null), [adminId, null, adminId]);
});

test('cancelling or expiring an unpaid order returns its stock', async () => {
  for (const event of ['expired', 'cancelledByCustomer', 'cancelledByAdministrator'] as const) {
    const id = await variant(10);
    const order = await place(db, { [id]: 4 });
    assert.equal(await apply(db, order, event), true);
    assert.equal(await stock(db, id), '10/0/10', event);
    assert.deepEqual(await kinds(id), ['order_released', 'order_reserved', 'initial']);
  }
});

test('pay on delivery: accepted, then cancelled or dispatched', async () => {
  const id = await variant(10);
  const cancelled = await place(db, { [id]: 2 }, true);
  assert.equal(await apply(db, cancelled, 'paid'), false, 'an online payment does not apply');
  assert.equal(await apply(db, cancelled, 'acceptedForPayOnDelivery'), true);
  assert.equal(await stock(db, id), '10/2/8');
  assert.equal(await apply(db, cancelled, 'cancelledByAdministrator', adminId), true);
  assert.equal(await stock(db, id), '10/0/10');

  const sent = await place(db, { [id]: 2 }, true);
  await apply(db, sent, 'acceptedForPayOnDelivery');
  await setOrder(db, sent, { status: 'processing' });
  assert.equal(await apply(db, sent, 'dispatched', adminId), true);
  assert.equal(await stock(db, id), '8/0/8');
});

test('a refund before dispatch returns the stock only once the refund is confirmed', async () => {
  const id = await variant(10);
  const order = await place(db, { [id]: 3 });
  await apply(db, order, 'paid');
  assert.equal(await apply(db, order, 'cancelledAfterPayment', adminId), true);
  assert.equal(await stock(db, id), '10/3/7', 'refund due');
  await setOrder(db, order, { payment_status: 'refund_pending' });
  assert.equal(await stock(db, id), '10/3/7', 'refund pending');
  await setOrder(db, order, { payment_status: 'refund_due' });
  assert.equal(await stock(db, id), '10/3/7', 'refund failed');
  assert.equal(await apply(db, order, 'refunded'), true);
  assert.equal(await stock(db, id), '10/0/10');
  assert.equal(await apply(db, order, 'refunded'), false);
  assert.equal(await apply(db, order, 'reinstated'), false, 'a refunded order never comes back');

  const other = await place(db, { [id]: 3 });
  await apply(db, other, 'paid');
  assert.equal(await apply(db, other, 'refundedOnProviderWebsite'), true);
  assert.equal(await stock(db, id), '10/0/10');
});

test('a refund after dispatch does not put the goods back', async () => {
  for (const last of ['shipped', 'delivered'] as const) {
    const id = await variant(10);
    const order = await place(db, { [id]: 3 });
    await apply(db, order, 'paid');
    await setOrder(db, order, { status: 'processing' });
    await apply(db, order, 'dispatched', adminId);
    if (last === 'delivered') await setOrder(db, order, { status: last });
    assert.equal(await apply(db, order, 'refundedAfterDispatch'), true);
    assert.equal(await stock(db, id), '7/0/7', last);
    assert.deepEqual(await kinds(id), ['sale', 'order_reserved', 'initial']);
  }
});

test('a late payment reinstates an expired order only if its stock is still there', async () => {
  const [id, other] = [await variant(3), await variant(5)];
  const late = await place(db, { [id]: 3, [other]: 1 });
  await apply(db, late, 'expired');
  const buyer = await place(db, { [id]: 1 });

  const before = await snapshot();
  await assert.rejects(apply(db, late, 'reinstated'), outOfStock);
  assert.equal(await snapshot(), before, 'nothing changed, not even the item in stock');

  await setOrder(db, late, { payment_status: 'refund_due' });
  await apply(db, buyer, 'expired');
  assert.equal(await apply(db, late, 'reinstated'), true);
  assert.deepEqual([await stock(db, id), await stock(db, other)], ['3/3/0', '5/1/4']);
  assert.deepEqual(await orderNow(late), { status: 'confirmed', payment_status: 'paid', cancel_reason: null });

  const cancelled = await place(db, { [other]: 1 });
  await apply(db, cancelled, 'cancelledByCustomer');
  assert.equal(await apply(db, cancelled, 'reinstated'), false, 'the customer cancelled it');
});

test('events out of place or repeated change nothing', async () => {
  const id = await variant(10);
  const all: OrderEvent[] = [
    'paid', 'acceptedForPayOnDelivery', 'dispatched', 'expired', 'cancelledByCustomer', 'cancelledByAdministrator',
    'cancelledAfterPayment', 'refunded', 'refundedOnProviderWebsite', 'refundedAfterDispatch', 'reinstated',
  ];
  const order = await place(db, { [id]: 1 });
  const stages: [() => Promise<unknown>, OrderEvent[]][] = [
    [async () => {}, ['paid', 'expired', 'cancelledByCustomer', 'cancelledByAdministrator']],
    [() => apply(db, order, 'paid'), ['cancelledAfterPayment', 'refundedOnProviderWebsite']],
    [() => setOrder(db, order, { status: 'processing' }), ['dispatched', 'cancelledAfterPayment', 'refundedOnProviderWebsite']],
    [() => apply(db, order, 'dispatched', adminId), ['refundedAfterDispatch']],
    [() => apply(db, order, 'refundedAfterDispatch'), []],
  ];
  for (const [advance, accepted] of stages) {
    await advance();
    const before = await snapshot();
    for (const event of all.filter((e) => !accepted.includes(e))) assert.equal(await apply(db, order, event, adminId), false, event);
    assert.equal(await snapshot(), before);
  }
  await assert.rejects(apply(db, '00000000-0000-4000-8000-000000000000', 'paid'), /Order not found/);
});

test('an order is refused as a whole if any item is short, missing or listed twice', async () => {
  const [plenty, few] = [await variant(10), await variant(2)];
  const before = await snapshot();
  await assert.rejects(place(db, { [plenty]: 1, [few]: 3 }), outOfStock);
  await assert.rejects(place(db, { [plenty]: 1, '00000000-0000-4000-8000-000000000000': 1 }), /no longer available/);
  await assert.rejects(
    db.transaction().execute((tx) =>
      placeOrder(tx, { payOnDelivery: false, items: [{ variantId: plenty, quantity: 1 }, { variantId: plenty, quantity: 1 }] })),
    /no longer available/,
  );
  assert.equal(await snapshot(), before);
});

test('a failure halfway through any step leaves nothing behind', async () => {
  const items = { [await variant(10)]: 2, [await variant(10)]: 2 };
  await sql`CREATE FUNCTION fail_second() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF (SELECT count(*) FROM inventory_movements WHERE xmin = pg_current_xact_id()::xid) >= 1 THEN RAISE EXCEPTION 'simulated failure'; END IF; RETURN NEW; END $$`.execute(db);
  const failing = async (run: () => Promise<unknown>) => {
    const before = await snapshot();
    await sql`CREATE TRIGGER fail_second BEFORE INSERT ON inventory_movements FOR EACH ROW EXECUTE FUNCTION fail_second()`.execute(db);
    try {
      await assert.rejects(run(), /simulated failure/);
    } finally {
      await sql`DROP TRIGGER fail_second ON inventory_movements`.execute(db);
    }
    assert.equal(await snapshot(), before);
  };
  await failing(() => place(db, items));
  const order = await place(db, items);
  await failing(() => apply(db, order, 'expired'));
  await apply(db, order, 'expired');
  await failing(() => apply(db, order, 'reinstated'));
  await apply(db, order, 'reinstated');
  await failing(() => apply(db, order, 'refundedOnProviderWebsite'));
  await setOrder(db, order, { status: 'processing' });
  await failing(() => apply(db, order, 'dispatched', adminId));
});

test('many buyers at once: exactly the available units are sold, whatever order the items are in', async () => {
  const [a, b] = [await variant(8), await variant(20)];
  const results = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => place(db, i % 2 ? { [a]: 1, [b]: 1 } : { [b]: 1, [a]: 1 })));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 8);
  assert.ok(results.every((r) => r.status === 'fulfilled' || outOfStock(r.reason)));
  assert.deepEqual([await stock(db, a), await stock(db, b)], ['8/8/0', '20/8/12']);
});

test('buyers, administrators and cancellations at once never oversell', async () => {
  const id = await variant(20);
  const orders = await Promise.all(Array.from({ length: 5 }, () => place(db, { [id]: 1 })));
  await Promise.allSettled([
    ...orders.map((o) => apply(db, o, 'expired')),
    ...Array.from({ length: 20 }, () => place(db, { [id]: 1 })),
    ...Array.from({ length: 10 }, () => adjust(id, { mode: 'subtract', amount: 1 })),
  ]);
  const { rows } = await sql<{ n: number }>`
    SELECT count(*)::int AS n FROM stock_reservations WHERE variant_id = ${id} AND status = 'held'`.execute(db);
  const taken = (await kinds(id)).filter((k: string) => k === 'reduction').length;
  assert.equal(await stock(db, id), `${20 - taken}/${rows[0]?.n}/${20 - taken - (rows[0]?.n ?? 0)}`);
});

/** Makes both events wait for the order, so that they are applied in the given order. */
async function race(orderId: string, events: [OrderEvent, OrderEvent]): Promise<boolean[]> {
  const waiting = async (n: number) => {
    for (let i = 0; i < 400; i += 1) {
      const { rows } = await sql<{ n: number }>`
        SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`.execute(db);
      if (rows[0]?.n === n) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`${n} waiting sessions never appeared`);
  };
  const running: Promise<boolean>[] = [];
  await db.transaction().execute(async (tx: Database) => {
    await tx.selectFrom('orders').select('id').where('id', '=', orderId).forUpdate().execute();
    for (const [i, event] of events.entries()) {
      running.push(apply(db, orderId, event, adminId));
      await waiting(i + 1);
    }
  });
  return Promise.all(running);
}

test('competing events: the first wins and the second changes nothing', async () => {
  const cases: [OrderEvent, OrderEvent, string][] = [
    ['paid', 'expired', '10/3/7'],
    ['expired', 'paid', '10/0/10'],
    ['paid', 'cancelledByCustomer', '10/3/7'],
    ['cancelledByCustomer', 'paid', '10/0/10'],
    ['cancelledByCustomer', 'expired', '10/0/10'],
    ['paid', 'paid', '10/3/7'],
    ['expired', 'expired', '10/0/10'],
  ];
  for (const [first, second, expected] of cases) {
    const id = await variant(10);
    assert.deepEqual(await race(await place(db, { [id]: 3 }), [first, second]), [true, false], `${first}, ${second}`);
    assert.equal(await stock(db, id), expected, `${first}, ${second}`);
  }
  const afterPayment: [OrderEvent, OrderEvent, string][] = [
    ['dispatched', 'cancelledAfterPayment', '7/0/7'],
    ['cancelledAfterPayment', 'dispatched', '10/3/7'],
    ['dispatched', 'refundedOnProviderWebsite', '7/0/7'],
    ['dispatched', 'dispatched', '7/0/7'],
  ];
  for (const [first, second, expected] of afterPayment) {
    const id = await variant(10);
    const order = await place(db, { [id]: 3 });
    await apply(db, order, 'paid');
    await setOrder(db, order, { status: 'processing' });
    assert.deepEqual(await race(order, [first, second]), [true, false], `${first}, ${second}`);
    assert.equal(await stock(db, id), expected, `${first}, ${second}`);
  }
  for (const [first, second, expected] of [['reinstated', 'refunded', '10/3/7'], ['refunded', 'reinstated', '10/0/10']] as const) {
    const id = await variant(10);
    const order = await place(db, { [id]: 3 });
    await apply(db, order, 'expired');
    await setOrder(db, order, { payment_status: 'refund_due' });
    assert.deepEqual(await race(order, [first, second]), [true, false], `${first}, ${second}`);
    assert.equal(await stock(db, id), expected, `${first}, ${second}`);
  }
});

test('the same event many times at once is applied once', async () => {
  const id = await variant(10);
  const orders = await Promise.all(Array.from({ length: 4 }, () => place(db, { [id]: 2 })));
  const results = await Promise.all(orders.flatMap((o) => Array.from({ length: 6 }, () => apply(db, o, 'expired'))));
  assert.equal(results.filter(Boolean).length, 4);
  assert.equal(await stock(db, id), '10/0/10');
});

test('counts and adjustments change only what is on hand, and never reserved units', async () => {
  const id = await variant(10);
  const order = await place(db, { [id]: 3 });
  const counted = await adjust(id, { mode: 'set', amount: 9, expectedQty: 10 });
  assert.deepEqual(counted.body.data, { variantId: id, sku: counted.body.data.sku, qtyBefore: 10, qtyAfter: 9, stockQty: 6 });
  assert.equal(await stock(db, id), '9/3/6');

  const low = await adjust(id, { mode: 'set', amount: 2, expectedQty: 9 });
  assert.deepEqual([low.status, low.body.error.code], [409, 'CONFLICT']);
  assert.match(low.body.error.message, /^3 are reserved for orders/);
  const taken = await adjust(id, { mode: 'subtract', amount: 7 });
  assert.deepEqual([taken.status, taken.body.error.code], [409, 'OUT_OF_STOCK']);
  assert.equal(taken.body.error.message, 'Only 6 available: 9 in stock, 3 reserved for orders.');
  assert.equal((await adjust(id, { mode: 'set', amount: 12, expectedQty: 6 })).status, 409, 'compares what is on hand, not available');
  assert.equal(await stock(db, id), '9/3/6');

  assert.equal((await adjust(id, { mode: 'set', amount: 3, expectedQty: 9 })).status, 201);
  assert.equal(await stock(db, id), '3/3/0', 'all that is left is reserved');
  await apply(db, order, 'expired');
  assert.equal(await stock(db, id), '3/0/3');
});

test('the shop, the cart and the stock report show what is available', async () => {
  const product = await createProduct(admin, category.id, { stockQty: 6, lowStockThreshold: 3 });
  const id = product.variants[0].id as string;
  const [unpaid, paid] = [await place(db, { [id]: 1 }), await place(db, { [id]: 2 })];
  await apply(db, paid, 'paid');

  const report = async () => (await admin.get(`/admin/inventory?search=${product.sku}`)).body.data;
  const view = async () => {
    const [item] = (await report()).items;
    return [item.stockQty, item.onHandQty, item.reservedUnpaid, item.reservedToDispatch, item.stockStatus];
  };
  assert.deepEqual(await view(), [3, 6, 1, 2, 'low']);
  assert.equal((await h.client().get(`/products/${product.slug}`)).body.data.stockQty, 3);
  assert.equal((await admin.get(`/admin/products/${product.id}`)).body.data.variants[0].stockQty, 3);

  const guest = h.client();
  assert.equal((await guest.post('/cart/items', { variantId: id, quantity: 4 })).status, 409);
  assert.equal((await guest.post('/cart/items', { variantId: id, quantity: 3 })).body.data.items[0].stockQty, 3);
  const last = await place(db, { [id]: 3 });
  assert.deepEqual(await view(), [0, 6, 4, 2, 'out']);
  assert.equal((await guest.get('/cart')).body.data.items[0].status, 'out_of_stock');
  assert.equal((await h.client().get(`/products?inStockOnly=true&search=${encodeURIComponent(product.name)}`)).body.data.items.length, 0);

  for (const order of [unpaid, last]) await apply(db, order, 'expired');
  assert.deepEqual(await view(), [4, 6, 0, 2, 'ok']);
});

test('ordered variants and products are kept, and editing them does not touch stock', async () => {
  const product = await createProduct(admin, category.id, tshirt());
  const [first, ...rest] = product.variants as { id: string }[];
  assert.ok(first);
  const order = await place(db, { [first.id]: 2 });
  const res = await admin.put(`/admin/products/${product.id}/variants`, { options: product.options, variants: rest.map((v) => ({ id: v.id })) });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(await stock(db, first.id), '5/2/3', 'retired, not deleted');
  assert.equal((await admin.delete(`/admin/products/${product.id}`)).body.data.outcome, 'archived');
  await apply(db, order, 'expired');
  assert.equal(await stock(db, first.id), '5/0/5', 'stock still returns to a withdrawn product');
});

test('at the end, all stock agrees with its history and reservations', () => assertStockConsistent(db));
