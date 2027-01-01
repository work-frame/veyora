/**
 * Admin Order Controller. Every action sends the version of the order that is on
 * the screen, so nobody acts on an order that has changed since. Being delivered
 * does not make an order paid: the payment is recorded separately.
 */

import { NIGERIAN_STATES } from '../../config.js';
import { initAdminShell } from '../../components/admin-shell.js';
import { createCheckbox, createField, openFormModal, selectInput, textArea, textInput } from '../../components/admin-form.js';
import { createPaymentBadge, createStatusBadge, createTestBadge, isDueOnDelivery, statusLabel } from '../../components/order-parts.js';
import { createOrderSummary, createOrderTimeline } from '../../components/order-summary.js';
import { createEmptyState, createErrorState } from '../../components/states.js';
import { showToast } from '../../components/toast.js';
import { adminService } from '../../services/admin.service.js';
import { el, replaceContent, formatNaira, formatDateTime, formatOptions, resolveAssetUrl, responsiveImageSrcSet, imageOrFallback } from '../../core/dom.js';
import { getQueryParam } from '../../core/url.js';
import { parseNairaToKobo } from '../../core/validators.js';

const root = document.getElementById('admin-order-detail-root');
const orderId = getQueryParam('id', '');

const STATUS_ACTIONS = { confirmed: 'Accept Order', processing: 'Start Preparing', shipped: 'Mark as Shipped', delivered: 'Mark as Delivered', cancelled: 'Cancel Order', returned: 'Parcel Came Back' };
const EVENT_TITLES = {
  placed: 'Order placed', cancel_requested: 'Guest asked for a cancellation link', dispatch_details: 'Dispatch details', address_corrected: 'Address corrected',
  email_corrected: 'Email address corrected', arrangement: 'Revised delivery arrangement', note: 'Note', access_ended: 'Guest access ended', email_resent: 'Email sent again', restocked: 'Returned units added to the stock',
};
const EMAIL_KINDS = {
  order_received: 'Order received', order_cancelled: 'Order cancelled', cancel_link: 'Cancellation link', order_link: 'New order link', order_shipped: 'Order shipped', delivery_changed: 'Delivery changed',
  order_returned: 'Order not delivered', shop_new_order: 'Alert to the shop: new order',
};
const EMAIL_STATUS = { due: ['badge--warning', 'Waiting'], sent: ['badge--success', 'Sent'], failed: ['badge--danger', 'Failed'], skipped: ['badge--neutral', 'Not needed'] };
const ARRANGEMENT_TYPES = {
  redirection: 'Send the parcel to another address', new_attempt: 'Try to deliver again', outside_area: 'Deliver outside the chosen area', estimate: 'Only the estimate changes',
};
const ANSWERS = { agreed: 'Agreed', informed: 'Was informed', declined: 'Declined', no_answer: 'Did not answer' };
const ACTORS = { customer: 'Customer', guest: 'Guest', administrator: 'Administrator', system: 'Automatic' };

const formatAddress = (a) => `${a.street}${a.landmark ? ` (${a.landmark})` : ''}, ${a.city}${a.state ? `, ${a.state}` : ''}`;
const formatDays = ({ minDays, maxDays }) => `${minDays === maxDays ? minDays : `${minDays} to ${maxDays}`} working days`;
const smallButton = (label, onClick, attrs = {}) => el('button', { type: 'button', className: 'btn btn--soft btn--sm', onClick, ...attrs }, label);
const section = (title, ...children) => el('section', { className: 'card stack' }, el('h2', { className: 'h4' }, title), children);

/** Opens a form for one action. The answer is the whole order, which is then shown. */
function openAction(order, { action, read, message, ...form }) {
  openFormModal({
    ...form,
    submit: async (tools) => {
      const body = await read(tools);
      return body && adminService.changeOrder(order.id, action, body);
    },
    onDone: (changed) => {
      showToast(message, 'success');
      render(changed);
    },
    onOutdated: (reason) => load(reason),
  });
}

