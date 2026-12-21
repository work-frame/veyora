/**
 * Checkout Page Controller (Mock Preview Order Submission)
 */

import { CONFIG, NIGERIAN_STATES } from '../config.js';
import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { createOrderSummary } from '../components/order-summary.js';
import { createEmptyState } from '../components/states.js';
import { showToast } from '../components/toast.js';
import { authService } from '../services/auth.service.js';
import { addressService } from '../services/address.service.js';
import { cartService } from '../services/cart.service.js';
import { checkoutService } from '../services/checkout.service.js';
import { el, replaceContent, formatNaira, resolveAssetUrl, responsiveImageSrcSet, imageErrorHandler } from '../core/dom.js';
import { isValidEmail, isValidNigerianPhone, isNonEmpty } from '../core/validators.js';

async function boot() {
  await Promise.all([initHeader({ activePage: 'checkout' }), initFooter()]);
  const root = document.getElementById('checkout-root');
  if (!root) return;

  const [cartRes, userRes, addrRes] = await Promise.all([
    cartService.getCart(),
    authService.getCurrentUser(),
    addressService.listAddresses(),
  ]);

  const cart = cartRes.ok ? cartRes.data : { items: [], itemCount: 0, subtotalKobo: 0 };
  if (cart.items.length === 0) {
    replaceContent(
      root,
      createEmptyState({
        iconName: 'cart',
        title: 'Your cart is empty',
        message: 'Add items to your cart before proceeding to checkout.',
        actionLabel: 'Shop Catalog',
        actionHref: './shop.html',
      })
    );
    return;
  }

  const user = userRes.ok ? userRes.data : null;
  const savedAddresses = addrRes.ok ? addrRes.data : [];
  const defaultAddr = savedAddresses.find((a) => a.isDefault) || savedAddresses[0] || null;

  let selectedState = defaultAddr?.state || 'Lagos';
  let deliveryOptions = (await checkoutService.getDeliveryOptions(selectedState)).data || [];
  let selectedDeliveryId = deliveryOptions[0]?.id || 'standard';
  let selectedPaymentId = CONFIG.paymentMethods[0].id;

  const formState = {
    fullName: defaultAddr?.recipientName || user?.fullName || '',
    email: user?.email || '',
    phone: defaultAddr?.phone || user?.phone || '',
    street: defaultAddr?.street || '',
    landmark: defaultAddr?.landmark || '',
    city: defaultAddr?.city || '',
    state: selectedState,
    customerNote: '',
  };

  const summaryDesktopMount = el('div', { className: 'desktop-only-summary sticky-summary' });
  const summaryMobileBody = el('div', { className: 'summary-accordion__body' });
  const summaryMobileTotal = el('span', { className: 'tabular-nums' }, '');
  const deliveryMount = el('div', { className: 'stack', style: { '--stack-gap': '0.625rem' } });

  const renderSummaries = () => {
    const chosen = deliveryOptions.find((d) => d.id === selectedDeliveryId) || deliveryOptions[0];
    const fee = chosen ? chosen.feeKobo : null;
    const total = cart.subtotalKobo + (fee || 0);
    summaryMobileTotal.textContent = formatNaira(total);

    const buildCard = () =>
      el(
        'div',
        { className: 'stack', style: { '--stack-gap': '1rem' } },
        el(
          'div',
          { className: 'card stack', style: { '--stack-gap': '0.75rem' } },
          el('h3', { className: 'h4' }, `Items (${cart.itemCount})`),
          cart.items.map((item) =>
            el(
              'div',
              { className: 'checkout-mini-item' },
              el('img', {
                src: resolveAssetUrl(item.imageUrl),
                alt: item.imageAlt || item.name,
                width: 48,
                height: 60,
                srcset: responsiveImageSrcSet(item.imageUrl, [160, 320]),
                sizes: '48px',
                onError: imageErrorHandler(`${item.name} image unavailable`),
              }),
              el(
                'div',
                { style: { minWidth: '0' } },
                el('div', { style: { fontWeight: '600' } }, item.name),
                el('div', { className: 'text-muted' }, `Qty ${item.quantity}`)
              ),
              el('strong', { className: 'tabular-nums' }, formatNaira(item.lineTotalKobo))
            )
          )
        ),
        createOrderSummary({
          title: 'Order Total',
          subtotalKobo: cart.subtotalKobo,
          deliveryFeeKobo: fee,
          note: 'Preview estimate only. Authoritative totals, fees, and stock are validated server-side once integrated.',
        })
      );

    replaceContent(summaryDesktopMount, buildCard());
    replaceContent(summaryMobileBody, buildCard());
  };

  const renderDeliveryOptions = async () => {
    const optRes = await checkoutService.getDeliveryOptions(formState.state);
    deliveryOptions = optRes.ok ? optRes.data : [];
    if (!deliveryOptions.some((o) => o.id === selectedDeliveryId)) {
      selectedDeliveryId = deliveryOptions[0]?.id || 'standard';
    }
    replaceContent(
      deliveryMount,
      deliveryOptions.map((opt) =>
        el(
          'label',
          { className: 'radio-card' },
          el('input', {
            type: 'radio',
            name: 'deliveryOptionId',
            value: opt.id,
            checked: opt.id === selectedDeliveryId,
            onChange: () => {
              selectedDeliveryId = opt.id;
              renderSummaries();
            },
          }),
          el(
            'div',
            { style: { flex: '1', minWidth: '0' } },
            el(
              'div',
              { style: { display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' } },
              el('strong', { className: 'text-sm' }, opt.label),
              el('strong', { className: 'text-sm tabular-nums' }, formatNaira(opt.feeKobo))
            ),
            el('p', { className: 'text-xs text-secondary', style: { marginTop: '2px' } }, opt.description)
          )
        )
      )
    );
    renderSummaries();
  };

  const createField = (name, label, { type = 'text', placeholder = '', required = false, autocomplete = '' } = {}) => {
    const id = `co-${name}`;
    const errId = `co-err-${name}`;
    const input = el('input', {
      id,
      name,
      type,
      className: 'input',
      value: formState[name] || '',
      placeholder,
      autocomplete: autocomplete || null,
      required,
      'aria-describedby': errId,
      onInput: () => { formState[name] = input.value; },
    });
    const err = el('p', { id: errId, className: 'field__error', hidden: true });
    return { wrap: el('div', { className: 'field' }, el('label', { for: id, className: 'field__label' }, label, required ? el('span', { className: 'field__required' }, '*') : null), input, err), input, err };
  };

  const nameF = createField('fullName', 'Full Name', { required: true, placeholder: 'e.g. Amina Okonkwo', autocomplete: 'name' });
  const emailF = createField('email', 'Email Address', { type: 'email', required: true, placeholder: 'you@example.com', autocomplete: 'email' });
  const phoneF = createField('phone', 'Nigerian Phone Number', { type: 'tel', required: true, placeholder: '0803 123 4567', autocomplete: 'tel' });
  const streetF = createField('street', 'Street Address', { required: true, placeholder: 'House number and street name', autocomplete: 'street-address' });
  const landmarkF = createField('landmark', 'Nearest Landmark (optional)', { placeholder: 'e.g. Opposite Central Mall' });
  const cityF = createField('city', 'City / Town / LGA', { required: true, placeholder: 'e.g. Ikeja, Lekki, Maitama' });

  const stateSelect = el(
    'select',
    {
      id: 'co-state',
      name: 'state',
      className: 'select',
      required: true,
      onChange: () => {
        formState.state = stateSelect.value;
        renderDeliveryOptions();
      },
    },
    NIGERIAN_STATES.map((st) => el('option', { value: st, selected: st === formState.state }, st))
  );
  const stateErr = el('p', { id: 'co-err-state', className: 'field__error', hidden: true });

  const noteInput = el('textarea', {
    id: 'co-note',
    name: 'customerNote',
    className: 'textarea',
    placeholder: 'Optional delivery directions…',
    style: { minHeight: '84px' },
    onInput: () => { formState.customerNote = noteInput.value; },
  });

  // Saved address selector (if logged in & has addresses)
  const savedPicker = savedAddresses.length > 0
    ? el(
        'div',
        { className: 'stack', style: { '--stack-gap': '0.5rem' } },
        el('div', { className: 'text-xs text-muted' }, 'Fill from a saved address:'),
        el(
          'div',
          { className: 'cluster' },
          savedAddresses.map((addr) =>
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn--soft btn--sm',
                onClick: () => {
                  formState.fullName = addr.recipientName;
                  formState.phone = addr.phone;
                  formState.street = addr.street;
                  formState.landmark = addr.landmark || '';
                  formState.city = addr.city;
                  formState.state = addr.state;
                  nameF.input.value = formState.fullName;
                  phoneF.input.value = formState.phone;
                  streetF.input.value = formState.street;
                  landmarkF.input.value = formState.landmark;
                  cityF.input.value = formState.city;
                  stateSelect.value = formState.state;
                  renderDeliveryOptions();
                },
              },
              `${addr.label} — ${addr.city}`
            )
          )
        )
      )
    : null;

  const submitBtn = el('button', { type: 'submit', className: 'btn btn--primary btn--lg btn--block' }, 'Place Preview Order');

  const form = el(
    'form',
    {
      className: 'stack',
      novalidate: true,
      onSubmit: async (event) => {
        event.preventDefault();
        const errors = {};
        if (!isNonEmpty(formState.fullName, 2)) errors.fullName = 'Enter your full name.';
        if (!isValidEmail(formState.email)) errors.email = 'Enter a valid email address.';
        if (!isValidNigerianPhone(formState.phone)) errors.phone = 'Enter a valid Nigerian phone number.';
        if (!isNonEmpty(formState.street, 5)) errors.street = 'Enter your street address.';
        if (!isNonEmpty(formState.city, 2)) errors.city = 'Enter city or town.';
        if (!isNonEmpty(formState.state, 2)) errors.state = 'Select your state.';

        const fieldMap = { fullName: nameF, email: emailF, phone: phoneF, street: streetF, city: cityF };
        let firstInvalid = null;
        for (const [k, f] of Object.entries(fieldMap)) {
          const msg = errors[k] || '';
          f.input.setAttribute('aria-invalid', msg ? 'true' : 'false');
          f.err.textContent = msg;
          f.err.hidden = !msg;
          if (msg && !firstInvalid) firstInvalid = f.input;
        }
        stateErr.textContent = errors.state || '';
        stateErr.hidden = !errors.state;

        if (Object.keys(errors).length > 0) {
          showToast('Please fix the highlighted checkout fields.', 'error');
          firstInvalid?.focus();
          return;
        }

        submitBtn.classList.add('is-loading');
        submitBtn.disabled = true;

        const res = await checkoutService.placeOrder({
          contact: { fullName: formState.fullName, email: formState.email, phone: formState.phone },
          shippingAddress: { street: formState.street, landmark: formState.landmark, city: formState.city, state: formState.state },
          deliveryOptionId: selectedDeliveryId,
          paymentMethodId: selectedPaymentId,
          customerNote: formState.customerNote,
        });

        submitBtn.classList.remove('is-loading');
        submitBtn.disabled = false;

        if (!res.ok) {
          showToast(res.error?.message || 'Unable to place order.', 'error');
          return;
        }

        showToast(`Preview order ${res.data.orderNumber} created.`, 'success');
        window.location.href = `./order.html?id=${encodeURIComponent(res.data.id)}&placed=1`;
      },
    },
    el(
      'details',
      { className: 'summary-accordion mobile-only-summary' },
      el('summary', {}, el('span', {}, `Order Summary (${cart.itemCount} items)`), summaryMobileTotal),
      summaryMobileBody
    ),
    el(
      'section',
      { className: 'checkout-section' },
      el('div', { className: 'checkout-section__head' }, el('span', { className: 'step-num' }, '1'), el('h2', { className: 'h3' }, 'Contact Details')),
      el('div', { className: 'form-grid-2' }, nameF.wrap, phoneF.wrap),
      emailF.wrap
    ),
    el(
      'section',
      { className: 'checkout-section' },
      el('div', { className: 'checkout-section__head' }, el('span', { className: 'step-num' }, '2'), el('h2', { className: 'h3' }, 'Delivery Address (Nigeria)')),
      savedPicker,
      streetF.wrap,
      el('div', { className: 'form-grid-2' }, landmarkF.wrap, cityF.wrap),
      el('div', { className: 'field' }, el('label', { for: 'co-state', className: 'field__label' }, 'State', el('span', { className: 'field__required' }, '*')), stateSelect, stateErr),
      el('div', { className: 'field' }, el('label', { for: 'co-note', className: 'field__label' }, 'Delivery Note (optional)'), noteInput)
    ),
    el(
      'section',
      { className: 'checkout-section' },
      el('div', { className: 'checkout-section__head' }, el('span', { className: 'step-num' }, '3'), el('h2', { className: 'h3' }, 'Delivery Method')),
      deliveryMount
    ),
    el(
      'section',
      { className: 'checkout-section' },
      el('div', { className: 'checkout-section__head' }, el('span', { className: 'step-num' }, '4'), el('h2', { className: 'h3' }, 'Payment Method')),
      el(
        'div',
        { className: 'stack', style: { '--stack-gap': '0.625rem' } },
        CONFIG.paymentMethods.map((method) =>
          el(
            'label',
            { className: 'radio-card' },
            el('input', {
              type: 'radio',
              name: 'paymentMethodId',
              value: method.id,
              checked: method.id === selectedPaymentId,
              onChange: () => { selectedPaymentId = method.id; },
            }),
            el(
              'div',
              {},
              el('strong', { className: 'text-sm' }, method.label),
              el('p', { className: 'text-xs text-secondary', style: { marginTop: '2px' } }, method.description)
            )
          )
        )
      )
    ),
    submitBtn
  );

  replaceContent(root, el('div', { className: 'split-commerce' }, form, summaryDesktopMount));
  await renderDeliveryOptions();
}

boot();
