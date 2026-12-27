import type { Operation } from '../../http/openapi.ts';
import { addItemBody, cartResponse, mergeResponse, updateItemBody } from './cart.schemas.ts';

export const cartOperations: Operation[] = [
  { method: 'get', path: '/cart', summary: 'The caller\'s cart, with current prices and stock', access: 'public', status: 200, data: cartResponse },
  { method: 'delete', path: '/cart', summary: 'Empty the cart', access: 'public', status: 200, data: cartResponse },
  { method: 'post', path: '/cart/items', summary: 'Add a variant. Send an Idempotency-Key header to make retries safe.', access: 'public', status: 201, body: addItemBody, data: cartResponse },
  { method: 'patch', path: '/cart/items/{id}', summary: 'Set the quantity; id is the variant', access: 'public', status: 200, body: updateItemBody, data: cartResponse },
  { method: 'delete', path: '/cart/items/{id}', summary: 'Remove an item; id is the variant', access: 'public', status: 200, data: cartResponse },
  { method: 'post', path: '/cart/merge', summary: 'Move this browser\'s guest cart into the account', access: 'customer', status: 200, data: mergeResponse },
];
