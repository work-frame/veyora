import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertShopEnvironment, parseEnv } from '../../src/config/env.ts';
import type { OrderItemRow, OrderRow } from '../../src/db/schema.ts';
import type { MailMessage } from '../../src/mail/mailer.ts';
import type { Arrangement } from '../../src/modules/orders/arrangements.ts';
import * as shopEmails from '../../src/modules/orders/order-emails.ts';
import * as reviewEmails from '../../src/modules/orders/review-emails.ts';

const ORIGIN = 'https://shop.example';
const TOKEN = 'T'.repeat(43);
const order = {
  id: '00000000-0000-4000-8000-000000000001', order_number: 'VYR-2701-ABC234', customer_email: 'guest@example.test', status: 'shipped',
  payment_method: 'pay_on_delivery', payment_method_name: 'Pay on delivery', payment_status: 'unpaid', pay_on_delivery: true, expires_at: null, cancel_reason: 'customer',
  delivery_method_name: 'Standard', delivery_area_name: 'Ikeja', delivery_state: 'Lagos', delivery_min_days: 2, delivery_max_days: 5,
  carrier_name: 'Real Courier', tracking_number: 'TRACK-123', subtotal_kobo: 3_200_000, delivery_fee_kobo: 250_000, total_kobo: 3_450_000,
} as unknown as OrderRow;
const items = [{ product_name: 'Sample: Table lamp', options: { Colour: 'White' }, quantity: 1, line_total_kobo: 3_200_000 }] as unknown as OrderItemRow[];
const arrangement = { type: 'new_attempt', originalEstimate: { minDays: 2, maxDays: 5 }, revisedEstimate: { minDays: 3, maxDays: 6 } } as unknown as Arrangement;

const render = (emails: typeof shopEmails | typeof reviewEmails): Record<string, MailMessage> => ({
  received: emails.orderReceivedEmail(order, items, ORIGIN, TOKEN),
  'received, signed in': emails.orderReceivedEmail(order, items, ORIGIN, null),
  shipped: emails.orderShippedEmail(order, items, ORIGIN, TOKEN),
  'delivery changed': emails.deliveryChangedEmail(order, arrangement, ORIGIN, TOKEN),
  cancelled: emails.orderCancelledEmail(order, items, ORIGIN, TOKEN),
  returned: emails.orderReturnedEmail(order, items, ORIGIN, TOKEN),
  'new link': emails.orderLinkEmail(order, ORIGIN, TOKEN),
  'cancel link': emails.cancelLinkEmail(order, ORIGIN, TOKEN),
});

test('in review mode every email to a customer begins by saying that nothing is charged or delivered', () => {
  for (const [kind, mail] of Object.entries(render(reviewEmails))) {
    assert.equal(mail.to, order.customer_email, kind);
    assert.ok(mail.text.startsWith('This is a demo order. It is fictional: no payment will be collected and nothing will be delivered.'), kind);
    assert.match(mail.subject, /demo order VYR-2701-ABC234/i, kind);
  }
});

test('in review mode no email asks for money, announces a parcel or explains the system', () => {
  for (const [kind, mail] of Object.entries(render(reviewEmails))) {
    const text = `${mail.subject}\n${mail.text}`;
    assert.doesNotMatch(text, /you pay|on delivery|not paid|ready:|parcel (arrives|is being)|on its way|courier|carrier|tracking|working days|deliver (it|your|to)|TRACK-123|Ikeja/i, kind);
    assert.doesNotMatch(text, /REVIEW_MODE|review mode|staging|database|server|undefined|null/i, kind);
  }
});

test('the links work as before', () => {
  const [shop, review] = [render(shopEmails), render(reviewEmails)];
  const links = (mail: MailMessage | undefined) => mail?.text.match(/https:\/\/\S+/g);
  for (const kind of Object.keys(shop)) assert.deepEqual(links(review[kind]), links(shop[kind]), kind);
});

test('outside review mode the emails of the real shop are unchanged', () => {
  const mail = render(shopEmails);
  assert.match(mail['received']?.text ?? '', /Nothing has been paid yet\. You pay ₦34,500 on delivery, once we have accepted your order\./);
  assert.match(mail['shipped']?.text ?? '', /Carrier: Real Courier\nTracking number: TRACK-123\n\nPlease have ₦34,500 ready: you pay when your parcel arrives\./);
  for (const [kind, { subject, text }] of Object.entries(mail)) assert.doesNotMatch(subject + text, /demo|fictional|sample (total|delivery)/i, kind);
});

