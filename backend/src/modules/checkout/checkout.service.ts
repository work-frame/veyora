import { createHash, randomInt } from 'node:crypto';
import { sql } from 'kysely';
import type { z } from 'zod';
import { lockProductsForOrder, lockVariants } from '../../db/locks.ts';
import type { Database } from '../../db/pool.ts';
import type { UserRow } from '../../db/schema.ts';
import { runTransaction } from '../../db/transaction.ts';
import { AppError, RateLimitedError, type FieldErrors } from '../../lib/errors.ts';
import { hashToken } from '../auth/tokens.ts';
import { emptyCart, findCart, lockCart, type CartOwner } from '../cart/cart.service.ts';
import { loadCartLines, statusOf, type CartLine } from '../cart/cart.view.ts';
import { createDeliveryReader } from '../delivery/delivery.reader.ts';
import { deliveryTermsKey, lockDeliveryTerms, readDeliveryTerms, type DeliveryTerms } from '../delivery/delivery.terms.ts';
import type { ImageStorage } from '../media/image-storage.ts';
import { queueOrderReceived } from '../orders/order-emails.ts';
import { placeOrder } from '../orders/order-stock.ts';
import type { PaymentMethod } from '../orders/payment-methods.ts';
import type { PlaceOrderInput, quoteBody, QuoteResponse } from './checkout.schemas.ts';

const ORDERS_PER_HOUR = 5;
const UNPAID_ORDERS = 3;

const AREA_NOT_SERVED = 'We do not deliver to this area yet.';
const METHOD_NOT_OFFERED = 'This delivery method is no longer offered here. Please choose another.';

type Problem = QuoteResponse['problems'][number];

const ownerColumns = (owner: CartOwner) =>
  'userId' in owner ? { user_id: owner.userId, guest_token_hash: null } : { user_id: null, guest_token_hash: hashToken(owner.guestToken) };

function problemWith(line: CartLine): Problem | null {
  const reason = statusOf(line);
  if (reason === 'available') return null;
  const message = {
    unavailable: `${line.name} is no longer available.`,
    out_of_stock: `${line.name} is out of stock.`,
    insufficient_stock: `Only ${line.available_qty} of ${line.name} left.`,
  }[reason];
  return { reason, variantId: line.id, message };
}

const lineTotal = (line: CartLine) => line.price_kobo * line.quantity;
const sum = (lines: CartLine[]) => lines.reduce((total, line) => total + lineTotal(line), 0);

/**
 * A fingerprint of everything the customer is shown and agrees to. It is not
 * stored or secret: placing the order calculates it again, so a changed or
 * invented one can only fail to match.
 */
function quoteIdOf(owner: CartOwner, lines: CartLine[], terms: DeliveryTerms): string {
  const who = 'userId' in owner ? `user:${owner.userId}` : `guest:${hashToken(owner.guestToken).toString('hex')}`;
  const items = lines.map((l) => [l.id, l.quantity, l.price_kobo]).sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
  return createHash('sha256').update(JSON.stringify([1, who, items, deliveryTermsKey(terms)])).digest('hex');
}

/** Without 0, 1, I, L and O, which are easily confused. */
const NUMBER_CHARACTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export function createOrderNumber(now = new Date()): string {
  const [year = '', month = ''] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: '2-digit', month: '2-digit' }).format(now).split('-');
  const random = Array.from({ length: 6 }, () => NUMBER_CHARACTERS[randomInt(NUMBER_CHARACTERS.length)]).join('');
  return `VYR-${year}${month}-${random}`;
}

