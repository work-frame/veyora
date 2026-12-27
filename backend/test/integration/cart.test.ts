import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { sql } from 'kysely';
import { NEW_GUEST_CART_LIMIT } from '../../src/modules/cart/cart.routes.ts';
import { cartResponse, type CartResponse } from '../../src/modules/cart/cart.schemas.ts';
import { purgeExpiredCarts } from '../../src/modules/cart/cart.service.ts';
import { hashToken } from '../../src/modules/auth/tokens.ts';
import { createCategory, createProduct, setUpAdmin, tshirt, unique } from './catalog-fixtures.ts';
import { createHarness, type Client, type Reply } from './harness.ts';

const h = await createHarness('cart');
after(() => h.close());
const admin = await setUpAdmin(h);
const category = await createCategory(admin);

const newCustomer = async () => {
  const email = `${unique('shopper')}@example.test`;
  await h.createUser(email);
  return { email, client: await h.signIn(email) };
};
const simpleVariant = async (stockQty = 10, extra: object = {}): Promise<string> =>
  (await createProduct(admin, category.id, { stockQty, ...extra })).variants[0].id;
const add = (client: Client, variantId: string, quantity = 1, key?: string) =>
  client.request('POST', '/cart/items', { variantId, quantity }, key ? { 'idempotency-key': key } : {});
const cartOf = async (client: Client): Promise<CartResponse> => cartResponse.parse((await client.get('/cart')).body.data);
const quantities = (cart: CartResponse) => Object.fromEntries(cart.items.map((i) => [i.variantId, i.quantity]));
const guestToken = (client: Client) => /veyora_cart=([\w-]{43})/.exec(client.cookie ?? '')?.[1] ?? '';
const setStock = async (variantId: string, amount: number) => {
  const { on_hand_qty: expectedQty } = await h.db.selectFrom('product_variants').select('on_hand_qty').where('id', '=', variantId).executeTakeFirstOrThrow();
  const res = await admin.post(`/admin/variants/${variantId}/stock-adjustments`, { mode: 'set', amount, expectedQty, reason: 'Test' });
  assert.equal(res.status, 201);
};
const productOf = async (variantId: string) =>
  (await h.db.selectFrom('product_variants').select('product_id').where('id', '=', variantId).executeTakeFirstOrThrow()).product_id;
const cartCount = async () => (await sql<{ n: number }>`SELECT count(*) AS n FROM carts`.execute(h.db)).rows[0]?.n;
const statuses = (replies: Reply[]) => replies.map((r) => r.status).sort();

test('browsing leaves nothing behind; the first item creates a guest cart', async () => {
  const guest = h.client();
  const before = await cartCount();
  assert.deepEqual(await cartOf(guest), { items: [], itemCount: 0, subtotalKobo: 0, hasUnavailableItems: false, canMergeGuestCart: false });
  assert.equal(guest.cookie, undefined);
  assert.equal(await cartCount(), before);

  const variantId = await simpleVariant(10, { priceKobo: 150_050 });
  const res = await add(guest, variantId, 3);
  assert.equal(res.status, 201);
  const cookie = res.headers.getSetCookie().join();
  assert.match(cookie, /^veyora_cart=[\w-]{43}; Path=\/; Expires=.*; HttpOnly; SameSite=Lax$/);
  const cart = await cartOf(guest);
  assert.deepEqual(cart, res.body.data);
  assert.deepEqual([cart.itemCount, cart.subtotalKobo, cart.items[0]?.lineTotalKobo], [3, 450_150, 450_150]);

  const token = guestToken(guest);
  const stored = await h.db.selectFrom('carts').selectAll().where('guest_token_hash', '=', hashToken(token)).executeTakeFirstOrThrow();
  assert.ok(!JSON.stringify(stored).includes(token), 'only the hash is stored');
  const days = ((stored.expires_at?.getTime() ?? 0) - Date.now()) / 86_400_000;
  assert.ok(days > 29.9 && days <= 30);
});

