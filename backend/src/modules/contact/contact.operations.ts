import type { Operation } from '../../http/openapi.ts';
import { contactBody, contactResponse, contactStatus } from './contact.schemas.ts';

export const contactOperations: Operation[] = [
  { method: 'get', path: '/contact', summary: 'Whether messages can be sent', access: 'public', status: 200, data: contactStatus },
  { method: 'post', path: '/contact', summary: 'Send the shop a message by email. Succeeds only once the mail server has accepted it.', access: 'public', status: 200, body: contactBody, data: contactResponse },
];
