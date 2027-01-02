import { z } from 'zod';
import {
  confirmRegistrationBody,
  confirmResetBody,
  loginBody,
  registerBody,
  requestResetBody,
  updateProfileBody,
  userResponse,
} from '../modules/auth/auth.schemas.ts';

import { addressOperations } from '../modules/addresses/addresses.operations.ts';
import { cartOperations } from '../modules/cart/cart.operations.ts';
import { catalogOperations } from '../modules/catalog/catalog.operations.ts';
import { contactOperations } from '../modules/contact/contact.operations.ts';
import { checkoutOperations } from '../modules/checkout/checkout.operations.ts';
import { deliveryOperations } from '../modules/delivery/delivery.operations.ts';
import { adminOrderOperations } from '../modules/orders/admin-orders.operations.ts';
import { orderOperations } from '../modules/orders/orders.operations.ts';

type Access = 'public' | 'customer' | 'admin';

export interface Operation {
  method: 'get' | 'post' | 'patch' | 'put' | 'delete';
  path: string;
  summary: string;
  access: Access;
  status: number;
  query?: z.ZodObject;
  body?: z.ZodType;
  data: z.ZodType;
}

const message = z.object({ message: z.string() });

export const OPERATIONS: Operation[] = [
  { method: 'post', path: '/auth/register', summary: 'Start registration; emails a confirmation link. In the staging shop under review: creates the account at once and answers accountReady, also if the address already had one', access: 'public', status: 202, body: registerBody, data: message.extend({ accountReady: z.literal(true).optional() }) },
  { method: 'post', path: '/auth/register/confirm', summary: 'Create the account and sign in', access: 'public', status: 201, body: confirmRegistrationBody, data: userResponse },
  { method: 'post', path: '/auth/login', summary: 'Sign in', access: 'public', status: 200, body: loginBody, data: userResponse },
  { method: 'post', path: '/auth/logout', summary: 'End this session', access: 'public', status: 200, data: z.literal(true) },
  { method: 'get', path: '/auth/session', summary: 'Current user, or null', access: 'public', status: 200, data: z.object({ user: userResponse.nullable() }) },
  { method: 'post', path: '/auth/password-reset', summary: 'Email a reset link if the account exists', access: 'public', status: 202, body: requestResetBody, data: message },
  { method: 'post', path: '/auth/password-reset/confirm', summary: 'Set a new password and end all sessions', access: 'public', status: 200, body: confirmResetBody, data: message },
  { method: 'get', path: '/me', summary: 'Current user', access: 'customer', status: 200, data: userResponse },
  { method: 'patch', path: '/me', summary: 'Update name and phone', access: 'customer', status: 200, body: updateProfileBody, data: userResponse },
  { method: 'get', path: '/admin/session', summary: 'Confirm admin access', access: 'admin', status: 200, data: z.object({ user: userResponse }) },
  ...catalogOperations,
  ...cartOperations,
  ...addressOperations,
  ...deliveryOperations,
  ...contactOperations,
  ...checkoutOperations,
  ...orderOperations,
  ...adminOrderOperations,
];

const errorEnvelope = z.object({
  ok: z.literal(false),
  data: z.null(),
  error: z.object({ code: z.string(), message: z.string(), fieldErrors: z.record(z.string(), z.string()).optional() }),
});

const json = (schema: z.ZodType, io: 'input' | 'output') => {
  const { $schema: _omit, ...rest } = z.toJSONSchema(schema, { io });
  return { 'application/json': { schema: rest } };
};

function parameters(op: Operation): object[] {
  const inPath = [...op.path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({
    name,
    in: 'path',
    required: true,
    schema: name === 'id' ? { type: 'string', format: 'uuid' } : { type: 'string' },
  }));
  const inQuery = Object.entries(op.query ? (z.toJSONSchema(op.query, { io: 'input' }).properties ?? {}) : {}).map(
    ([name, schema]) => ({ name, in: 'query', schema }),
  );
  return [...inPath, ...inQuery];
}

export function buildOpenApiDocument(): object {
  const paths: Record<string, Record<string, object>> = {};
  for (const op of OPERATIONS) {
    const success = z.object({ ok: z.literal(true), data: op.data, error: z.null() });
    (paths[op.path] ??= {})[op.method] = {
      summary: op.summary,
      ...(op.access === 'public' ? {} : { security: [{ session: [] }], description: `Requires role: ${op.access === 'admin' ? 'admin' : 'any signed-in user'}.` }),
      parameters: parameters(op),
      ...(op.body ? { requestBody: { required: true, content: json(op.body, 'input') } } : {}),
      responses: {
        [op.status]: { description: 'Success', content: json(success, 'output') },
        default: { description: 'Error', content: json(errorEnvelope, 'output') },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'Veyora API', version: '0.4.0', description: 'State-changing requests must send an Origin header matching the site.' },
    servers: [{ url: '/api/v1' }],
    paths,
    components: { securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: '__Host-veyora_session' } } },
  };
}