test('an account has one cart, shared by its devices and kept after signing out', async () => {
  const { email, client: phone } = await newCustomer();
  const variantId = await simpleVariant();
  const res = await add(phone, variantId, 2);
  assert.equal(res.status, 201);
  assert.deepEqual(res.headers.getSetCookie(), [], 'no guest cookie for an account');
  const laptop = await h.signIn(email);
  assert.deepEqual(quantities(await cartOf(laptop)), { [variantId]: 2 });

  await phone.post('/auth/logout');
  assert.deepEqual((await cartOf(phone)).items, [], 'the next person on this device sees nothing');
  assert.deepEqual(quantities(await cartOf(await h.signIn(email))), { [variantId]: 2 });
});

test('sizes and colours are separate items with their own price, SKU and image', async () => {
  const shirt = tshirt({ images: [{ url: 'https://images.example/main.jpg', alt: 'Main' }, { url: 'https://images.example/white.jpg', alt: 'White' }] });
  const product = await createProduct(admin, category.id, shirt);
  const [smallBlack, , , smallWhite] = product.variants;
  await admin.put(`/admin/products/${product.id}/variants`, {
    options: product.options,
    variants: product.variants.map((v: { id: string }) => (v.id === smallWhite.id ? { id: v.id, priceKobo: 1_250_000, imageId: product.images[1].id } : { id: v.id })),
  });
  const guest = h.client();
  await add(guest, smallBlack.id);
  await add(guest, smallWhite.id, 2);
  const cart = await cartOf(guest);
  assert.deepEqual(cart.items.map((i) => [i.options, i.sku, i.unitPriceKobo, i.imageUrl, i.quantity]), [
    [{ Size: 'Small', Colour: 'Black' }, smallBlack.sku, 1_100_000, 'https://images.example/main.jpg', 1],
    [{ Size: 'Small', Colour: 'White' }, smallWhite.sku, 1_250_000, 'https://images.example/white.jpg', 2],
  ]);
  assert.equal(cart.subtotalKobo, 3_600_000);
  assert.equal(cart.items[0]?.productId, product.id);
  assert.equal((await add(guest, product.id)).status, 404, 'a product ID is not a variant ID');
});

test('adding the same variant again increases one line', async () => {
  const guest = h.client();
  const variantId = await simpleVariant();
  await add(guest, variantId, 2);
  const cart = (await add(guest, variantId, 3)).body.data;
  assert.deepEqual([cart.items.length, cart.itemCount], [1, 5]);
  const { id } = await h.db.selectFrom('carts').select('id').where('guest_token_hash', '=', hashToken(guestToken(guest))).executeTakeFirstOrThrow();
  await assert.rejects(
    h.db.insertInto('cart_items').values({ cart_id: id, variant_id: variantId, quantity: 1, price_when_added_kobo: 1 }).execute(),
    /cart_items_pkey/,
    'the database refuses a second row too',
  );
});

test('quantities can be set, and items removed or cleared, repeatedly', async () => {
  const guest = h.client();
  const [a, b] = [await simpleVariant(), await simpleVariant()];
  await add(guest, a);
  await add(guest, b);
  for (let i = 0; i < 2; i += 1) {
    assert.deepEqual(quantities((await guest.patch(`/cart/items/${a}`, { quantity: 7 })).body.data), { [a]: 7, [b]: 1 });
  }
  for (let i = 0; i < 2; i += 1) {
    const res = await guest.delete(`/cart/items/${a}`);
    assert.deepEqual([res.status, quantities(res.body.data)], [200, { [b]: 1 }]);
  }
  assert.equal((await guest.patch(`/cart/items/${a}`, { quantity: 1 })).status, 404);
  for (let i = 0; i < 2; i += 1) {
    const res = await guest.delete('/cart');
    assert.deepEqual([res.status, res.body.data.items], [200, []]);
  }
  const stranger = h.client();
  assert.equal((await stranger.delete('/cart')).status, 200);
  assert.equal((await stranger.patch(`/cart/items/${a}`, { quantity: 1 })).status, 404);
  assert.equal(stranger.cookie, undefined);
});