function changeStatus(order, status) {
  const { version } = order;
  if (status === 'cancelled') {
    const reason = createField('Reason *', textInput({ maxlength: 300 }), { hint: 'For the shop\'s own history. The customer is not told the reason.' });
    const confirm = createCheckbox('Yes, cancel this order. This cannot be undone.');
    return openAction(order, {
      action: 'status', title: 'Cancel Order', isDanger: true, submitLabel: 'Cancel Order', message: 'The order is cancelled.',
      fields: { reason },
      body: [
        el('p', {}, order.paymentStatus === 'paid' ? 'This order is paid, so a full refund becomes due. Its stock stays reserved until the refund is confirmed.' : 'Its stock can be sold again at once. The customer gets an email.'),
        reason.wrap, confirm.wrap,
      ],
      read: ({ showAlert }) => (confirm.control.checked ? { status, version, reason: reason.control.value, confirm: true } : showAlert('Tick the box to confirm.')),
    });
  }
  if (status === 'returned') {
    const reason = createField('What happened? *', textInput({ maxlength: 300, placeholder: 'e.g. Refused at the door, nobody at the address' }), { hint: 'For the shop\'s own history. The customer is not told the reason.' });
    const confirm = createCheckbox('Yes, close this order as returned. This cannot be undone.');
    return openAction(order, {
      action: 'status', title: 'Parcel Came Back', isDanger: true, submitLabel: 'Close as Returned', message: 'The order is closed as returned.',
      fields: { reason },
      body: [
        el('p', {}, 'Use this when the courier will not try again. To agree on another attempt, record a revised arrangement instead.'),
        el('p', { className: 'text-sm text-secondary' }, 'The customer gets an email. The stock does not change yet: add the units afterwards, once someone has checked them.'),
        reason.wrap, confirm.wrap,
      ],
      read: ({ showAlert }) => (confirm.control.checked ? { status, version, reason: reason.control.value, confirm: true } : showAlert('Tick the box to confirm.')),
    });
  }
  const consequence = {
    confirmed: 'You accept the order, and the customer can no longer cancel it.',
    processing: 'The order is being packed.',
    shipped: `The parcel has left with ${order.carrierName}, tracking number ${order.trackingNumber}. The stock is taken out, the order can no longer be cancelled, and the customer gets an email.`,
    delivered: `The customer has received the parcel.${isDueOnDelivery(order) ? ' This does not mark the order as paid: record the payment afterwards.' : ''}`,
  }[status];
  return openAction(order, {
    action: 'status', title: STATUS_ACTIONS[status], submitLabel: STATUS_ACTIONS[status], message: `The order is now ${statusLabel(status).toLowerCase()}.`,
    body: [el('p', {}, consequence), order.isTestOrder ? el('p', { className: 'text-sm text-secondary' }, 'This is a test order: nothing is really sent.') : null],
    read: () => ({ status, version }),
  });
}

function recordPayment(order) {
  const amount = createField('Amount Received (₦) *', textInput({ inputmode: 'decimal', autocomplete: 'off' }));
  const note = createField('How It Was Received *', textInput({ maxlength: 300, placeholder: 'e.g. Courier transfer, reference 12345' }));
  const confirm = createCheckbox('The shop has received this money. This cannot be undone.');
  openAction(order, {
    action: 'payment', title: 'Record Payment', submitLabel: 'Record Payment', message: 'The payment is recorded.',
    fields: { amountKobo: amount, note },
    body: [el('p', {}, `Due for this order: ${formatNaira(order.totalKobo)}. Record it only when the shop has the money, not when the courier has collected it.`), amount.wrap, note.wrap, confirm.wrap],
    read: ({ showAlert }) => {
      const amountKobo = parseNairaToKobo(amount.control.value);
      if (!amountKobo) return showAlert('Enter the amount received.');
      if (!confirm.control.checked) return showAlert('Tick the box to confirm.');
      return { amountKobo, note: note.control.value, confirm: true, version: order.version };
    },
  });
}

