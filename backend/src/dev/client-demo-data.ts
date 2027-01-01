import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { createApp } from '../app.ts';
import type { Env } from '../config/env.ts';
import type { Database } from '../db/pool.ts';
import { saveSampleCatalogue } from '../cli/sample-catalogue.ts';
import { parseInput } from '../http/validate.ts';
import { Background } from '../lib/background.ts';
import { createLogger } from '../lib/logger.ts';
import { createSmtpMailer } from '../mail/mailer.ts';
import { createInitialAdmin } from '../modules/auth/auth.service.ts';
import { AuthKeys } from '../modules/auth/keys.ts';
import { hashPassword, verifyPassword } from '../modules/auth/passwords.ts';
import { createProductBody } from '../modules/catalog/catalog.schemas.ts';
import { createProductWriter } from '../modules/catalog/product-writer.ts';
import { createImageStorage } from '../modules/media/create-image-storage.ts';
import { PAYMENT_METHODS } from '../modules/orders/payment-methods.ts';
import { loadDemoDelivery } from './demo-delivery.ts';

/** Not secret: they open only an invented shop that listens on this computer alone. */
export const DEMO_LOGINS = {
  admin: { email: 'admin@veyora.example', password: 'veyora-demo-admin' },
  customer: { email: 'customer@veyora.example', password: 'veyora-demo-customer' },
};

/** Fills an empty, migrated database. `db` is the owner of the tables. */
export async function prepareDemo(db: Database, env: Env): Promise<void> {
  const keys = new AuthKeys(env.AUTH_SECRET);
  const admin = await createInitialAdmin(db, keys, { ...DEMO_LOGINS.admin, fullName: 'Demo Administrator' });
  const customer = randomUUID();
  await db
    .insertInto('users')
    .values({ id: customer, email: DEMO_LOGINS.customer.email, full_name: 'Demo Customer', phone: '08030000001', password_hash: await hashPassword(keys, { kind: 'user', id: customer }, DEMO_LOGINS.customer.password), role: 'customer' })
    .execute();
  const { categories, categoryIds } = await saveSampleCatalogue(db, createImageStorage(env), admin.id);
  const fashion = categoryIds.get(categories.find((c) => c.slug === 'fashion')?.id ?? '') ?? '';
  await saveShirt(db, env, fashion, admin.id);
  await loadDemoDelivery(db);
  await placeOrders(db, env);
  await db.deleteFrom('rate_limits').execute(); // So that the audience can order at once.
}

/**
 * For a demonstration that was prepared by an earlier version, whose passwords no longer
 * work. Everything in it stays as it is; only the two known passwords are saved again.
 */
export async function renewDemoPasswords(db: Database, env: Env): Promise<void> {
  const keys = new AuthKeys(env.AUTH_SECRET);
  for (const { email, password } of Object.values(DEMO_LOGINS)) {
    const user = await db.selectFrom('users').select(['id', 'password_hash']).where('email', '=', email).executeTakeFirst();
    if (!user || (await verifyPassword(keys, { kind: 'user', id: user.id }, user.password_hash, password))) continue;
    await db.updateTable('users').set({ password_hash: await hashPassword(keys, { kind: 'user', id: user.id }, password) }).where('id', '=', user.id).execute();
  }
}

const COLOURS = { White: '#f4f2ec', Green: '#2f6f5e' };