test('invalid requests are refused, including anything the browser says about price', async () => {
  const guest = h.client();
  const variantId = await simpleVariant();
  await add(guest, variantId);
  for (const quantity of [0, -1, 1.5, '2', null, 1000]) {
    assert.equal((await guest.post('/cart/items', { variantId, quantity })).status, 400, `add ${quantity}`);
    assert.equal((await guest.patch(`/cart/items/${variantId}`, { quantity })).status, 400, `set ${quantity}`);
  }
  for (const extra of [{ priceKobo: 1 }, { unitPriceKobo: 1 }, { cartId: variantId }, { name: 'Free' }, { stockQty: 999 }]) {
    assert.equal((await guest.post('/cart/items', { variantId, ...extra })).status, 400, JSON.stringify(extra));
  }
  assert.equal((await guest.post('/cart/items', { variantId: 'nope' })).status, 400);
  assert.equal((await guest.patch('/cart/items/nope', { quantity: 1 })).status, 404);
  assert.equal((await guest.request('POST', '/cart/items', { variantId }, { origin: 'https://evil.example' })).status, 403);
  assert.deepEqual(quantities(await cartOf(guest)), { [variantId]: 1 });
});

test('stock limits every change, is never reserved, and shortages are reported', async () => {
  const [first, second] = [h.client(), h.client()];
  const variantId = await simpleVariant(5);
  assert.equal((await add(first, variantId, 6)).body.error.code, 'OUT_OF_STOCK');
  await add(first, variantId, 4);
  const tooMany = await add(first, variantId, 2);
  assert.equal(tooMany.status, 409);
  assert.match(tooMany.body.error.message, /Only 5 available in stock\. You already have 4/);
  assert.equal((await first.patch(`/cart/items/${variantId}`, { quantity: 6 })).status, 409);
  assert.equal((await add(second, variantId, 5)).status, 201, 'the first cart did not reserve anything');

  const other = await simpleVariant(5, { priceKobo: 1_000 });
  await add(first, other);
  await setStock(variantId, 2);
  let cart = await cartOf(first);
  assert.deepEqual([cart.items[0]?.status, cart.items[0]?.stockQty, cart.items[0]?.quantity], ['insufficient_stock', 2, 4]);
  assert.deepEqual([cart.subtotalKobo, cart.hasUnavailableItems], [1_000, true], 'only what can be bought is totalled');
  assert.equal((await first.patch(`/cart/items/${variantId}`, { quantity: 3 })).status, 409);
  assert.equal((await first.patch(`/cart/items/${variantId}`, { quantity: 2 })).body.data.hasUnavailableItems, false);

  await setStock(variantId, 0);
  cart = await cartOf(first);
  assert.equal(cart.items[0]?.status, 'out_of_stock');
  assert.equal((await add(h.client(), variantId)).status, 409);
});

test('archived, draft and inactive items stay visible as unavailable, without their price or stock', async () => {
  const guest = h.client();
  const archived = await simpleVariant();
  const shirt = await createProduct(admin, category.id, tshirt());
  const [kept, retired] = shirt.variants;
  for (const id of [archived, kept.id, retired.id]) await add(guest, id);
  await admin.delete(`/admin/products/${await productOf(archived)}`);
  await admin.put(`/admin/products/${shirt.id}/variants`, { options: shirt.options, variants: [{ id: kept.id }] });

  const cart = await cartOf(guest);
  assert.deepEqual(cart.items.map((i) => i.status), ['unavailable', 'available', 'unavailable']);
  const { unitPriceKobo, compareAtPriceKobo, lineTotalKobo, stockQty, priceChanged } = cart.items[0]!;
  assert.deepEqual([unitPriceKobo, compareAtPriceKobo, lineTotalKobo, stockQty, priceChanged], [null, null, null, 0, false]);
  assert.equal(cart.subtotalKobo, 1_100_000);
  assert.equal((await add(guest, archived)).status, 404);
  assert.equal((await guest.patch(`/cart/items/${archived}`, { quantity: 2 })).status, 409);
  assert.equal((await guest.delete(`/cart/items/${archived}`)).body.data.items.length, 2);

  await admin.patch(`/admin/products/${shirt.id}`, { status: 'draft' });
  assert.deepEqual((await cartOf(guest)).items.map((i) => i.status), ['unavailable', 'unavailable']);
  await admin.patch(`/admin/products/${shirt.id}`, { status: 'active' });
  assert.equal((await cartOf(guest)).items[0]?.status, 'available', 'and return if the product does');
});