/** Once for each order. Zero is a valid answer for an item that is damaged or missing. */
function restock(order) {
  const units = order.items.map((item) => ({
    item,
    field: createField(
      `${[item.nameSnapshot, formatOptions(item.options)].filter(Boolean).join(', ')}: units fit to sell *`,
      textInput({ type: 'number', min: '0', max: String(item.quantity), step: '1', inputmode: 'numeric' }),
      { hint: `${item.quantity} sent` }
    ),
  }));
  const note = createField('Who checked them, and in what state are they? *', textInput({ maxlength: 300 }));
  openAction(order, {
    action: 'restock', title: 'Add Returned Units to Stock', submitLabel: 'Add to Stock', message: 'The units are in stock again.',
    fields: { note },
    body: [
      el('p', {}, 'Count only what is physically back and can be sold as new. This can be done once for each order.'),
      units.map(({ field }) => field.wrap), note.wrap,
    ],
    read: () => {
      let isComplete = true;
      const items = units.map(({ item, field }) => {
        const quantity = Number(field.control.value);
        if (field.control.value === '' || !Number.isInteger(quantity) || quantity < 0 || quantity > item.quantity) {
          field.setError(`Enter a number from 0 to ${item.quantity}.`);
          isComplete = false;
        }
        return { variantId: item.variantId, quantity };
      });
      return isComplete ? { items, note: note.control.value, version: order.version } : null;
    },
  });
}

function editDispatch(order) {
  const carrierName = createField('Carrier', textInput({ maxlength: 100, value: order.carrierName || '' }));
  const trackingNumber = createField('Tracking Number', textInput({ maxlength: 100, value: order.trackingNumber || '', className: 'input font-mono' }));
  openAction(order, {
    action: 'dispatch-details', title: 'Dispatch Details', message: 'Dispatch details saved.', fields: { carrierName, trackingNumber },
    body: [el('p', { className: 'text-sm text-secondary' }, 'Customers see both. They are needed before the order can be marked as shipped.'), carrierName.wrap, trackingNumber.wrap],
    read: () => ({ carrierName: carrierName.control.value.trim() || null, trackingNumber: trackingNumber.control.value.trim() || null, version: order.version }),
  });
}

function correctAddress(order) {
  const { street, landmark, city } = order.shippingAddressSnapshot;
  const fields = {
    street: createField('Street Address', textInput({ maxlength: 200, value: street })),
    landmark: createField('Landmark', textInput({ maxlength: 200, value: landmark })),
    city: createField('City / Town', textInput({ maxlength: 100, value: city })),
    phone: createField('Phone', textInput({ type: 'tel', maxlength: 30, value: order.customerPhone })),
    reason: createField('Reason *', textInput({ maxlength: 300, placeholder: 'e.g. Customer called: wrong house number' })),
  };
  const requested = createCheckbox('The customer asked for this.');
  const within = createCheckbox(`The address is still inside "${order.delivery.areaName}"${order.delivery.areaCovers ? ` (${order.delivery.areaCovers})` : ''}.`);
  openAction(order, {
    action: 'address-correction', title: 'Correct Address', message: 'Address corrected.', fields,
    body: [el('p', { className: 'text-sm text-secondary' }, 'State, delivery area and fee never change. Old and new values are kept in the history.'), Object.values(fields).map((f) => f.wrap), requested.wrap, within.wrap],
    read: ({ showAlert }) => {
      if (!requested.control.checked) return showAlert('An address can be corrected only at the customer\'s request.');
      if (!within.control.checked) return showAlert('Outside the area, record a revised arrangement or cancel the order instead.');
      return { ...Object.fromEntries(Object.entries(fields).map(([name, f]) => [name, f.control.value])), requestedByCustomer: true, withinDeliveryArea: true, version: order.version };
    },
  });
}

function correctEmail(order) {
  const email = createField('Email Address', textInput({ type: 'email', maxlength: 254, value: order.customerEmail }));
  const reason = createField('Reason *', textInput({ maxlength: 300 }));
  openAction(order, {
    action: 'contact-email', title: 'Correct Email Address', message: 'Email address corrected.', fields: { email, reason },
    body: [el('p', { className: 'text-sm text-secondary' }, 'All earlier links to this order stop working, and a new one goes to the corrected address.'), email.wrap, reason.wrap],
    read: () => ({ email: email.control.value, reason: reason.control.value, version: order.version }),
  });
}

