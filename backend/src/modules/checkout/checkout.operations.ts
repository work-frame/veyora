import type { Operation } from '../../http/openapi.ts';
import { orderResponse } from '../orders/orders.schemas.ts';
import { placeOrderBody, quoteBody, quoteResponse } from './checkout.schemas.ts';

export const checkoutOperations: Operation[] = [
  { method: 'post', path: '/checkout/quote', summary: 'The exact cost of the caller\'s cart. Reserves nothing.', access: 'public', status: 200, body: quoteBody, data: quoteResponse },
  { method: 'post', path: '/orders', summary: 'Place the quoted order. Requires an Idempotency-Key header; a repeat returns the same order.', access: 'public', status: 201, body: placeOrderBody, data: orderResponse },
];