test('if a variant is deleted, its cart rows go too and the cart still works', async () => {
  const guest = h.client();
  const [doomed, kept] = [await simpleVariant(0), await simpleVariant()];
  await add(guest, kept);
  const { id } = await h.db.selectFrom('carts').select('id').where('guest_token_hash', '=', hashToken(guestToken(guest))).executeTakeFirstOrThrow();
  await h.db.insertInto('cart_items').values({ cart_id: id, variant_id: doomed, quantity: 1, price_when_added_kobo: 1 }).execute();
  assert.equal((await admin.delete(`/admin/products/${await productOf(doomed)}`)).body.data.outcome, 'deleted');
  assert.deepEqual(quantities(await cartOf(guest)), { [kept]: 1 });
});

test('the current price is always used, and a change is pointed out until the item is removed', async () => {
  const guest = h.client();
  const variantId = await simpleVariant(10, { priceKobo: 100_000 });
  await add(guest, variantId, 2);
  await admin.patch(`/admin/products/${await productOf(variantId)}`, { priceKobo: 130_000 });
  const expected = { unitPriceKobo: 130_000, lineTotalKobo: 260_000, priceChanged: true, priceWhenAddedKobo: 100_000 };
  const pick = (cart: CartResponse) => {
    const { unitPriceKobo, lineTotalKobo, priceChanged, priceWhenAddedKobo } = cart.items[0]!;
    return { unitPriceKobo, lineTotalKobo, priceChanged, priceWhenAddedKobo };
  };
  const cart = await cartOf(guest);
  assert.deepEqual([pick(cart), cart.subtotalKobo], [expected, 260_000]);
  const updated = (await guest.patch(`/cart/items/${variantId}`, { quantity: 1 })).body.data;
  assert.equal(updated.items[0].priceChanged, true, 'a change is not hidden by the next click');
  await guest.delete(`/cart/items/${variantId}`);
  assert.equal((await add(guest, variantId)).body.data.items[0].priceChanged, false);
});

test('an expired guest cart is gone at once, and its token is never reused', async () => {
  const guest = h.client();
  const variantId = await simpleVariant();
  await add(guest, variantId, 2);
  const token = guestToken(guest);
  const expire = () => h.db.updateTable('carts').set({ expires_at: new Date(Date.now() - 1000) }).where('guest_token_hash', '=', hashToken(token)).execute();
  await expire();
  const saved = guest.cookie;
  assert.equal((await guest.patch(`/cart/items/${variantId}`, { quantity: 1 })).status, 404);
  assert.deepEqual((await cartOf(guest)).items, []);
  assert.equal(guest.cookie, undefined, 'the dead cookie is cleared');

  guest.cookie = saved;
  assert.equal((await add(guest, variantId)).body.data.itemCount, 1, 'a fresh cart');
  assert.notEqual(guestToken(guest), token);

  const { email } = await newCustomer();
  const late = await h.signIn(email);
  late.cookie = `${late.cookie}; veyora_cart=${token}`;
  assert.deepEqual((await late.post('/cart/merge')).body.data.cart.items, [], 'nor can it be merged');

  const { client: owner } = await newCustomer();
  await add(owner, variantId);
  await sql`UPDATE cart_add_requests SET created_at = now() - interval '2 days'`.execute(h.db);
  const before = Number(await cartCount());
  await purgeExpiredCarts(h.db);
  assert.equal(await cartCount(), before - 1, 'only the expired cart is deleted');
  assert.deepEqual(quantities(await cartOf(owner)), { [variantId]: 1 });
});