function recordArrangement(order) {
  const types = order.status === 'shipped' ? ['redirection', 'new_attempt', 'estimate'] : ['outside_area', 'estimate'];
  const number = (value) => textInput({ type: 'number', min: '1', max: '365', value: String(value) });
  const now = new Date();
  const localNow = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const fields = {
    type: createField('What changes?', selectInput(types.map((t) => [t, ARRANGEMENT_TYPES[t]]), types[0])),
    reason: createField('Reason *', textInput({ maxlength: 300 })),
    'newAddress.street': createField('New Street Address', textInput({ maxlength: 200 })),
    'newAddress.landmark': createField('New Landmark', textInput({ maxlength: 200 })),
    'newAddress.city': createField('New City / Town', textInput({ maxlength: 100 })),
    'newAddress.state': createField('New State', selectInput(NIGERIAN_STATES.map((s) => [s, s]), order.shippingAddressSnapshot.state)),
    courierConfirmation: createField('Courier\'s Confirmation', textInput({ maxlength: 300, placeholder: 'Who confirmed the new address, and when' })),
    'revisedEstimate.minDays': createField('Shortest Time (working days)', number(order.delivery.minDays)),
    'revisedEstimate.maxDays': createField('Longest Time (working days)', number(order.delivery.maxDays)),
    'customer.answer': createField('Customer\'s Answer', selectInput([['', 'Choose'], ...Object.entries(ANSWERS)])),
    'customer.contactedBy': createField('Contacted By', selectInput([['phone', 'Phone'], ['email', 'Email']], 'phone')),
    'customer.contactedAt': createField('Contacted At', textInput({ type: 'datetime-local', max: localNow, value: localNow })),
    'customer.summary': createField('What was said *', textArea('', { maxlength: 500, placeholder: 'What the customer said, or how you tried to reach them' })),
  };
  const value = (name) => fields[name].control.value;
  const hasNewAddress = createCheckbox('There is a new address');
  const address = el('div', { className: 'stack' }, ['newAddress.street', 'newAddress.landmark', 'newAddress.city', 'newAddress.state'].map((name) => fields[name].wrap));
  const needsAddress = () => value('type') === 'redirection' || (value('type') === 'outside_area' && hasNewAddress.control.checked);
  const sync = () => {
    hasNewAddress.wrap.hidden = value('type') !== 'outside_area';
    address.hidden = !needsAddress();
    fields.courierConfirmation.wrap.hidden = value('type') !== 'redirection';
  };
  fields.type.control.addEventListener('change', sync);
  hasNewAddress.control.addEventListener('change', sync);
  sync();

  openAction(order, {
    action: 'delivery-arrangements', title: 'Revised Delivery Arrangement', submitLabel: 'Record', message: 'The arrangement is recorded.', fields,
    body: [
      el('p', { className: 'text-sm text-secondary' }, `The delivery fee stays ${formatNaira(order.deliveryFeeKobo)}. The shop pays any extra cost. If the customer declined or did not answer, this is only a record: nothing changes and no email is sent.`),
      fields.type.wrap, fields.reason.wrap, hasNewAddress.wrap, address, fields.courierConfirmation.wrap,
      el('div', { className: 'admin-form-2' }, fields['revisedEstimate.minDays'].wrap, fields['revisedEstimate.maxDays'].wrap),
      el('p', { className: 'text-xs text-muted' }, 'Counted from the day after the order was confirmed, like the original estimate.'),
      fields['customer.answer'].wrap, el('div', { className: 'admin-form-2' }, fields['customer.contactedBy'].wrap, fields['customer.contactedAt'].wrap), fields['customer.summary'].wrap,
    ],
    read: () => {
      if (!value('customer.answer')) return void fields['customer.answer'].setError('Say what the customer answered.');
      if (!value('customer.contactedAt')) return void fields['customer.contactedAt'].setError('Say when the customer was contacted.');
      return {
        type: value('type'),
        reason: value('reason'),
        ...(needsAddress() ? { newAddress: { street: value('newAddress.street'), landmark: value('newAddress.landmark'), city: value('newAddress.city'), state: value('newAddress.state') } } : {}),
        ...(value('type') === 'redirection' ? { courierConfirmation: value('courierConfirmation') } : {}),
        revisedEstimate: { minDays: Number(value('revisedEstimate.minDays')), maxDays: Number(value('revisedEstimate.maxDays')) },
        customer: {
          answer: value('customer.answer'),
          contactedBy: value('customer.contactedBy'),
          // The field has no seconds, which could make "now" earlier than an order placed in this minute.
          contactedAt: (value('customer.contactedAt') === localNow ? now : new Date(value('customer.contactedAt'))).toISOString(),
          summary: value('customer.summary'),
        },
        version: order.version,
      };
    },
  });
}

