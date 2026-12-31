import assert from 'node:assert/strict';
import { quoteResponse, type QuoteResponse } from '../../src/modules/checkout/checkout.schemas.ts';
import { orderResponse, type OrderResponse } from '../../src/modules/orders/orders.schemas.ts';
import type { PaymentMethod } from '../../src/modules/orders/payment-methods.ts';
import { createCategory, createProduct, setUpAdmin, unique } from './catalog-fixtures.ts';
import { deliveryFixtures } from './delivery-fixtures.ts';
import type { Client, Harness, Reply } from './harness.ts';

/** Invented, like every fee and area here. The shop's own list is in payment-methods.ts. */
export const TEST_METHODS: PaymentMethod[] = [
  { id: 'test_online', name: 'Test online payment', payOnDelivery: false, expiresAfterMinutes: 60 },
  { id: 'test_on_delivery', name: 'Test pay on delivery', payOnDelivery: true, expiresAfterMinutes: null },
];

export async function setUpShop(h: Harness) {
  const admin = await setUpAdmin(h);
  const category = await createCategory(admin);
  const delivery = deliveryFixtures(admin);
  const [area, method] = [await delivery.addArea('Lagos'), await delivery.addMethod()];
  await delivery.saveRates(delivery.rate(area, method));
  await delivery.switchState('Lagos');

  const variant = async (stockQty = 10, extra: object = {}): Promise<{ id: string; productId: string }> => {
    const product = await createProduct(admin, category.id, { stockQty, ...extra });
    return { id: product.variants[0].id, productId: product.id };
  };
  const customer = async () => {
    const email = `${unique('buyer')}@example.test`;
    const userId = await h.createUser(email);
    return { email, userId, client: await h.signIn(email) };
  };
  const fill = async (client: Client, items: Record<string, number>) => {
    for (const [variantId, quantity] of Object.entries(items)) {
      const res = await client.post('/cart/items', { variantId, quantity });
      assert.equal(res.status, 201, JSON.stringify(res.body));
    }
  };
  const quote = async (client: Client, body: object = { areaId: area.id, methodId: method.id }): Promise<QuoteResponse> => {
    const res = await client.post('/checkout/quote', body);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return quoteResponse.parse(res.body.data);
  };
  /** A correct request, with a guest's email. For an account, pass its contact without one. */
  const request = (quoteId: string | null, extra: object = {}) => ({
    contact: { fullName: 'Ada Obi', email: 'ada@example.test', phone: '0803 123 4567' },
    shippingAddress: { street: '12 Allen Avenue', landmark: 'Near the bank', city: 'Ikeja', state: 'Lagos' },
    areaId: area.id, methodId: method.id, paymentMethodId: 'test_online', customerNote: 'Call first', quoteId, ...extra,
  });
  const send = (client: Client, body: object, key = unique('key')): Promise<Reply> =>
    client.request('POST', '/orders', body, { 'idempotency-key': key });
  const contact = { fullName: 'Ada Obi', phone: '08031234567' };
  /** Fills the cart, asks for a quote and orders. */
  const buy = async (client: Client, items: Record<string, number>, extra: object = {}): Promise<OrderResponse> => {
    await fill(client, items);
    const res = await send(client, request((await quote(client)).quoteId, extra));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return orderResponse.parse(res.body.data);
  };
  return { admin, category, delivery, area, method, variant, customer, fill, quote, request, send, contact, buy };
}