test('using a guest cart renews it', async () => {
  const guest = h.client();
  const variantId = await simpleVariant();
  await add(guest, variantId);
  const mine = h.db.updateTable('carts').where('guest_token_hash', '=', hashToken(guestToken(guest)));
  await mine.set({ expires_at: new Date(Date.now() + 60_000) }).execute();
  const res = await guest.patch(`/cart/items/${variantId}`, { quantity: 2 });
  assert.match(res.headers.getSetCookie().join(), /veyora_cart=/);
  const row = await h.db.selectFrom('carts').select('expires_at').where('guest_token_hash', '=', hashToken(guestToken(guest))).executeTakeFirstOrThrow();
  assert.ok((row.expires_at?.getTime() ?? 0) > Date.now() + 29 * 86_400_000);
});

test('nobody can read or change someone else\'s cart', async () => {
  const [{ client: alice }, { client: bola }] = [await newCustomer(), await newCustomer()];
  const guest = h.client();
  const [a, b, g] = [await simpleVariant(), await simpleVariant(), await simpleVariant()];
  await add(alice, a, 3);
  await add(bola, b);
  await add(guest, g);
  const { id: aliceCart } = await h.db.selectFrom('cart_items').innerJoin('carts', 'carts.id', 'cart_items.cart_id').select('carts.id').where('variant_id', '=', a).executeTakeFirstOrThrow();
  assert.ok(!JSON.stringify((await alice.get('/cart')).body).includes(aliceCart), 'cart IDs are never revealed');

  for (const intruder of [bola, guest, h.client()]) {
    assert.equal((await intruder.patch(`/cart/items/${a}`, { quantity: 1 })).status, 404);
    await intruder.delete(`/cart/items/${a}`);
    assert.equal((await intruder.get(`/cart/${aliceCart}`)).status, 404);
    assert.equal((await intruder.get(`/cart?cartId=${aliceCart}`)).body.data.items.some((i: { id: string }) => i.id === a), false);
  }
  await bola.delete('/cart');

  // A made-up token, or the stored hash itself, opens nothing.
  const { guest_token_hash } = await h.db.selectFrom('carts').select('guest_token_hash').where('guest_token_hash', '=', hashToken(guestToken(guest))).executeTakeFirstOrThrow();
  for (const forged of ['A'.repeat(43), guest_token_hash?.toString('base64url') ?? '']) {
    const forger = h.client();
    forger.cookie = `veyora_cart=${forged}`;
    assert.deepEqual((await cartOf(forger)).items, []);
    forger.cookie = `veyora_cart=${forged}`;
    await add(forger, b);
    assert.notEqual(guestToken(forger), forged, 'an attacker cannot choose the token');
  }
  assert.deepEqual(quantities(await cartOf(alice)), { [a]: 3 });
  assert.deepEqual(quantities(await cartOf(guest)), { [g]: 1 });
});

/** A guest with items who then signs in on the same browser. */
async function guestThenSignIn(items: [string, number][], email: string): Promise<Client> {
  const client = h.client();
  for (const [variantId, quantity] of items) assert.equal((await add(client, variantId, quantity)).status, 201);
  const signedIn = await h.signIn(email);
  client.cookie = [client.cookie, signedIn.cookie].filter(Boolean).join('; ');
  return client;
}