function addNote(order) {
  const note = createField('Note *', textArea('', { maxlength: 500 }), { hint: 'Only administrators see it. It cannot be changed later.' });
  openAction(order, { action: 'notes', title: 'Add Note', submitLabel: 'Add Note', message: 'Note added.', fields: { note }, body: [note.wrap], read: () => ({ note: note.control.value }) });
}

function endAccess(order) {
  const reason = createField('Reason *', textInput({ maxlength: 300, placeholder: 'e.g. The link was forwarded' }));
  openAction(order, {
    action: 'revoke-access', title: 'End Guest Access', submitLabel: 'End Access', isDanger: true, message: 'Guest access ended.', fields: { reason },
    body: [el('p', {}, 'Every link and browser that can open this order stops working. The guest can ask for a new link with the order number and email.'), reason.wrap],
    read: () => ({ reason: reason.control.value }),
  });
}

async function resendEmail(order, emailId, button) {
  button.disabled = true;
  const res = await adminService.changeOrder(order.id, 'emails', { emailId });
  if (res.ok) {
    showToast('The email is sent again.', 'success');
    render(res.data);
    return;
  }
  button.disabled = false;
  showToast(res.error.message, 'error');
}

/** The values an event kept, as lines of text. */
function describeEvent({ kind, from, to, details }) {
  if (kind === 'dispatch_details') return [`${details.from.carrierName || '—'} / ${details.from.trackingNumber || '—'} → ${details.to.carrierName || '—'} / ${details.to.trackingNumber || '—'}`];
  if (kind === 'address_corrected') return [`Before: ${formatAddress(details.from)}, ${details.from.phone}`, `After: ${formatAddress(details.to)}, ${details.to.phone}`];
  if (kind === 'email_corrected') return [`${details.from.email} → ${details.to.email}`];
  if (kind === 'email_resent') return [EMAIL_KINDS[details.kind] || details.kind];
  if (kind === 'restocked') return details.items.map((i) => `${i.sku}: ${i.returned} of ${i.sent} added`);
  if (kind === 'arrangement') {
    return [
      `${ARRANGEMENT_TYPES[details.type]}: ${details.decision === 'applied' ? 'applied' : 'only recorded, not applied'}`,
      details.newAddress ? `New address: ${formatAddress(details.newAddress)}` : null,
      `Estimate: ${formatDays(details.originalEstimate)} → ${formatDays(details.revisedEstimate)}`,
      details.courierConfirmation ? `Courier: ${details.courierConfirmation}` : null,
      `Customer, by ${details.communication.contactedBy} on ${formatDateTime(details.communication.contactedAt)}: ${ANSWERS[details.answer]}. ${details.communication.summary}`,
    ].filter(Boolean);
  }
  return [];
}

function createHistory(order) {
  return section(
    'History',
    [...order.history].reverse().map((event) => {
      const title = event.kind === 'status' || event.kind === 'payment'
        ? `${event.kind === 'status' ? 'Status' : 'Payment'}: ${statusLabel(event.from)} → ${statusLabel(event.to)}`
        : EVENT_TITLES[event.kind];
      return el(
        'div',
        { className: 'admin-log-item' },
        el('div', { className: 'admin-log-item__head' }, el('strong', {}, title), el('span', { className: 'text-xs text-muted' }, formatDateTime(event.createdAt))),
        describeEvent(event).map((line) => el('div', {}, line)),
        event.note ? el('div', {}, event.note) : null,
        el('div', { className: 'text-xs text-muted' }, event.actor.fullName ? `${event.actor.fullName} (${ACTORS[event.actor.kind].toLowerCase()})` : ACTORS[event.actor.kind])
      );
    })
  );
}

function createEmails(order) {
  return section(
    'Emails',
    order.emails.length === 0 ? el('p', { className: 'text-sm text-secondary' }, 'None yet.') : null,
    order.emails.map((email) => {
      const resend = smallButton('Send Again', () => resendEmail(order, email.id, resend));
      return el(
        'div',
        { className: 'admin-log-item' },
        el('div', { className: 'admin-log-item__head' }, el('strong', {}, EMAIL_KINDS[email.kind]), el('span', { className: `badge ${EMAIL_STATUS[email.status][0]}` }, EMAIL_STATUS[email.status][1])),
        el('div', { className: 'text-xs text-muted' }, `${formatDateTime(email.finishedAt || email.createdAt)} · ${email.attempts} ${email.attempts === 1 ? 'attempt' : 'attempts'}${email.lastError ? ` · ${email.lastError}` : ''}`),
        email.canResend ? resend : null
      );
    })
  );
}

