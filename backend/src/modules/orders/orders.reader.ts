import type { z } from 'zod';
import type { Database } from '../../db/pool.ts';
import type { OrderRow } from '../../db/schema.ts';
import { AppError } from '../../lib/errors.ts';
import { paginate, type Page } from '../../lib/pagination.ts';
import type { ImageStorage } from '../media/image-storage.ts';
import { appliedArrangements } from './arrangements.ts';
import type { cancelCheckResponse, listOrdersQuery, OrderResponse } from './orders.schemas.ts';
import { isTestOrder } from './test-orders.ts';

export const orderNotFound = () => new AppError('NOT_FOUND', 'Order not found.');

/** A customer can cancel only what is neither paid nor accepted. */
export const customerCanCancel = (order: Pick<OrderRow, 'status' | 'payment_status'>) =>
  order.status === 'pending' && ['unpaid', 'pending', 'failed'].includes(order.payment_status);

/** Whoever holds a guest's link sees the order, but not how to reach the guest. */
export const maskEmail = (email: string) => `${email.slice(0, 1)}•••${email.slice(email.lastIndexOf('@'))}`;
export const maskPhone = (phone: string) => `•••• ${phone.replace(/\D/g, '').slice(-3)}`;

export function createOrderReader(db: Database, images: ImageStorage) {
  async function present(orders: OrderRow[]): Promise<OrderResponse[]> {
    if (orders.length === 0) return [];
    const rows = await db
      .selectFrom('order_items as i')
      .innerJoin('product_variants as v', 'v.id', 'i.variant_id')
      .selectAll('i')
      .select('v.product_id')
      .where('i.order_id', 'in', orders.map((o) => o.id))
      .orderBy('i.product_name')
      .orderBy('i.sku')
      .execute();
    const arrangements = await appliedArrangements(db, orders.map((o) => o.id));
    return orders.map((o) => {
      const items = rows.filter((i) => i.order_id === o.id);
      return {
        id: o.id,
        orderNumber: o.order_number,
        status: o.status,
        paymentStatus: o.payment_status,
        cancelReason: o.cancel_reason,
        canCancel: customerCanCancel(o),
        customerName: o.customer_name,
        customerEmail: o.customer_email,
        customerPhone: o.customer_phone,
        shippingAddressSnapshot: {
          recipientName: o.customer_name, phone: o.customer_phone, street: o.shipping_street,
          landmark: o.shipping_landmark, city: o.shipping_city, state: o.delivery_state,
        },
        customerNote: o.customer_note || null,
        paymentMethod: o.payment_method_name,
        payOnDelivery: o.pay_on_delivery,
        isTestOrder: isTestOrder(o),
        expiresAt: o.expires_at?.toISOString() ?? null,
        deliveryMethod: o.delivery_method_name,
        delivery: {
          areaName: o.delivery_area_name, areaCovers: o.delivery_area_covers, description: o.delivery_method_description,
          minDays: o.delivery_min_days, maxDays: o.delivery_max_days,
        },
        carrierName: o.carrier_name,
        trackingNumber: o.tracking_number,
        // Not why, nor what was said: that is for administrators.
        deliveryArrangements: arrangements
          .filter((a) => a.orderId === o.id)
          .map(({ arrangement: a, createdAt }) => ({ type: a.type, newAddress: a.newAddress, ...a.revisedEstimate, createdAt: createdAt.toISOString() })),
        subtotalKobo: o.subtotal_kobo,
        deliveryFeeKobo: o.delivery_fee_kobo,
        totalKobo: o.total_kobo,
        itemCount: items.reduce((count, i) => count + i.quantity, 0),
        items: items.map((i) => ({
          productId: i.product_id,
          variantId: i.variant_id,
          sku: i.sku,
          nameSnapshot: i.product_name,
          options: i.options,
          imageUrlSnapshot: i.image_storage_key ? images.url(i.image_storage_key) : i.image_url,
          unitPriceKobo: i.unit_price_kobo,
          quantity: i.quantity,
          lineTotalKobo: i.line_total_kobo,
        })),
        createdAt: o.created_at.toISOString(),
        updatedAt: o.updated_at.toISOString(),
      };
    });
  }

  const one = async (order: OrderRow | undefined): Promise<OrderResponse> => {
    const [response] = order ? await present([order]) : [];
    if (!response) throw orderNotFound();
    return response;
  };

  return {
    /** Only for an order that the caller has just been given the ID of by the server. */
    get: async (id: string) => one(await db.selectFrom('orders').selectAll().where('id', '=', id).executeTakeFirst()),

    /** The caller must have checked that this browser may see it. */
    async getAsGuest(id: string): Promise<OrderResponse> {
      const order = await one(await db.selectFrom('orders').selectAll().where('id', '=', id).where('user_id', 'is', null).executeTakeFirst());
      const phone = maskPhone(order.customerPhone);
      return { ...order, customerEmail: maskEmail(order.customerEmail), customerPhone: phone, shippingAddressSnapshot: { ...order.shippingAddressSnapshot, phone } };
    },

    async getForCancelling(id: string): Promise<z.infer<typeof cancelCheckResponse>> {
      const { orderNumber, createdAt, itemCount, totalKobo, items } = await this.getAsGuest(id);
      return { orderNumber, createdAt, itemCount, totalKobo, items: items.map((i) => ({ name: i.nameSnapshot, options: i.options, quantity: i.quantity })) };
    },

    /** Another customer's order and one that does not exist look the same. */
    getOwn: async (userId: string, id: string) =>
      one(await db.selectFrom('orders').selectAll().where('id', '=', id).where('user_id', '=', userId).executeTakeFirst()),

    /** Newest first. Orders placed as a guest are not included, even with the same email. */
    listOwn(userId: string, query: z.output<typeof listOrdersQuery>): Promise<Page<OrderResponse>> {
      const own = db
        .selectFrom('orders')
        .where('user_id', '=', userId)
        .$if(query.status !== undefined, (qb) => qb.where('status', '=', query.status ?? 'pending'));
      return paginate(
        query,
        async () => (await own.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()).n,
        async (limit, offset) =>
          present(await own.selectAll().orderBy('created_at', 'desc').orderBy('id').limit(limit).offset(offset).execute()),
      );
    },
  };
}
