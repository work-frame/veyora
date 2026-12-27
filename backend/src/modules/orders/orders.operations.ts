import type { Operation } from '../../http/openapi.ts';
import {
  acceptedResponse, cancelCheckResponse, cancelConfirmBody, cancelledResponse, cancelOrderBody, linkBody, orderPage, orderResponse, requestLinkBody,
} from './orders.schemas.ts';

export const orderOperations: Operation[] = [
  { method: 'get', path: '/orders', summary: 'The caller\'s orders, newest first. Filter by status.', access: 'customer', status: 200, data: orderPage },
  { method: 'get', path: '/orders/{id}', summary: 'One of the caller\'s orders. Also for a guest whose browser holds its view cookie.', access: 'customer', status: 200, data: orderResponse },
  { method: 'post', path: '/orders/{id}/cancel', summary: 'Cancel an unpaid order and return its stock', access: 'customer', status: 200, body: cancelOrderBody, data: orderResponse },
  { method: 'post', path: '/orders/access', summary: 'Guest: exchange an emailed link for a view cookie', access: 'public', status: 200, body: linkBody, data: orderResponse },
  { method: 'post', path: '/orders/access/request', summary: 'Guest: email a new link. The answer never says whether the order exists.', access: 'public', status: 202, body: requestLinkBody, data: acceptedResponse },
  { method: 'post', path: '/orders/{id}/cancel-request', summary: 'Guest with a view cookie: email a cancellation link', access: 'customer', status: 202, data: acceptedResponse },
  { method: 'post', path: '/orders/cancel-check', summary: 'Guest: what a cancellation link is about. Changes nothing.', access: 'public', status: 200, body: linkBody, data: cancelCheckResponse },
  { method: 'post', path: '/orders/cancel-confirm', summary: 'Guest: cancel with the emailed link, once', access: 'public', status: 200, body: cancelConfirmBody, data: cancelledResponse },
];