function createActions(order) {
  const canShip = order.carrierName && order.trackingNumber;
  return section(
    'Next Step',
    order.canRecordPayment ? el('p', { className: 'text-sm text-secondary' }, `${formatNaira(order.totalKobo)} is still to be recorded as received.`) : null,
    order.canRecordPayment ? el('button', { type: 'button', className: 'btn btn--block btn--primary', onClick: () => recordPayment(order) }, 'Record Payment') : null,
    order.canRestock ? el('p', { className: 'text-sm text-secondary' }, 'Once someone has checked the returned goods, add what can be sold again.') : null,
    order.canRestock ? el('button', { type: 'button', className: 'btn btn--block btn--primary', onClick: () => restock(order) }, 'Add Returned Units to Stock') : null,
    order.nextStatuses.length === 0 && !order.canRecordPayment && !order.canRestock ? el('p', { className: 'text-sm text-secondary' }, 'Nothing more to do: this is a final status.') : null,
    order.status === 'pending' && !order.nextStatuses.includes('confirmed') ? el('p', { className: 'text-sm text-secondary' }, 'It is confirmed by itself once its payment has been verified.') : null,
    order.nextStatuses.map((status) => {
      const isBlocked = status === 'shipped' && !canShip;
      return [
        isBlocked ? el('p', { className: 'text-sm text-secondary' }, 'Enter the carrier and tracking number before marking it as shipped.') : null,
        el('button', { type: 'button', className: `btn btn--block ${['cancelled', 'returned'].includes(status) ? 'btn--danger' : 'btn--primary'}`, disabled: isBlocked, onClick: () => changeStatus(order, status) }, STATUS_ACTIONS[status]),
      ];
    })
  );
}

function createDelivery(order) {
  const beforeDispatch = ['pending', 'confirmed', 'processing'].includes(order.status);
  const isGuest = order.userId === null;
  const applied = order.deliveryArrangements.at(-1);
  const lastAddress = order.deliveryArrangements.findLast((a) => a.newAddress)?.newAddress;
  return section(
    'Customer & Delivery',
    el('p', { className: 'text-sm', style: { fontWeight: '600' } }, order.customerName, isGuest ? ' (guest)' : ''),
    el('p', { className: 'text-sm text-secondary wrap-anywhere' }, `${order.customerEmail} · ${order.customerPhone}`),
    el('p', { className: 'text-sm' }, formatAddress(order.shippingAddressSnapshot)),
    lastAddress ? el('p', { className: 'alert alert--warning text-sm' }, `Deliver to the new address: ${formatAddress(lastAddress)}`) : null,
    el('p', { className: 'text-sm text-secondary' }, `${order.deliveryMethod}, to ${order.delivery.areaName}${order.delivery.areaCovers ? ` (${order.delivery.areaCovers})` : ''}`),
    el('p', { className: 'text-sm text-secondary' }, `Estimate: ${formatDays(applied || order.delivery)} after confirmation${applied ? ' (revised)' : ''}`),
    order.customerNote ? el('p', { className: 'text-sm' }, `Customer's note: "${order.customerNote}"`) : null,
    el('p', { className: 'text-sm' }, 'Carrier: ', el('strong', {}, order.carrierName || '—'), ' · Tracking: ', el('strong', { className: 'font-mono' }, order.trackingNumber || '—')),
    el(
      'div',
      { className: 'cluster' },
      order.status !== 'cancelled' ? smallButton('Dispatch Details', () => editDispatch(order)) : null,
      beforeDispatch ? smallButton('Correct Address', () => correctAddress(order)) : null,
      isGuest ? smallButton('Correct Email', () => correctEmail(order)) : null,
      ['confirmed', 'processing', 'shipped'].includes(order.status) ? smallButton('Revised Arrangement', () => recordArrangement(order)) : null
    ),
    order.guestAccess
      ? el(
          'div',
          { className: 'cluster', style: { justifyContent: 'space-between' } },
          el('span', { className: 'text-xs text-muted' }, `Can open this order now: ${order.guestAccess.links} emailed links, ${order.guestAccess.browsers} browsers`),
          order.guestAccess.links + order.guestAccess.browsers > 0 ? smallButton('End Guest Access', () => endAccess(order)) : null
        )
      : null
  );
}