/** A product with sizes and colours, one of them sold out. Its pictures are drawn, so they show nobody's brand. */
async function saveShirt(db: Database, env: Env, categoryId: string, adminId: string): Promise<void> {
  const storage = createImageStorage(env);
  const images = [];
  for (const [colour, fill] of Object.entries(COLOURS)) {
    const drawing = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1250"><rect width="1000" height="1250" fill="#dcd8cd"/>
      <path d="M350 300 L180 400 L240 560 L320 520 L320 960 L680 960 L680 520 L760 560 L820 400 L650 300 Q500 420 350 300 Z" fill="${fill}" stroke="#00000022" stroke-width="4"/></svg>`;
    images.push({ storageKey: await storage.save(await sharp(Buffer.from(drawing)).png().toBuffer(), 'png'), alt: `${colour} T-shirt, drawing` });
  }
  const variants = Object.keys(COLOURS).flatMap((Colour) =>
    ['Medium', 'Large'].map((Size) => ({ options: { Size, Colour }, priceKobo: Size === 'Large' ? 1_050_000 : 950_000, stockQty: Size === 'Large' && Colour === 'Green' ? 0 : 12 })));
  const input = parseInput(createProductBody, {
    name: 'Sample Cotton T-Shirt', shortDescription: 'An invented product, to show sizes and colours.', description: 'This product exists only in the demonstration.',
    categoryId, status: 'active', isFeatured: true, isNew: true, images, specs: [{ label: 'Material', value: 'Cotton' }],
    options: [{ name: 'Size', values: ['Medium', 'Large'] }, { name: 'Colour', values: Object.keys(COLOURS) }], variants,
  });
  await createProductWriter(db, storage).create(input, adminId);
}

/** A browser as far as the API can tell: it keeps cookies and sends its origin. */
function createVisitor(base: string, origin: string) {
  const cookies = new Map<string, string>();
  return async (method: string, path: string, body?: object, headers: Record<string, string> = {}): Promise<any> => {
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { origin, cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    for (const cookie of res.headers.getSetCookie()) {
      const [, name = '', value = ''] = /^([^=]+)=([^;]*)/.exec(cookie) ?? [];
      if (value) cookies.set(name, value);
      else cookies.delete(name);
    }
    const answer = (await res.json()) as { ok: boolean; data: unknown; error: unknown };
    if (!answer.ok) throw new Error(`The demonstration could not be prepared: ${method} ${path}: ${JSON.stringify(answer.error)}`);
    return answer.data;
  };
}

/** Orders in different states, placed and handled through the API, so that every rule applies to them. */
async function placeOrders(db: Database, env: Env): Promise<void> {
  const logger = createLogger(env);
  const background = new Background(logger);
  const app = createApp({ env, logger, db, mailer: createSmtpMailer(env), background, images: createImageStorage(env), paymentMethods: PAYMENT_METHODS });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const visitor = () => createVisitor(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, env.PUBLIC_ORIGIN);
    const administrator = visitor();
    await administrator('POST', '/auth/login', DEMO_LOGINS.admin);
    const customer = visitor();
    await customer('POST', '/auth/login', DEMO_LOGINS.customer);
    const { states } = await visitor()('GET', '/delivery-areas');
    const { items: products } = await visitor()('GET', '/products?pageSize=50');

    const order = async (browser: ReturnType<typeof visitor>, search: string, quantity: number, person: { fullName: string; phone: string; email?: string }, state: string) => {
      const { slug } = products.find((p: { name: string }) => p.name.includes(search));
      const { variants } = await browser('GET', `/products/${slug}`);
      await browser('POST', '/cart/items', { variantId: variants.find((v: { stockQty: number }) => v.stockQty >= quantity).id, quantity });
      const areaId = states.find((s: { state: string }) => s.state === state).areas[0].id;
      const { options } = await browser('GET', `/delivery-options?areaId=${areaId}`);
      const methodId = options[0].methodId;
      const { quoteId } = await browser('POST', '/checkout/quote', { areaId, methodId });
      return browser('POST', '/orders', {
        contact: person, shippingAddress: { street: '1 Example Street', city: state === 'Lagos' ? 'Ikeja' : 'Maitama', state },
        areaId, methodId, paymentMethodId: 'pay_on_delivery', quoteId,
      }, { 'idempotency-key': crypto.randomUUID() });
    };
    const act = async (id: string, path: string, body: object) =>
      administrator('POST', `/admin/orders/${id}/${path}`, { version: (await administrator('GET', `/admin/orders/${id}`)).version, ...body });
    const handle = async (id: string, steps: string[]) => {
      for (const status of steps) {
        if (status === 'shipped') await act(id, 'dispatch-details', { carrierName: 'Example Courier', trackingNumber: `EX-${id.slice(0, 6).toUpperCase()}` });
        await act(id, 'status', { status });
      }
    };

    const account = { fullName: 'Demo Customer', phone: '08030000001' };
    const paid = await order(customer, 'Serum', 1, account, 'Lagos');
    await handle(paid.id, ['confirmed', 'processing', 'shipped', 'delivered']);
    await act(paid.id, 'payment', { amountKobo: paid.totalKobo, note: 'Example transfer from the courier', confirm: true });
    const sent = await order(visitor(), 'T-Shirt', 2, { fullName: 'Demo Guest One', phone: '08030000002', email: 'guest1@veyora.example' }, 'FCT - Abuja');
    await handle(sent.id, ['confirmed', 'processing', 'shipped']);
    const packing = await order(customer, 'Headphones', 1, account, 'Lagos');
    await handle(packing.id, ['confirmed', 'processing']);
    await order(visitor(), 'T-Shirt', 1, { fullName: 'Demo Guest Two', phone: '08030000003', email: 'guest2@veyora.example' }, 'Lagos');
    await background.idle();
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
