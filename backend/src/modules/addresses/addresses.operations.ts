import { z } from 'zod';
import type { Operation } from '../../http/openapi.ts';
import { addressResponse, createAddressBody, updateAddressBody } from './addresses.schemas.ts';

export const addressOperations: Operation[] = [
  { method: 'get', path: '/addresses', summary: 'The caller\'s saved addresses, default first', access: 'customer', status: 200, data: z.array(addressResponse) },
  { method: 'post', path: '/addresses', summary: 'Save an address. The first is always the default.', access: 'customer', status: 201, body: createAddressBody, data: addressResponse },
  { method: 'patch', path: '/addresses/{id}', summary: 'Change the fields sent', access: 'customer', status: 200, body: updateAddressBody, data: addressResponse },
  { method: 'delete', path: '/addresses/{id}', summary: 'Delete an address. If it was the default, the oldest one left takes over.', access: 'customer', status: 200, data: z.literal(true) },
];