export function createCheckoutService(db: Database, images: ImageStorage, methods: readonly PaymentMethod[], tellShop = false) {
  const delivery = createDeliveryReader(db);

  /** The order an earlier, identical request placed. It is found even if the cart has gone or prices have changed. */
  async function findRepeat(tx: Database, owner: CartOwner, key: string, requestHash: Buffer): Promise<string | null> {
    const orders = tx.selectFrom('orders').select(['id', 'request_hash']).where('request_key', '=', key);
    const earlier = await ('userId' in owner
      ? orders.where('user_id', '=', owner.userId)
      : orders.where('guest_token_hash', '=', hashToken(owner.guestToken))
    ).executeTakeFirst();
    if (!earlier) return null;
    if (!earlier.request_hash.equals(requestHash)) {
      throw new AppError('CONFLICT', 'This Idempotency-Key was already used for a different order.');
    }
    return earlier.id;
  }

  /** Unpaid orders hold stock, so one customer can have only a few. */
  async function assertMayOrder(tx: Database, owner: CartOwner, email: string): Promise<void> {
    const guest = !('userId' in owner);
    // The cart lock makes one account's orders take turns. Guests can have many carts, so their email does it.
    if (guest) await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`guest-order:${email}`}, 0))`.execute(tx);
    const mine = tx.selectFrom('orders').select([
      sql<number>`count(*) FILTER (WHERE created_at > now() - interval '1 hour')`.as('recent'),
      sql<number>`count(*) FILTER (WHERE status = 'pending')`.as('unpaid'),
    ]);
    const { recent, unpaid } = await ('userId' in owner
      ? mine.where('user_id', '=', owner.userId)
      : mine.where('user_id', 'is', null).where('customer_email', '=', email)
    ).executeTakeFirstOrThrow();
    // A guest's email is not proven to be theirs, so they are not told how many orders it has.
    if (recent >= ORDERS_PER_HOUR || (guest && unpaid >= UNPAID_ORDERS)) throw new RateLimitedError(60 * 60);
    if (unpaid >= UNPAID_ORDERS) {
      throw new AppError('CONFLICT', `You have ${unpaid} orders that are still waiting. Please wait until one is confirmed, or cancel one of them first.`);
    }
  }

  /** Says whether the area or only the method is the problem, so the page can show the current choices. */
  async function refuseDelivery(tx: Database, areaId: string): Promise<never> {
    const areaServed = (await createDeliveryReader(tx).optionsFor(areaId)).length > 0;
    const [field, message] = areaServed ? ['methodId', METHOD_NOT_OFFERED] : ['areaId', AREA_NOT_SERVED];
    throw new AppError('CONFLICT', message, { [field]: message });
  }

  return {
    /** Changes nothing and reserves nothing. */
    async quote(owner: CartOwner | null, { areaId, methodId }: z.output<typeof quoteBody>): Promise<QuoteResponse> {
      const cartId = owner && (await findCart(db, owner));
      const lines = cartId ? await loadCartLines(db, cartId) : [];
      const deliveryOptions = areaId ? await delivery.optionsFor(areaId) : [];
      const terms = areaId && methodId ? await readDeliveryTerms(db, areaId, methodId) : null;

      const problems = lines.flatMap((line) => problemWith(line) ?? []);
      if (lines.length === 0) problems.push({ reason: 'empty_cart', variantId: null, message: 'Your cart is empty.' });
      if (areaId && deliveryOptions.length === 0) {
        problems.push({ reason: 'area_not_served', variantId: null, message: AREA_NOT_SERVED });
      } else if (methodId && !terms) {
        problems.push({ reason: 'method_not_offered', variantId: null, message: METHOD_NOT_OFFERED });
      }

      const subtotalKobo = sum(lines.filter((line) => statusOf(line) === 'available'));
      const complete = owner && terms && problems.length === 0;
      return {
        items: lines.map((line) => ({
          variantId: line.id,
          name: line.name,
          sku: line.sku,
          options: line.options,
          imageUrl: line.storage_key ? images.url(line.storage_key) : line.url,
          quantity: line.quantity,
          unitPriceKobo: line.on_sale ? line.price_kobo : null,
          lineTotalKobo: line.on_sale ? lineTotal(line) : null,
        })),
        subtotalKobo,
        deliveryOptions,
        delivery: terms && {
          areaId: terms.areaId, areaName: terms.areaName, areaCovers: terms.areaCovers, state: terms.state,
          methodId: terms.methodId, name: terms.methodName, description: terms.methodDescription,
          feeKobo: terms.feeKobo, minDays: terms.minDays, maxDays: terms.maxDays,
        },
        paymentMethods: methods.map(({ id, name, payOnDelivery }) => ({ id, name, payOnDelivery })),
        problems,
        totalKobo: complete ? subtotalKobo + terms.feeKobo : null,
        quoteId: complete ? quoteIdOf(owner, lines, terms) : null,
      };
    },

    /**
     * Places the order the customer was shown, or changes nothing. Returns its ID.
     * The steps are numbered in docs/checkout-design.md, section 7. `beforeNew`
     * runs only if this is not a repeat of an earlier request.
     */
    async place(
      owner: CartOwner | null, user: UserRow | undefined, input: PlaceOrderInput, key: string, beforeNew: () => Promise<void>,
    ): Promise<string> {
      const requestHash = createHash('sha256').update(JSON.stringify(input)).digest();
      const repeat = owner && (await findRepeat(db, owner, key, requestHash));
      if (repeat) return repeat;

      if (methods.length === 0) throw new AppError('SERVICE_UNAVAILABLE', 'Ordering is not available yet.');
      const method = methods.find((m) => m.id === input.paymentMethodId);
      if (!method) throw invalid('paymentMethodId', 'Choose how to pay.');
      const email = user?.email ?? input.contact.email;
      if (!email) throw invalid('contact.email', 'Enter a valid email address.');
      if (user && input.contact.email && input.contact.email !== user.email.toLowerCase()) {
        throw invalid('contact.email', 'Orders use the email address of your account.');
      }
      await beforeNew();
      if (!owner) throw new AppError('CONFLICT', 'Your cart is empty.');

      return giveUpWhenBusy(() => runTransaction(db, async (tx) => {
        await sql`SET LOCAL lock_timeout = '5s'`.execute(tx);
        const cartId = await lockCart(tx, owner);
        // Again, because an identical request may have been holding the cart.
        const placed = await findRepeat(tx, owner, key, requestHash);
        if (placed) return placed;

        const wanted = cartId ? await loadCartLines(tx, cartId) : [];
        if (!cartId || wanted.length === 0) throw new AppError('CONFLICT', 'Your cart is empty.');
        await assertMayOrder(tx, owner, email);

        await lockProductsForOrder(tx, wanted.map((line) => line.product_id));
        await lockVariants(tx, { ids: wanted.map((line) => line.id) }, 'change');
        const lines = await loadCartLines(tx, cartId); // Now nothing here can change.
        const problems = lines.flatMap((line) => problemWith(line) ?? []);
        if (lines.length < wanted.length || problems.length > 0) {
          const fieldErrors: FieldErrors = Object.fromEntries(problems.map((p) => [`items.${p.variantId}`, p.message]));
          throw new AppError('OUT_OF_STOCK', 'Some items cannot be ordered. Please check your cart.', fieldErrors);
        }

        const terms = await lockDeliveryTerms(tx, input.areaId, input.methodId);
        if (!terms) return refuseDelivery(tx, input.areaId);
        if (terms.state !== input.shippingAddress.state) {
          throw invalid('shippingAddress.state', `The delivery area is in ${terms.state}. Choose an area in the state of your address.`);
        }
        if (quoteIdOf(owner, lines, terms) !== input.quoteId) {
          const message = 'Your cart, prices or delivery terms have changed. Please check the new total.';
          throw new AppError('CONFLICT', message, { quoteId: message });
        }

        const subtotal = sum(lines);
        const orderId = await placeOrder(tx, {
          details: {
            order_number: await unusedOrderNumber(tx),
            ...ownerColumns(owner),
            request_key: key,
            request_hash: requestHash,
            customer_name: input.contact.fullName,
            customer_email: email,
            customer_phone: input.contact.phone,
            shipping_street: input.shippingAddress.street,
            shipping_landmark: input.shippingAddress.landmark,
            shipping_city: input.shippingAddress.city,
            customer_note: input.customerNote,
            delivery_state: terms.state,
            delivery_area_id: terms.areaId,
            delivery_area_name: terms.areaName,
            delivery_area_covers: terms.areaCovers,
            delivery_area_terms: terms.areaTerms,
            delivery_method_id: terms.methodId,
            delivery_method_name: terms.methodName,
            delivery_method_description: terms.methodDescription,
            delivery_method_terms: terms.methodTerms,
            delivery_rate_terms: terms.rateTerms,
            delivery_min_days: terms.minDays,
            delivery_max_days: terms.maxDays,
            pay_on_delivery: method.payOnDelivery,
            payment_method: method.id,
            payment_method_name: method.name,
            expires_at: method.expiresAfterMinutes === null ? null : sql<Date>`clock_timestamp() + make_interval(mins => ${method.expiresAfterMinutes})`,
            subtotal_kobo: subtotal,
            delivery_fee_kobo: terms.feeKobo,
            total_kobo: subtotal + terms.feeKobo,
          },
          items: lines.map((line) => ({
            variant_id: line.id,
            quantity: line.quantity,
            product_name: line.name,
            sku: line.sku,
            options: JSON.stringify(line.options),
            image_url: line.url,
            image_storage_key: line.storage_key,
            unit_price_kobo: line.price_kobo,
          })),
        });
        await queueOrderReceived(tx, orderId, tellShop);
        await emptyCart(tx, cartId);
        return orderId;
      }));
    },
  };
}

const invalid = (field: string, message: string) => new AppError('VALIDATION_ERROR', 'Please fix the highlighted fields.', { [field]: message });

/** About 900 million a month are possible, so a second try is already rare. The database refuses a duplicate. */
async function unusedOrderNumber(tx: Database): Promise<string> {
  for (;;) {
    const number = createOrderNumber();
    if (!(await tx.selectFrom('orders').select('id').where('order_number', '=', number).executeTakeFirst())) return number;
  }
}

async function giveUpWhenBusy<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    const lockTimeout = err instanceof Error && 'code' in err && err.code === '55P03';
    if (!lockTimeout) throw err;
    throw new AppError('SERVICE_UNAVAILABLE', 'The shop is very busy. Please try again.', undefined, { cause: err });
  }
}