test('merging moves guest items, adds matching quantities, and ends the guest cart', async () => {
  const { email, client: earlier } = await newCustomer();
  const [both, onlyAccount, onlyGuest] = [await simpleVariant(), await simpleVariant(), await simpleVariant()];
  await add(earlier, both, 2);
  await add(earlier, onlyAccount, 1);
  const client = await guestThenSignIn([[both, 3], [onlyGuest, 4]], email);
  const token = guestToken(client);

  const before = await cartOf(client);
  assert.deepEqual(quantities(before), { [both]: 2, [onlyAccount]: 1 }, 'signing in shows the account cart');
  assert.equal(before.canMergeGuestCart, true);

  const res = await client.post('/cart/merge');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data.adjustments, []);
  assert.deepEqual(quantities(res.body.data.cart), { [both]: 5, [onlyAccount]: 1, [onlyGuest]: 4 });
  assert.equal(guestToken(client), '', 'the guest cookie is removed');
  assert.equal((await cartOf(client)).canMergeGuestCart, false);

  assert.deepEqual(quantities((await client.post('/cart/merge')).body.data.cart), { [both]: 5, [onlyAccount]: 1, [onlyGuest]: 4 }, 'repeating changes nothing');
  const { client: thief } = await newCustomer();
  thief.cookie = `${thief.cookie}; veyora_cart=${token}`;
  assert.deepEqual((await thief.post('/cart/merge')).body.data.cart.items, [], 'the old token is worthless to anyone else');
});

test('merging needs a signed-in customer, and only their own cookie counts', async () => {
  const guest = h.client();
  const variantId = await simpleVariant();
  await add(guest, variantId);
  assert.equal((await guest.post('/cart/merge')).status, 401);
  const { client: customer } = await newCustomer();
  await customer.request('POST', '/cart/merge', { token: guestToken(guest), guestToken: guestToken(guest) });
  assert.deepEqual((await cartOf(customer)).items, []);
  assert.deepEqual(quantities(await cartOf(guest)), { [variantId]: 1 });
});

test('merging into an account with no cart works, also right after registering', async () => {
  const variantId = await simpleVariant();
  const client = h.client();
  await add(client, variantId, 2);
  const email = 'newcomer@example.test';
  await client.post('/auth/register', { fullName: 'New Comer', email, password: 'a new long password', acceptTerms: true });
  const confirmed = await client.post('/auth/register/confirm', { token: await h.tokenFor(email), password: 'a new long password' });
  assert.equal(confirmed.status, 201);
  assert.deepEqual(quantities((await client.post('/cart/merge')).body.data.cart), { [variantId]: 2 });
});

test('merging never exceeds stock, and reports everything it could not keep', async () => {
  const { email, client: earlier } = await newCustomer();
  const [limited, soldOut, archived, overAlready, hugeStock] = [await simpleVariant(5), await simpleVariant(5), await simpleVariant(), await simpleVariant(9), await simpleVariant(5000)];
  await add(earlier, limited, 3);
  await add(earlier, soldOut, 1);
  await add(earlier, overAlready, 8);
  await add(earlier, hugeStock, 900);
  const client = await guestThenSignIn([[limited, 4], [soldOut, 2], [archived, 1], [overAlready, 1], [hugeStock, 200]], email);
  await setStock(soldOut, 0);
  await setStock(overAlready, 6);
  await admin.delete(`/admin/products/${await productOf(archived)}`);

  const { cart, adjustments } = (await client.post('/cart/merge')).body.data;
  assert.deepEqual(quantities(cart), { [limited]: 5, [soldOut]: 1, [overAlready]: 6, [hugeStock]: 999 });
  assert.deepEqual(
    adjustments.map((a: Record<string, unknown>) => [a.variantId, a.reason, a.requestedQuantity, a.quantity]),
    [[limited, 'limited_stock', 7, 5], [soldOut, 'out_of_stock', 3, 1], [archived, 'unavailable', 1, 0], [overAlready, 'limited_stock', 9, 6], [hugeStock, 'quantity_limit', 1100, 999]],
  );
});

