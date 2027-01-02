/**
 * Checkout Page Controller. Everything shown about cost comes from the server's
 * quote, and only a quote the customer has seen can be ordered.
 */

import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { createCombobox } from '../components/combobox.js';
import { icon } from '../components/icons.js';
import { createOrderSummary } from '../components/order-summary.js';
import { forReview, NO_PAYMENT } from '../components/review-notice.js';
import { createEmptyState, createErrorState } from '../components/states.js';
import { authService } from '../services/auth.service.js';
import { addressService } from '../services/address.service.js';
import { checkoutService } from '../services/checkout.service.js';
import { el, replaceContent, formatNaira, formatOptions, resolveAssetUrl, responsiveImageSrcSet, imageOrFallback } from '../core/dom.js';
import { isValidEmail, isValidNigerianPhone, isNonEmpty } from '../core/validators.js';

/** Offered only by a development server. */
const TEST_METHOD = 'test_order';
const PAY_ON_DELIVERY_TEXT = forReview('Nothing is charged, now or later, and nothing will be delivered.', 'Nothing is charged now. We confirm your order, and you pay the full amount when your parcel arrives.');
const NO_DELIVERY = 'Delivery is not available yet. Your cart is kept.';
const SIGN_IN = './login.html?next=./checkout.html';

const root = document.getElementById('checkout-root');

const showEmpty = () =>
  replaceContent(
    root,
    createEmptyState({
      iconName: 'cart',
      title: 'Your cart is empty',
      message: 'Add items to your cart before proceeding to checkout. If you have just ordered, look in your order history or your email.',
      actionLabel: 'Shop Catalog',
      actionHref: './shop.html',
    })
  );

const showSessionEnded = () =>
  replaceContent(
    root,
    createEmptyState({
      iconName: 'user',
      title: 'Please sign in again',
      message: 'Your session has ended, so no order was placed. Your cart is kept.',
      actionLabel: 'Sign In',
      actionHref: SIGN_IN,
    })
  );

/** Whether someone who was signed in when the page opened no longer is. */
async function hasSessionEnded(user) {
  if (!user) return false;
  const res = await authService.getCurrentUser();
  return res.ok && res.data?.id !== user.id;
}

async function start() {
  replaceContent(root, el('p', { className: 'text-secondary', role: 'status' }, 'Loading checkout…'));
  const [quoteRes, userRes, areasRes] = await Promise.all([
    checkoutService.getQuote(), authService.getCurrentUser(), checkoutService.listDeliveryAreas(),
  ]);
  const failed = [quoteRes, userRes, areasRes].find((res) => !res.ok);
  if (failed) {
    replaceContent(root, createErrorState({ title: 'Unable to load checkout', message: failed.error.message, onRetry: start }));
    return;
  }
  if (quoteRes.data.items.length === 0) return showEmpty();
  const user = userRes.data;
  // Without them the customer can still type the address.
  const addressRes = user ? await addressService.listAddresses() : null;
  renderCheckout({ quote: quoteRes.data, user, states: areasRes.data.states, addresses: addressRes?.ok ? addressRes.data : [] });
}