test('the shop is told that a new order is a demo, without a payment to expect', () => {
  const mail = reviewEmails.shopNewOrderEmail(order, items, ORIGIN, ['shop@example.test']);
  assert.match(mail.subject, /^New demo order/);
  assert.doesNotMatch(mail.text, /Pay on delivery|Deliver to|guest@example/);
});

const LOCAL = 'postgresql://user:pass@localhost:5432/db';
const REMOTE = 'postgresql://user:hunter2@db.example:5432/db?sslmode=verify-full';
const settings = (DATABASE_URL: string, NODE_ENV: string) => ({ DATABASE_URL, NODE_ENV, PUBLIC_ORIGIN: 'https://shop.example', SMTP_URL: 'smtp://localhost:1025', MAIL_FROM: 'shop@veyora.example' });

test('a server starts only as staging in review mode, or as production without it', () => {
  const started: string[] = [];
  let tried = 0;
  for (const [place, url] of [['local', LOCAL], ['remote', REMOTE]] as const) for (const mode of ['development', 'test', 'production']) {
    for (const shop of [undefined, '', 'Staging', 'prod', 'staging', 'production']) for (const review of [undefined, '', 'yes', 'TRUE', 'true', 'false']) {
      tried += 1;
      try {
        assertShopEnvironment(parseEnv({ ...settings(url, mode), SHOP_ENVIRONMENT: shop, REVIEW_MODE: review }));
        started.push(`${mode === 'production' || place === 'remote' ? 'real server' : 'this computer'}: ${shop} ${review}`);
      } catch (err) {
        assert.match((err as Error).message, /SHOP_ENVIRONMENT|REVIEW_MODE/);
        assert.doesNotMatch((err as Error).message, /hunter2/);
      }
    }
  }
  assert.equal(tried, 2 * 3 * 6 * 6);
  assert.deepEqual([...new Set(started)].sort(), [
    'real server: production false', 'real server: staging true',
    'this computer: production false', 'this computer: staging true', 'this computer: undefined false', 'this computer: undefined true', 'this computer: undefined undefined',
  ]);
});

test('the real programs refuse before they connect to anything', async () => {
  const run = (file: string, env: Record<string, string>) => new Promise<{ code: number | null; output: string }>((resolve) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL(`../../src/${file}`, import.meta.url))], { env: { PATH: process.env.PATH ?? '', HOME: '/nonexistent', ...env } });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk));
    child.on('close', (code) => resolve({ code, output }));
  });
  // The address cannot exist, so even a fault here reaches nobody.
  const remote = { DATABASE_URL: 'postgresql://veyora_api.abcdefghijklmnopqrst:hunter2@db.invalid:5432/postgres?sslmode=verify-full', AUTH_SECRET: 'x'.repeat(44), PROXY_SECRET: 'y'.repeat(44), PUBLIC_ORIGIN: 'https://shop.example', SMTP_URL: 'smtp://mail.invalid:2525', MAIL_FROM: 'a@b.example' };
  const staging = { ...remote, SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co', SUPABASE_SECRET_KEY: 'sb_secret_0123456789abcdef' };
  const shops: Record<string, string>[] = [
    {}, { SHOP_ENVIRONMENT: 'staging' }, { REVIEW_MODE: 'true' }, { SHOP_ENVIRONMENT: '', REVIEW_MODE: 'true' }, { SHOP_ENVIRONMENT: 'prod', REVIEW_MODE: 'false' },
    { SHOP_ENVIRONMENT: 'staging', REVIEW_MODE: 'false' }, { SHOP_ENVIRONMENT: 'production', REVIEW_MODE: 'true' },
  ];
  const cases: [string, string, Record<string, string>][] = shops.flatMap((shop): [string, string, Record<string, string>][] => [
    [`production ${JSON.stringify(shop)}`, 'server.ts', { ...remote, NODE_ENV: 'production', ...shop }],
    [`NODE_ENV forgotten ${JSON.stringify(shop)}`, 'server.ts', { ...remote, ...shop }],
    [`npm run dev, remote database ${JSON.stringify(shop)}`, 'dev/server.ts', { ...remote, NODE_ENV: 'development', ...shop }],
    [`npm run staging ${JSON.stringify(shop)}`, 'dev/staging.ts', { ...staging, ...shop }],
  ]);
  const results = await Promise.all(cases.map(([, file, env]) => run(file, env)));
  for (const [i, [name]] of cases.entries()) {
    const { code, output } = results[i] ?? { code: 0, output: '' };
    assert.notEqual(code, 0, name);
    assert.match(output, /SHOP_ENVIRONMENT|REVIEW_MODE/, name);
    assert.doesNotMatch(output, /hunter2|sb_secret_0123|xxxx|yyyy|ENOTFOUND|EAI_AGAIN/, name);
  }
});