test('a cart holds 50 different items, when adding and when merging', async () => {
  const { email, client: earlier } = await newCustomer();
  const values = Array.from({ length: 52 }, (_, i) => `S${i}`);
  const product = await createProduct(admin, category.id, {
    options: [{ name: 'Shade', values: values.slice(0, 50) }],
    variants: values.slice(0, 50).map((Shade) => ({ options: { Shade }, priceKobo: 100_000_000_000, stockQty: 999 })),
  });
  await add(earlier, product.variants[0].id);
  await h.db
    .insertInto('cart_items')
    .columns(['cart_id', 'variant_id', 'quantity', 'price_when_added_kobo'])
    .expression((eb) =>
      eb
        .selectFrom('cart_items as i')
        .innerJoin('product_variants as v', (join) => join.on('v.product_id', '=', product.id).onRef('v.id', '<>', 'i.variant_id'))
        .select(['i.cart_id', 'v.id', sql<number>`999`.as('quantity'), 'v.price_kobo'])
        .where('i.variant_id', '=', product.variants[0].id),
    )
    .execute();
  await earlier.patch(`/cart/items/${product.variants[0].id}`, { quantity: 999 });
  const full = await cartOf(earlier);
  assert.equal(full.items.length, 50);
  assert.equal(full.subtotalKobo, 100_000_000_000 * 999 * 50);
  assert.ok(Number.isSafeInteger(full.subtotalKobo), 'the largest possible total is still exact');

  const extra = await simpleVariant();
  assert.equal((await add(earlier, extra)).status, 409);
  const { adjustments, cart } = (await (await guestThenSignIn([[extra, 1]], email)).post('/cart/merge')).body.data;
  assert.deepEqual([adjustments[0].reason, cart.items.length], ['cart_full', 50]);
});

test('a failed merge changes neither cart', async () => {
  const { email, client: earlier } = await newCustomer();
  const [a, b] = [await simpleVariant(), await simpleVariant()];
  await add(earlier, a);
  const client = await guestThenSignIn([[a, 1], [b, 1]], email);
  await sql`CREATE FUNCTION fail_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated failure'; END $$`.execute(h.db);
  await sql`CREATE TRIGGER fail_delete BEFORE DELETE ON carts FOR EACH ROW EXECUTE FUNCTION fail_delete()`.execute(h.db);
  const failed = await client.post('/cart/merge');
  await sql`DROP TRIGGER fail_delete ON carts`.execute(h.db);
  assert.equal(failed.status, 500);
  const cart = await cartOf(client);
  assert.deepEqual([quantities(cart), cart.canMergeGuestCart], [{ [a]: 1 }, true]);
  assert.deepEqual(quantities((await client.post('/cart/merge')).body.data.cart), { [a]: 2, [b]: 1 }, 'and it can be tried again');
});

test('simultaneous merges add the items once, whoever sends them', async () => {
  const { email } = await newCustomer();
  const variantId = await simpleVariant(100);
  const client = await guestThenSignIn([[variantId, 3]], email);
  const cookie = client.cookie;
  const tabs = Array.from({ length: 8 }, () => Object.assign(h.client(), { cookie }));
  assert.deepEqual(new Set(statuses(await Promise.all(tabs.map((tab) => tab.post('/cart/merge'))))), new Set([200]));
  assert.deepEqual(quantities(await cartOf(client)), { [variantId]: 3 });

  // Even with a copied cookie, a guest cart can end up in one account only.
  const guest = h.client();
  await add(guest, variantId, 3);
  const accounts = await Promise.all([newCustomer(), newCustomer()]);
  for (const { client: c } of accounts) c.cookie = `${c.cookie}; veyora_cart=${guestToken(guest)}`;
  await Promise.all(accounts.map(({ client: c }) => c.post('/cart/merge')));
  const totals = await Promise.all(accounts.map(async ({ client: c }) => (await cartOf(c)).itemCount));
  assert.deepEqual(totals.sort(), [0, 3]);
});