function render(order, notice = '') {
  replaceContent(
    root,
    el(
      'div',
      { className: 'stack' },
      notice ? el('div', { className: 'alert alert--warning', role: 'alert' }, `${notice} This is the order as it is now.`) : null,
      order.isTestOrder
        ? el('div', { className: 'alert alert--danger', role: 'status' }, 'Test order: no payment was taken, nothing must be sent, and the delivery fee is a demonstration value.')
        : null,
      el(
        'section',
        { className: 'card stack' },
        el(
          'div',
          { className: 'cluster', style: { justifyContent: 'space-between' } },
          el('div', {}, el('h2', { className: 'h3 font-mono' }, order.orderNumber), el('span', { className: 'text-xs text-muted' }, `Placed ${formatDateTime(order.createdAt)}`)),
          el('div', { className: 'cluster' }, createTestBadge(order), createStatusBadge(order.status), createPaymentBadge(order))
        ),
        createOrderTimeline(order.status),
        order.status === 'pending' && order.expiresAt ? el('p', { className: 'text-sm text-secondary' }, `Without payment by ${formatDateTime(order.expiresAt)}, it is cancelled.`) : null
      ),
      el(
        'div',
        { className: 'admin-form-grid' },
        el(
          'div',
          { className: 'stack', style: { minWidth: '0' } },
          section(
            'Items',
            order.items.map((item) =>
              el(
                'div',
                { className: 'order-line-item' },
                imageOrFallback(item.imageUrlSnapshot, item.nameSnapshot, {
                  src: resolveAssetUrl(item.imageUrlSnapshot, '../'), width: 60, height: 75, srcset: responsiveImageSrcSet(item.imageUrlSnapshot, [160, 320], '../'), sizes: '60px',
                }),
                el(
                  'div',
                  { style: { minWidth: '0' } },
                  el('div', { className: 'text-sm', style: { fontWeight: '600' } }, item.nameSnapshot),
                  formatOptions(item.options) ? el('div', { className: 'text-sm' }, formatOptions(item.options)) : null,
                  el('div', { className: 'text-xs text-muted font-mono' }, item.sku),
                  el('div', { className: 'text-xs text-secondary tabular-nums' }, `${formatNaira(item.unitPriceKobo)} × ${item.quantity}`)
                ),
                el('strong', { className: 'text-sm tabular-nums' }, formatNaira(item.lineTotalKobo))
              )
            )
          ),
          createHistory(order)
        ),
        el(
          'div',
          { className: 'stack' },
          createActions(order),
          createDelivery(order),
          createOrderSummary({ title: 'Totals', subtotalKobo: order.subtotalKobo, deliveryFeeKobo: order.deliveryFeeKobo, totalKobo: order.totalKobo, note: `Payment method: ${order.paymentMethod}` }),
          createEmails(order),
          smallButton('Add Note', () => addNote(order))
        )
      )
    )
  );
}

async function load(notice = '') {
  if (!root.hasChildNodes()) replaceContent(root, el('p', { className: 'text-secondary', role: 'status' }, 'Loading…'));
  const res = orderId ? await adminService.getOrder(orderId) : { ok: false, error: { code: 'NOT_FOUND' } };
  if (res.ok) return render(res.data, notice);
  if (['NOT_FOUND', 'VALIDATION_ERROR'].includes(res.error.code)) {
    return replaceContent(root, createEmptyState({ iconName: 'clipboard', title: 'Order not found', message: 'Choose an order from the list.', actionLabel: 'Back to Orders', actionHref: 'orders.html' }));
  }
  return replaceContent(root, createErrorState({ message: res.error.message, onRetry: () => load() }));
}

initAdminShell({
  activeSection: 'orders',
  pageTitle: 'Order',
  headerActions: el('a', { href: 'orders.html', className: 'btn btn--ghost btn--sm' }, 'Back to Orders'),
});
load();
