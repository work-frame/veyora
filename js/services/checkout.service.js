/**
 * Checkout Service (MOCK PREVIEW ONLY — NO REAL PAYMENTS)
 *
 * IMPORTANT: In production, delivery fees, inventory checks, and order totals
 * MUST be calculated and verified server-side by Claude Code.
 */

import { CONFIG } from '../config.js';
import { getMockDb, saveMockDb, getMockSession, generateId } from '../mock/mock-store.js';
import { cartService } from './cart.service.js';
import { ok, fail } from '../mock/mock-client.js';

function estimateFeeByState(state) {
  if (!state) return 300000;
  if (state === 'Lagos') return 250000; // ₦2,500 preview estimate
  if (state === 'FCT - Abuja' || state === 'Rivers' || state === 'Ogun' || state === 'Oyo') return 350000;
  return 450000; // ₦4,500 preview estimate
}

export const checkoutService = {
  async getDeliveryOptions(state) {
    const standardFee = estimateFeeByState(state);
    return ok([
      {
        id: 'standard',
        label: 'Standard Delivery (Preview Estimate)',
        description: state ? `Estimated 2–5 business days to ${state}. Final rate set by backend.` : 'Select your state for an estimated fee.',
        feeKobo: standardFee,
        estimatedDays: '2–5 business days',
      },
      {
        id: 'express',
        label: 'Express Delivery (Preview Estimate)',
        description: 'Priority dispatch estimate — eligibility confirmed at launch.',
        feeKobo: standardFee + 150000,
        estimatedDays: '1–2 business days',
      },
    ]);
  },

  async placeOrder({ contact, shippingAddress, deliveryOptionId, paymentMethodId, customerNote }) {
    // The cart holds real products, which this mock does not know.
    if (CONFIG.shopSource === 'api') return fail('SERVICE_UNAVAILABLE', 'Checkout is not connected yet, so no order was placed. Your cart is unchanged.');
    const cartRes = await cartService.getCart();
    if (!cartRes.ok || cartRes.data.items.length === 0) {
      return fail('VALIDATION_ERROR', 'Your cart is empty.');
    }

    const db = getMockDb();
    const cart = cartRes.data;

    // Validate mock stock
    for (const item of cart.items) {
      const prod = db.products.find((p) => p.id === item.productId);
      if (!prod || prod.stockQty < item.quantity) {
        return fail('OUT_OF_STOCK', `"${item.name}" does not have enough stock remaining.`);
      }
    }

    const deliveryOptionsRes = await this.getDeliveryOptions(shippingAddress.state);
    const chosenDelivery = deliveryOptionsRes.data.find((d) => d.id === deliveryOptionId) || deliveryOptionsRes.data[0];
    const paymentObj = CONFIG.paymentMethods.find((m) => m.id === paymentMethodId) || CONFIG.paymentMethods[0];
    const session = getMockSession();

    const seq = String(db.nextOrderSeq || 1).padStart(4, '0');
    db.nextOrderSeq = (db.nextOrderSeq || 1) + 1;

    const subtotalKobo = cart.subtotalKobo;
    const deliveryFeeKobo = chosenDelivery.feeKobo;
    const totalKobo = subtotalKobo + deliveryFeeKobo;

    const order = {
      id: generateId('ord'),
      orderNumber: `VYR-DEV-${seq}`,
      userId: session ? session.userId : null,
      customerName: contact.fullName.trim(),
      customerEmail: contact.email.trim().toLowerCase(),
      customerPhone: contact.phone.trim(),
      status: 'pending',
      paymentStatus: 'pending',
      paymentMethod: paymentObj.label,
      paymentReference: null,
      deliveryMethod: chosenDelivery.label,
      shippingAddressSnapshot: {
        recipientName: contact.fullName.trim(),
        phone: contact.phone.trim(),
        street: shippingAddress.street.trim(),
        landmark: (shippingAddress.landmark || '').trim(),
        city: shippingAddress.city.trim(),
        state: shippingAddress.state,
      },
      subtotalKobo,
      deliveryFeeKobo,
      totalKobo,
      itemCount: cart.itemCount,
      items: cart.items.map((item) => ({
        productId: item.productId,
        sku: db.products.find((p) => p.id === item.productId)?.sku || 'SKU',
        nameSnapshot: item.name,
        imageUrlSnapshot: item.imageUrl,
        unitPriceKobo: item.unitPriceKobo,
        quantity: item.quantity,
        lineTotalKobo: item.lineTotalKobo,
      })),
      customerNote: (customerNote || '').trim() || null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // Deduct mock inventory
    for (const item of cart.items) {
      const prod = db.products.find((p) => p.id === item.productId);
      if (prod) prod.stockQty = Math.max(0, prod.stockQty - item.quantity);
    }

    db.orders.unshift(order);
    saveMockDb(db);
    await cartService.clearCart();

    return ok(order);
  },
};
