import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adminOrderResponse } from '../../src/modules/orders/admin-orders.schemas.ts';
import { DEMO_NOTICE } from '../../src/modules/orders/review-emails.ts';
import { setUpShop } from './checkout-fixtures.ts';
import { createHarness } from './harness.ts';

const KINDS = ['cancel_link', 'delivery_changed', 'order_cancelled', 'order_link', 'order_received', 'order_returned', 'order_shipped', 'shop_new_order'];

/** The whole life of orders through the real API, with the shop's own payment method, as each shop runs. */
for (const shop of ['staging', 'production'] as const) {
  test(`${shop}: every kind of order email has the right wording`, async (t) => {
    const reviewMode = shop === 'staging';
    const h = await createHarness(`emails_${shop}`, { env: { SHOP_ENVIRONMENT: shop, REVIEW_MODE: reviewMode, ORDER_ALERT_EMAILS: ['shop@example.test'] } });
    t.after(() => h.close());
    const { admin, variant, contact, buy } = await setUpShop(h);
    assert.deepEqual(((await (await fetch(`${h.baseUrl}/health/live`)).json()) as { data: unknown }).data, { status: 'ok', environment: shop, reviewMode });

    const item = await variant(20);
    const email = 'reviewer@example.test';
    const see = async (id: string) => adminOrderResponse.parse((await admin.get(`/admin/orders/${id}`)).body.data);
    const act = async (id: string, path: string, body: object) => {
      const res = await admin.post(`/admin/orders/${id}/${path}`, { version: (await see(id)).version, ...body });
      assert.equal(res.status, 200, `${path} ${JSON.stringify(res.body)}`);
      await h.background.idle(); // Each email leaves before the next step could make it untrue.
    };
    const order = async () => {
      const browser = h.client();
      const placed = await buy(browser, { [item.id]: 1 }, { paymentMethodId: 'pay_on_delivery', contact: { ...contact, email } });
      await h.background.idle();
      return { browser, ...placed };
    };

    const returned = await order();
    for (const status of ['confirmed', 'processing']) await act(returned.id, 'status', { status });
    await act(returned.id, 'dispatch-details', { carrierName: 'Test Courier', trackingNumber: 'TRK-1' });
    await act(returned.id, 'status', { status: 'shipped' });
    const customer = { answer: 'informed', contactedAt: new Date().toISOString(), contactedBy: 'phone', summary: 'Told by phone' };
    await act(returned.id, 'delivery-arrangements', { type: 'new_attempt', reason: 'Nobody was home', revisedEstimate: { minDays: 3, maxDays: 6 }, customer });
    await act(returned.id, 'status', { status: 'returned', reason: 'Refused at the door', confirm: true });
    const cancelled = await order();
    assert.ok((await cancelled.browser.post(`/orders/${cancelled.id}/cancel-request`)).status < 300);
    await h.background.idle();
    await act(cancelled.id, 'status', { status: 'cancelled', reason: 'Test', confirm: true });
    await h.client().post('/orders/access/request', { orderNumber: returned.orderNumber, email });
    await h.background.idle();

    const rows = await h.db.selectFrom('order_emails').select(['kind', 'status']).execute();
    assert.deepEqual([...new Set(rows.map((row) => row.kind))].sort(), KINDS, 'no kind was left out');
    assert.ok(rows.every((row) => row.status === 'sent'), JSON.stringify(rows));
    const sent = h.outbox.filter((mail) => mail.to === email || mail.to === 'shop@example.test');
    assert.equal(sent.length, rows.length);
    for (const { subject, text } of sent) {
      const all = `${subject}\n${text}`;
      if (reviewMode) {
        assert.ok(text.startsWith(DEMO_NOTICE), subject);
        assert.doesNotMatch(all, /you pay|on delivery|not paid|ready:|on its way|parcel (arrives|is being)|courier|carrier|TRK-1|working days/i, subject);
      } else assert.doesNotMatch(all, /demo|fictional|no payment will be collected/i, subject);
    }
    if (!reviewMode) {
      const text = sent.map((mail) => mail.text).join('\n');
      for (const wording of [/You pay ₦[\d,]+ on delivery/, /you pay when your parcel arrives/, /Carrier: Test Courier/, /will try to deliver your parcel again/, /Payment: Pay on delivery/]) assert.match(text, wording);
    }
  });
}