function renderCheckout({ quote: firstQuote, user, states: firstStates, addresses }) {
  let quote = firstQuote;
  let states = firstStates;
  let areaId = '';
  let methodId = '';
  let paymentId = quote.paymentMethods.length === 1 ? quote.paymentMethods[0].id : '';
  let latestQuote = 0;
  let isQuoting = false;
  let isPlacing = false;
  let hasQuoteFailed = false;

  const fields = {};
  /** `hint` is a text or an element. `wrap` is what to show when the control is part of something larger. */
  const createField = (name, label, control, { required = true, hint = '', wrap = control } = {}) => {
    const error = el('p', { id: `co-err-${name}`, className: 'field__error', hidden: true });
    const hintEl = typeof hint === 'string' && hint ? el('p', { className: 'field__hint' }, hint) : hint || null;
    if (hintEl) hintEl.id = `co-hint-${name}`;
    control.id = `co-${name}`;
    control.setAttribute('aria-describedby', [hintEl?.id, error.id].filter(Boolean).join(' '));
    if (required) control.setAttribute('aria-required', 'true');
    fields[name] = { control, error };
    return el(
      'div',
      { className: 'field' },
      el('label', { for: control.id, className: 'field__label' }, label, required ? el('span', { className: 'field__required' }, '*') : null),
      wrap,
      hintEl,
      error
    );
  };
  const input = (attrs) => el('input', { type: 'text', className: 'input', ...attrs });
  const FIX_FIELDS = 'Please fix the highlighted fields.';
  /** An error goes away as soon as its field is changed, and the general message with the last of them. */
  const clearError = (target) => {
    const field = Object.values(fields).find(({ control }) => control.contains(target));
    if (!field || field.error.hidden) return;
    field.control.setAttribute('aria-invalid', 'false');
    field.error.hidden = true;
    if (alertBox.textContent === FIX_FIELDS && Object.values(fields).every(({ error }) => error.hidden)) showAlert('');
  };
  const showErrors = (errors) => {
    for (const [name, { control, error }] of Object.entries(fields)) {
      const message = errors[name] || '';
      control.setAttribute('aria-invalid', message ? 'true' : 'false');
      error.textContent = message;
      error.hidden = !message;
    }
    const first = Object.keys(fields).find((name) => errors[name]);
    if (!first) return;
    const { control } = fields[first];
    (control.matches('input, select, textarea') ? control : control.querySelector('input') || control).focus();
  };

  const fullName = input({ maxlength: 120, placeholder: 'e.g. Amina Okonkwo', autocomplete: 'name', value: user?.fullName || '' });
  const phone = input({ type: 'tel', maxlength: 30, placeholder: '0803 123 4567', autocomplete: 'tel', value: user?.phone || '' });
  const email = input({ type: 'email', maxlength: 254, placeholder: 'you@example.com', autocomplete: 'email', value: user?.email || '', disabled: Boolean(user) });
  const street = input({ maxlength: 200, placeholder: 'House number and street name', autocomplete: 'street-address' });
  const landmark = input({ maxlength: 200, placeholder: 'e.g. Opposite Central Mall' });
  const city = input({ maxlength: 100, placeholder: 'e.g. Ikeja, Lekki, Maitama', autocomplete: 'address-level2' });
  const note = el('textarea', { className: 'textarea', maxlength: 500, placeholder: 'Optional delivery directions…', style: { minHeight: '84px' } });
  const stateBox = createCombobox({
    label: 'States we deliver to',
    describeCount: (n) => `${n} ${n === 1 ? 'state' : 'states'} available.`,
    describeNoMatch: (search) => `We don't deliver to a state matching '${search}'.`,
    onChange: () => { areaId = ''; methodId = ''; clearError(stateBox.input); fillAreas(); updateQuote(); },
  });
  const areaSelect = el('select', { className: 'select' });
  const methods = el('div', { className: 'stack', role: 'radiogroup', 'aria-label': 'Delivery method' });
  const payments = el('div', { className: 'stack', role: 'radiogroup', 'aria-label': 'Payment method' });
  const areaNote = el('p', { className: 'field__hint', 'aria-live': 'polite' });
  const noDelivery = el(
    'div',
    { className: 'alert alert--warning', role: 'status', hidden: true },
    icon('truck'),
    el('div', {}, el('strong', {}, NO_DELIVERY), el('p', {}, 'We do not deliver to any state at the moment, so an order cannot be placed.'))
  );
  const alertBox = el('div', { role: 'alert', hidden: true });
  const submitBtn = el('button', { type: 'submit', className: 'btn btn--primary btn--lg btn--block' });
  const summaryDesktop = el('div', { className: 'desktop-only-summary sticky-summary', 'aria-live': 'polite' });
  const summaryMobile = el('div', { className: 'summary-accordion__body' });
  const summaryMobileCount = el('span', { className: 'text-xs text-secondary' });
  const summaryMobileTotal = el('span', { className: 'summary-accordion__total tabular-nums' });
  const finalTotal = el('div', { className: 'checkout-total' });
  const itemCount = () => quote.items.reduce((count, item) => count + item.quantity, 0);

  const showAlert = (message, type = 'danger') => {
    alertBox.hidden = !message;
    alertBox.className = `alert alert--${type}`;
    replaceContent(alertBox, message);
  };

  const radioCard = ({ group, value, checked, title, price, text, onChange }) =>
    el(
      'label',
      { className: 'radio-card' },
      el('input', { type: 'radio', name: group, value, checked, onChange }),
      el(
        'div',
        { style: { flex: '1', minWidth: '0' } },
        el(
          'div',
          { style: { display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' } },
          el('strong', { className: 'text-sm' }, title),
          price ? el('strong', { className: 'text-sm tabular-nums' }, price) : null
        ),
        text ? el('p', { className: 'text-xs text-secondary', style: { marginTop: '2px' } }, text) : null
      )
    );

  const describeMissingFee = () => {
    if (states.length === 0) return 'Not available yet';
    if (!areaId) return 'Choose your area';
    return isQuoting ? 'Calculating…' : 'Choose your method';
  };

  const createSummary = () =>
    el(
      'div',
      { className: 'stack' },
      el(
        'div',
        { className: 'card stack' },
        el('h3', { className: 'h4' }, `Items (${itemCount()})`),
        quote.items.map((item) => {
          const problem = quote.problems.find((p) => p.variantId === item.variantId);
          return el(
            'div',
            { className: 'checkout-mini-item' },
            imageOrFallback(item.imageUrl, item.name, {
              src: resolveAssetUrl(item.imageUrl), width: 48, height: 60, srcset: responsiveImageSrcSet(item.imageUrl, [160, 320]), sizes: '48px',
            }),
            el(
              'div',
              { style: { minWidth: '0' } },
              el('div', { style: { fontWeight: '600' } }, item.name),
              formatOptions(item.options) ? el('div', { className: 'text-secondary' }, formatOptions(item.options)) : null,
              el('div', { className: 'text-muted' }, `Qty ${item.quantity}`),
              problem ? el('div', { className: 'field__error' }, problem.message) : null
            ),
            item.lineTotalKobo === null ? null : el('strong', { className: 'tabular-nums' }, formatNaira(item.lineTotalKobo))
          );
        })
      ),
      createOrderSummary({
        title: 'Order Total',
        subtotalKobo: quote.subtotalKobo,
        deliveryFeeKobo: quote.delivery?.feeKobo ?? null,
        totalKobo: quote.totalKobo,
        deliveryText: describeMissingFee(),
        note: quote.delivery
          ? `${quote.delivery.name} to ${quote.delivery.areaName}. Product prices include VAT.`
          : `${states.length === 0 ? NO_DELIVERY : 'Choose your delivery area and method to see the total.'} Product prices include VAT.`,
      })
    );

  const render = () => {
    // The choices are drawn again. Someone using the keyboard must not lose their place.
    const focusedGroup = [methods, payments].find((group) => group.contains(document.activeElement));
    const state = states.find((s) => s.state === stateBox.value);
    const area = state?.areas.find((a) => a.id === areaId);
    areaNote.textContent = area?.covers ? `Covers: ${area.covers}` : '';

    let placeholder = '';
    if (states.length === 0) placeholder = 'Delivery is not available yet.';
    else if (!areaId) placeholder = 'Choose your state and delivery area first.';
    else if (isQuoting && quote.deliveryOptions.length === 0) placeholder = 'Loading delivery methods…';
    else if (quote.deliveryOptions.length === 0) placeholder = 'We do not deliver to this area yet.';
    replaceContent(
      methods,
      placeholder
        ? el('p', { className: 'text-sm text-secondary' }, placeholder)
        : quote.deliveryOptions.map((option) =>
            radioCard({
              group: 'methodId', value: option.methodId, checked: option.methodId === methodId, title: option.name, price: formatNaira(option.feeKobo),
              text: `${option.description ? `${option.description}. ` : ''}${forReview('Sample estimate:', 'Estimated')} ${option.minDays === option.maxDays ? option.minDays : `${option.minDays} to ${option.maxDays}`} working days${forReview('. Nothing will be delivered.', ' after your order is confirmed.')}`,
              onChange: () => { methodId = option.methodId; updateQuote(); },
            })
          )
    );

    replaceContent(
      payments,
      quote.paymentMethods.length === 0
        ? el('p', { className: 'text-sm text-secondary' }, 'Ordering is not available yet, because no payment method has been set up. Your cart is kept.')
        : quote.paymentMethods.map((method) =>
            radioCard({ group: 'paymentMethodId', value: method.id, checked: method.id === paymentId, title: forReview(NO_PAYMENT, method.name),
              text: method.payOnDelivery && method.id !== TEST_METHOD ? PAY_ON_DELIVERY_TEXT : '',
              onChange: () => { paymentId = method.id; render(); },
            })
          ),
      paymentId === TEST_METHOD
        ? el('div', { className: 'alert alert--warning text-sm' }, 'This is a test order on a development server. Nothing is charged, nothing will be delivered, and the delivery fees are demonstration values.')
        : null
    );

    focusedGroup?.querySelector('input:checked')?.focus();

    replaceContent(summaryDesktop, createSummary());
    replaceContent(summaryMobile, createSummary());
    const hasTotal = quote.totalKobo !== null;
    summaryMobileCount.textContent = `${itemCount()} ${itemCount() === 1 ? 'item' : 'items'}`;
    summaryMobileTotal.textContent = hasTotal ? formatNaira(quote.totalKobo) : `${formatNaira(quote.subtotalKobo)} + delivery`;
    replaceContent(
      finalTotal,
      el('div', { className: 'checkout-total__row' }, el('span', {}, hasTotal ? 'Total' : 'Subtotal'), el('strong', { className: 'tabular-nums' }, formatNaira(hasTotal ? quote.totalKobo : quote.subtotalKobo))),
      el('p', { className: 'text-xs text-secondary' }, hasTotal ? `Includes ${formatNaira(quote.delivery.feeKobo)} delivery.` : `Delivery is not included yet. ${states.length === 0 ? 'It is not available.' : isQuoting ? '' : `${describeMissingFee()} to see the total.`}`, forReview(' Demo order: nothing will be charged or delivered.', ''))
    );

    const hasItemProblem = quote.problems.some((p) => p.variantId !== null);
    submitBtn.disabled = isPlacing || isQuoting || hasItemProblem || quote.paymentMethods.length === 0 || states.length === 0;
    submitBtn.classList.toggle('is-loading', isPlacing);
    submitBtn.textContent = forReview('Place Demo Order', quote.totalKobo === null ? 'Place Order' : `Place Order · ${formatNaira(quote.totalKobo)}`);
    if (hasItemProblem) {
      showAlert(['Some items cannot be ordered as they are. ', el('a', { href: './cart.html', className: 'text-link' }, 'Change your cart'), ' to continue.'], 'warning');
    }
  };

  /** Asks what it costs now. Only the answer to the newest question counts. */
  async function updateQuote() {
    const request = (latestQuote += 1);
    isQuoting = true;
    render();
    const res = await checkoutService.getQuote({ areaId, methodId });
    if (request !== latestQuote) return;
    isQuoting = false;
    if (hasQuoteFailed) showAlert('');
    hasQuoteFailed = !res.ok;
    if (!res.ok) {
      quote = { ...quote, delivery: null, totalKobo: null, quoteId: null };
      render();
      showAlert([`${res.error.message} `, el('button', { type: 'button', className: 'text-link', onClick: updateQuote }, 'Try again')]);
      return;
    }
    if (res.data.items.length === 0) {
      if (await hasSessionEnded(user)) showSessionEnded();
      else showEmpty();
      return;
    }
    quote = res.data;
    if (!quote.deliveryOptions.some((o) => o.methodId === methodId)) methodId = '';
    if (!quote.paymentMethods.some((m) => m.id === paymentId)) paymentId = '';
    if (!methodId && quote.deliveryOptions.length === 1) {
      methodId = quote.deliveryOptions[0].methodId;
      await updateQuote();
      return;
    }
    render();
  }

  const fillAreas = () => {
    const areas = states.find((s) => s.state === stateBox.value)?.areas || [];
    // A named area must be chosen by the customer, who alone knows whether the address lies in it.
    if (!areas.some((a) => a.id === areaId)) areaId = areas.length === 1 && areas[0].isStatewide ? areas[0].id : '';
    replaceContent(
      areaSelect,
      el('option', { value: '' }, states.length === 0 ? 'Not available yet' : stateBox.value ? 'Choose your delivery area' : 'Choose a state first'),
      areas.map((a) => el('option', { value: a.id }, a.name))
    );
    areaSelect.value = areaId;
    areaSelect.disabled = areas.length === 0;
  };
  const fillStates = (selected) => {
    stateBox.setOptions(states.map((s) => s.state));
    stateBox.setValue(selected);
    stateBox.setDisabled(states.length === 0, states.length === 0 ? 'Not available yet' : 'Choose or type your state');
    noDelivery.hidden = states.length > 0;
    fillAreas();
  };
  areaSelect.addEventListener('change', () => { areaId = areaSelect.value; methodId = ''; updateQuote(); });

  const useAddress = (address) => {
    fullName.value = address.recipientName;
    phone.value = address.phone;
    street.value = address.street;
    landmark.value = address.landmark;
    city.value = address.city;
    areaId = '';
    methodId = '';
    fillStates(address.state);
    showErrors({});
    if (!stateBox.value) showErrors({ state: `We do not deliver to ${address.state} yet.` });
  };

  const findErrors = () => {
    const errors = {};
    if (!isNonEmpty(fullName.value, 2)) errors.fullName = 'Enter your full name.';
    if (!isValidNigerianPhone(phone.value)) errors.phone = 'Enter a valid Nigerian phone number.';
    if (!user && !isValidEmail(email.value)) errors.email = 'Enter a valid email address.';
    if (!isNonEmpty(street.value, 5)) errors.street = 'Enter your street address.';
    if (!isNonEmpty(city.value, 2)) errors.city = 'Enter city or town.';
    if (!stateBox.value) errors.state = 'Select your state.';
    if (!areaId) errors.areaId = 'Choose your delivery area.';
    else if (!methodId) errors.methodId = 'Choose a delivery method.';
    if (!paymentId) errors.paymentMethodId = 'Choose how to pay.';
    return errors;
  };

  async function explainRefusal(error) {
    if (await hasSessionEnded(user)) return showSessionEnded();
    // "contact.email" and "shippingAddress.city" are the page's "email" and "city".
    const errors = Object.fromEntries(Object.entries(error.fieldErrors || {}).map(([name, message]) => [name.split('.').at(-1), message]));
    if (error.code === 'CONFLICT' || error.code === 'OUT_OF_STOCK') {
      const areasRes = await checkoutService.listDeliveryAreas();
      if (areasRes.ok) {
        const chosen = stateBox.value;
        states = areasRes.data.states;
        fillStates(chosen);
        if (chosen && !stateBox.value && states.length > 0) errors.state = `We no longer deliver to ${chosen}. Choose another state.`;
      }
      await updateQuote(); // The customer checks the new total and presses the button again.
    }
    if (!root.contains(alertBox)) return; // The new quote has already led to another view.
    if (error.code === 'NETWORK_ERROR') {
      showAlert('We could not confirm whether your order was placed. Press the button again: it will not be placed twice.');
    } else if (alertBox.hidden || error.code !== 'OUT_OF_STOCK') {
      showAlert(error.message);
    }
    showErrors(errors);
  }

  const form = el(
    'form',
    {
      className: 'stack',
      novalidate: true,
      onInput: (event) => clearError(event.target),
      onChange: (event) => clearError(event.target),
      onSubmit: async (event) => {
        event.preventDefault();
        if (isPlacing || isQuoting) return;
        const errors = findErrors();
        showErrors(errors);
        if (Object.keys(errors).length > 0) return showAlert(FIX_FIELDS);
        if (!quote.quoteId) return updateQuote();
        showAlert('');
        isPlacing = true;
        render();
        const res = await checkoutService.placeOrder({
          contact: { fullName: fullName.value, phone: phone.value, ...(user ? {} : { email: email.value }) },
          shippingAddress: { street: street.value, landmark: landmark.value, city: city.value, state: stateBox.value },
          areaId,
          methodId,
          paymentMethodId: paymentId,
          customerNote: note.value,
          quoteId: quote.quoteId,
        });
        if (res.ok) {
          // Not "back" to a checkout whose cart is empty.
          window.location.replace(`./order.html?id=${encodeURIComponent(res.data.id)}&placed=1`);
          return;
        }
        isPlacing = false;
        render();
        await explainRefusal(res.error);
      },
    },
    el(
      'details',
      { className: 'summary-accordion mobile-only-summary' },
      el(
        'summary',
        {},
        el('span', { className: 'summary-accordion__title' }, 'Order Summary', summaryMobileCount),
        summaryMobileTotal,
        icon('chevronDown', { size: 18, className: 'summary-accordion__arrow' })
      ),
      summaryMobile
    ),
    // Nobody fills in a form that cannot be sent.
    firstStates.length === 0 ? createClosedSections() : createSections()
  );

  function createSection(number, title, ...content) {
    return el('section', { className: 'checkout-section' }, el('div', { className: 'checkout-section__head' }, el('span', { className: 'step-num' }, number), el('h2', { className: 'h3' }, title)), content);
  }
  function createAreaFields() {
    return el('div', { className: 'form-grid-2' }, createField('state', 'State', stateBox.input, { wrap: stateBox.root }), createField('areaId', 'Delivery Area', areaSelect, { hint: areaNote }));
  }
  function createClosedSections() {
    return createSection('1', 'Delivery Address (Nigeria)', noDelivery, createAreaFields(), el('button', { type: 'button', className: 'btn btn--secondary', onClick: start }, 'Check Again'));
  }
  function createSections() {
    return [
      createSection(
        '1', 'Contact Details',
        user ? null : el('p', { className: 'text-sm text-secondary' }, 'Have an account? ', el('a', { href: SIGN_IN, className: 'text-link' }, 'Sign in'), ', or continue as a guest.'),
        el('div', { className: 'form-grid-2' }, createField('fullName', 'Full Name', fullName), createField('phone', 'Nigerian Phone Number', phone)),
        createField('email', 'Email Address', email, { hint: user ? 'Orders use the email address of your account.' : 'We send the link to your order here.' })
      ),
      createSection(
        '2', 'Delivery Address (Nigeria)',
        noDelivery,
        addresses.length > 0
          ? el(
              'div',
              { className: 'stack' },
              el('div', { className: 'text-xs text-muted' }, 'Fill from a saved address:'),
              el(
                'div',
                { className: 'cluster' },
                addresses.map((address) =>
                  el('button', { type: 'button', className: 'btn btn--soft btn--sm', onClick: () => { useAddress(address); updateQuote(); } }, `${address.label} — ${address.city}`)
                )
              )
            )
          : null,
        createAreaFields(),
        createField('street', 'Street Address', street),
        el('div', { className: 'form-grid-2' }, createField('city', 'City / Town / LGA', city), createField('landmark', 'Nearest Landmark (optional)', landmark, { required: false })),
        createField('customerNote', 'Delivery Note (optional)', note, { required: false })
      ),
      createSection('3', 'Delivery Method', createChoice('methodId', methods)),
      createSection('4', 'Payment Method', createChoice('paymentMethodId', payments)),
      alertBox,
      finalTotal,
      submitBtn,
    ];
  }

  /** Like a field, for a group of radio buttons that has its own label. */
  function createChoice(name, control) {
    const error = el('p', { id: `co-err-${name}`, className: 'field__error', hidden: true });
    control.setAttribute('aria-describedby', error.id);
    fields[name] = { control, error };
    return el('div', { className: 'field' }, control, error);
  }

  fillStates('');
  if (addresses.length > 0 && states.length > 0) useAddress(addresses[0]);
  replaceContent(root, el('div', { className: 'split-commerce' }, form, summaryDesktop));
  render();
  if (areaId) updateQuote();
}

// The header first: reading the cart there also moves a guest's cart into the account after signing in.
await Promise.all([initHeader({ activePage: 'checkout' }), initFooter()]);
start();