test('simultaneous adds lose nothing and never pass the stock limit', async () => {
  const { client, email } = await newCustomer();
  const devices = [client, await h.signIn(email)];
  const variantId = await simpleVariant(12);
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => add(devices[i % 2]!, variantId)));
  assert.equal(results.filter((r) => r.status === 201).length, 12);
  assert.equal(results.filter((r) => r.body.error?.code === 'OUT_OF_STOCK').length, 8);
  assert.deepEqual(quantities(await cartOf(client)), { [variantId]: 12 });

  const other = await simpleVariant(100);
  await add(client, other);
  const mixed = await Promise.all([
    ...Array.from({ length: 5 }, (_, i) => client.patch(`/cart/items/${other}`, { quantity: i + 1 })),
    client.delete(`/cart/items/${variantId}`), client.delete(`/cart/items/${variantId}`), client.get('/cart'),
  ]);
  assert.ok(mixed.every((r) => r.status === 200));
  assert.deepEqual(Object.keys(quantities(await cartOf(client))), [other]);
});

test('an Idempotency-Key makes a repeated add count once', async () => {
  const guest = h.client();
  const variantId = await simpleVariant();
  await add(guest, variantId);
  const replies = await Promise.all(Array.from({ length: 5 }, () => add(guest, variantId, 2, 'click-1')));
  assert.deepEqual(statuses(replies), [201, 201, 201, 201, 201]);
  assert.equal((await cartOf(guest)).itemCount, 3);
  assert.equal((await add(guest, variantId, 2, 'click-2')).body.data.itemCount, 5);
  assert.equal((await add(guest, variantId, 9, 'click-1')).status, 409, 'a key belongs to one request');
  assert.equal((await add(guest, variantId, 1, 'not valid!')).status, 400);

  // A refused request does not use up its key.
  assert.equal((await add(guest, variantId, 6, 'click-3')).status, 409);
  await setStock(variantId, 20);
  assert.equal((await add(guest, variantId, 6, 'click-3')).body.data.itemCount, 11);

  // Keys belong to a cart, so another customer can use the same one.
  assert.equal((await add(h.client(), variantId, 1, 'click-1')).body.data.itemCount, 1);
});

test('new guest carts are limited per address; existing carts and accounts are not affected', async () => {
  const variantId = await simpleVariant();
  const guest = h.client();
  await add(guest, variantId);
  await h.db.updateTable('rate_limits').set({ count: NEW_GUEST_CART_LIMIT.limit }).execute();
  assert.equal((await add(h.client(), variantId)).status, 429);
  assert.equal((await add(guest, variantId)).status, 201);
  await h.resetLimits();
  const { client } = await newCustomer();
  await add(h.client(), variantId);
  await h.db.updateTable('rate_limits').set({ count: NEW_GUEST_CART_LIMIT.limit }).execute();
  assert.equal((await add(client, variantId)).status, 201);
  await h.resetLimits();
});

test('the database allows exactly one kind of owner per cart', async () => {
  const userId = await h.createUser('owner-check@example.test');
  const hash = hashToken('x');
  for (const values of [
    { user_id: null, guest_token_hash: null, expires_at: null },
    { user_id: userId, guest_token_hash: hash, expires_at: new Date() },
    { user_id: null, guest_token_hash: hash, expires_at: null },
    { user_id: userId, guest_token_hash: null, expires_at: new Date() },
  ]) {
    await assert.rejects(h.db.insertInto('carts').values(values).execute(), /carts_one_owner/);
  }
});

test('using carts never changes stock', async () => {
  const { rows } = await sql`
    SELECT v.sku FROM product_variants v LEFT JOIN inventory_movements m ON m.variant_id = v.id
    GROUP BY v.id HAVING v.on_hand_qty <> coalesce(sum(m.delta), 0)`.execute(h.db);
  assert.deepEqual(rows, []);
  const kinds = await h.db.selectFrom('inventory_movements').select('kind').distinct().orderBy('kind').execute();
  assert.deepEqual(kinds.map((k) => k.kind), ['correction', 'initial'], 'only opening stock and this file\'s adjustments');
});
