import type { Operation } from '../../http/openapi.ts';
import {
  adminOrderPage, adminOrderResponse, adminOrdersQuery, arrangementBody, changeStatusBody, correctAddressBody, correctEmailBody, dispatchDetailsBody,
  endAccessBody, noteBody, recordPaymentBody, resendEmailBody, restockBody,
} from './admin-orders.schemas.ts';

const action = (path: string, summary: string, body: NonNullable<Operation['body']>): Operation =>
  ({ method: 'post', path: `/admin/orders/{id}/${path}`, summary, access: 'admin', status: 200, body, data: adminOrderResponse });

export const adminOrderOperations: Operation[] = [
  { method: 'get', path: '/admin/orders', summary: 'All orders. Search and filter.', access: 'admin', status: 200, query: adminOrdersQuery, data: adminOrderPage },
  { method: 'get', path: '/admin/orders/{id}', summary: 'One order with its history and emails', access: 'admin', status: 200, data: adminOrderResponse },
  action('status', 'Move an order on, cancel it, or mark its parcel as returned', changeStatusBody),
  action('payment', 'Record that a delivered pay-on-delivery order has been paid in full', recordPaymentBody),
  action('restock', 'Add units of a returned order to the stock again, once', restockBody),
  action('dispatch-details', 'Enter or correct carrier and tracking number', dispatchDetailsBody),
  action('address-correction', 'Correct street, landmark, city or phone before dispatch, at the customer\'s request', correctAddressBody),
  action('contact-email', 'Correct a guest\'s email address. Ends all access and sends a new link.', correctEmailBody),
  action('delivery-arrangements', 'Record a revised delivery arrangement and the customer\'s answer', arrangementBody),
  action('notes', 'Add an internal note', noteBody),
  action('revoke-access', 'End every guest link and browser access', endAccessBody),
  action('emails', 'Send an email again that could not be sent', resendEmailBody),
];
