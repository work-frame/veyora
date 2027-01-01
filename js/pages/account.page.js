/**
 * Customer Account Controller (Profile, Saved Addresses CRUD, Recent Orders)
 */

import { NIGERIAN_STATES } from '../config.js';
import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { createEmptyState, createErrorState } from '../components/states.js';
import { openModal, confirmDialog } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import { icon } from '../components/icons.js';
import { authService } from '../services/auth.service.js';
import { addressService } from '../services/address.service.js';
import { orderService } from '../services/order.service.js';
import { createStatusBadge, createTestBadge } from '../components/order-parts.js';
import { el, replaceContent, formatNaira, formatDate } from '../core/dom.js';

function buildAccountNav(active, onSignOut, user) {
  return el(
    'nav',
    { className: 'account-nav', 'aria-label': 'Account navigation' },
    // First, because on a phone the end of this row is out of sight.
    user.role === 'admin' ? el('a', { href: './admin/index.html', className: 'account-nav__link' }, icon('grid', { size: 17 }), el('span', {}, 'Admin Dashboard')) : null,
    el('a', { href: './account.html', className: 'account-nav__link', 'aria-current': active === 'account' ? 'page' : null }, icon('user', { size: 17 }), el('span', {}, 'Profile & Addresses')),
    el('a', { href: './orders.html', className: 'account-nav__link', 'aria-current': active === 'orders' ? 'page' : null }, icon('clipboard', { size: 17 }), el('span', {}, 'Order History')),
    el('a', { href: './cart.html', className: 'account-nav__link' }, icon('cart', { size: 17 }), el('span', {}, 'Shopping Cart')),
    el('button', { type: 'button', className: 'account-nav__link', onClick: onSignOut }, icon('logout', { size: 17 }), el('span', {}, 'Sign Out'))
  );
}

function openAddressModal(existing, onSaved) {
  const isEdit = Boolean(existing);
  const labelInput = el('input', { id: 'addr-label', type: 'text', className: 'input', value: existing?.label || '', placeholder: 'e.g. Home, Office' });
  const recipientInput = el('input', { id: 'addr-recipient', type: 'text', className: 'input', value: existing?.recipientName || '', placeholder: 'Recipient full name' });
  const phoneInput = el('input', { id: 'addr-phone', type: 'tel', className: 'input', value: existing?.phone || '', placeholder: '0803 123 4567' });
  const streetInput = el('input', { id: 'addr-street', type: 'text', className: 'input', value: existing?.street || '', placeholder: 'Street address' });
  const landmarkInput = el('input', { id: 'addr-landmark', type: 'text', className: 'input', value: existing?.landmark || '', placeholder: 'Optional landmark' });
  const cityInput = el('input', { id: 'addr-city', type: 'text', className: 'input', value: existing?.city || '', placeholder: 'City / Town / LGA' });
  const stateSelect = el(
    'select',
    { id: 'addr-state', className: 'select' },
    NIGERIAN_STATES.map((st) => el('option', { value: st, selected: st === (existing?.state || 'Lagos') }, st))
  );
  const defaultCheck = el('input', { type: 'checkbox', checked: Boolean(existing?.isDefault) });
  const errBox = el('div', { className: 'alert alert--danger text-xs', role: 'alert', hidden: true });
  let isSaving = false;

  const form = el(
    'form',
    {
      className: 'stack',
      style: { '--stack-gap': '0.85rem' },
      novalidate: true,
      onSubmit: async (event) => {
        event.preventDefault();
        if (isSaving) return; // A second click must not save the address twice.
        isSaving = true;
        const payload = {
          label: labelInput.value,
          recipientName: recipientInput.value,
          phone: phoneInput.value,
          street: streetInput.value,
          landmark: landmarkInput.value,
          city: cityInput.value,
          state: stateSelect.value,
          isDefault: defaultCheck.checked,
        };
        const res = isEdit
          ? await addressService.updateAddress(existing.id, payload)
          : await addressService.createAddress(payload);
        isSaving = false;
        if (!res.ok) {
          errBox.hidden = false;
          replaceContent(errBox, Object.values(res.error?.fieldErrors || {})[0] || res.error?.message || 'Check your inputs.');
          return;
        }
        modal.close();
        showToast(isEdit ? 'Address updated.' : 'Address added.', 'success');
        onSaved();
      },
    },
    errBox,
    el('div', { className: 'field' }, el('label', { for: 'addr-label', className: 'field__label' }, 'Label'), labelInput),
    el('div', { className: 'field' }, el('label', { for: 'addr-recipient', className: 'field__label' }, 'Recipient Name'), recipientInput),
    el('div', { className: 'field' }, el('label', { for: 'addr-phone', className: 'field__label' }, 'Phone Number'), phoneInput),
    el('div', { className: 'field' }, el('label', { for: 'addr-street', className: 'field__label' }, 'Street Address'), streetInput),
    el('div', { className: 'field' }, el('label', { for: 'addr-landmark', className: 'field__label' }, 'Landmark (optional)'), landmarkInput),
    el('div', { className: 'field' }, el('label', { for: 'addr-city', className: 'field__label' }, 'City / Town'), cityInput),
    el('div', { className: 'field' }, el('label', { for: 'addr-state', className: 'field__label' }, 'State'), stateSelect),
    el('label', { className: 'checkbox' }, defaultCheck, el('span', {}, 'Set as default delivery address'))
  );

  const modal = openModal({
    title: isEdit ? 'Edit Address' : 'Add Delivery Address',
    body: form,
    footer: [
      el('button', { type: 'button', className: 'btn btn--secondary', onClick: () => modal.close() }, 'Cancel'),
      el('button', { type: 'button', className: 'btn btn--primary', onClick: () => form.requestSubmit() }, isEdit ? 'Save Changes' : 'Add Address'),
    ],
  });
}

async function renderAccount() {
  const root = document.getElementById('account-root');
  if (!root) return;

  const userRes = await authService.getCurrentUser();
  if (!userRes.ok) {
    replaceContent(root, createErrorState({ message: userRes.error?.message, onRetry: renderAccount }));
    return;
  }
  const user = userRes.data;

  if (!user) {
    replaceContent(
      root,
      createEmptyState({
        iconName: 'user',
        title: 'Sign in to view your account',
        message: 'Sign in or create an account to manage your profile, addresses, and orders.',
        actionLabel: 'Sign In',
        actionHref: './login.html?next=./account.html',
      })
    );
    return;
  }

  const [addrRes, ordersRes] = await Promise.all([
    addressService.listAddresses(),
    orderService.listMyOrders({ pageSize: 3 }),
  ]);
  const failed = [addrRes, ordersRes].find((res) => !res.ok);
  if (failed) {
    // If the session has just ended, asking again shows the way to sign in.
    if (failed.error.code === 'UNAUTHENTICATED') return renderAccount();
    replaceContent(root, createErrorState({ message: failed.error.message, onRetry: renderAccount }));
    return;
  }
  const addresses = addrRes.data;
  const recentOrders = ordersRes.data.items;

  const nameInput = el('input', { id: 'acc-name', type: 'text', className: 'input', value: user.fullName || '' });
  const phoneInput = el('input', { id: 'acc-phone', type: 'tel', className: 'input', value: user.phone || '', placeholder: '0803 123 4567' });
  const emailInput = el('input', { id: 'acc-email', type: 'email', className: 'input', value: user.email, disabled: true });

  const profileForm = el(
    'form',
    {
      className: 'card stack',
      novalidate: true,
      onSubmit: async (event) => {
        event.preventDefault();
        const res = await authService.updateProfile({ fullName: nameInput.value, phone: phoneInput.value });
        if (!res.ok) {
          showToast(Object.values(res.error?.fieldErrors || {})[0] || res.error?.message || 'Could not update profile.', 'error');
          return;
        }
        showToast('Profile saved.', 'success');
        renderAccount();
      },
    },
    el('div', { className: 'cluster', style: { justifyContent: 'space-between' } }, el('h2', { className: 'h3' }, 'Profile Details')),
    el('div', { className: 'field' }, el('label', { for: 'acc-name', className: 'field__label' }, 'Full Name'), nameInput),
    el('div', { className: 'field' }, el('label', { for: 'acc-email', className: 'field__label' }, 'Email Address'), emailInput, el('p', { className: 'field__hint' }, 'Your email address cannot be changed here.')),
    el('div', { className: 'field' }, el('label', { for: 'acc-phone', className: 'field__label' }, 'Phone Number'), phoneInput),
    el('div', {}, el('button', { type: 'submit', className: 'btn btn--primary' }, 'Save Changes'))
  );

  const addressesSection = el(
    'section',
    { className: 'card stack' },
    el(
      'div',
      { className: 'cluster', style: { justifyContent: 'space-between' } },
      el('h2', { className: 'h3' }, 'Saved Addresses'),
      el('button', { type: 'button', className: 'btn btn--soft btn--sm', onClick: () => openAddressModal(null, renderAccount) }, icon('plus', { size: 15 }), 'Add Address')
    ),
    addresses.length === 0
      ? el('p', { className: 'text-sm text-secondary' }, 'No saved addresses yet. Add one for faster checkout.')
      : el(
          'div',
          { className: 'address-grid' },
          addresses.map((addr) =>
            el(
              'article',
              { className: addr.isDefault ? 'address-card address-card--default' : 'address-card' },
              el(
                'div',
                { className: 'address-card__head' },
                el('strong', { className: 'text-sm' }, addr.label),
                addr.isDefault ? el('span', { className: 'badge badge--brand' }, 'Default') : null
              ),
              el('p', { className: 'text-sm' }, addr.recipientName),
              el('p', { className: 'text-xs text-secondary' }, `${addr.street}${addr.landmark ? ` (${addr.landmark})` : ''}, ${addr.city}, ${addr.state}`),
              el('p', { className: 'text-xs text-muted' }, addr.phone),
              el(
                'div',
                { className: 'address-card__actions' },
                el('button', { type: 'button', className: 'text-link text-xs', onClick: () => openAddressModal(addr, renderAccount) }, 'Edit'),
                !addr.isDefault
                  ? el(
                      'button',
                      {
                        type: 'button',
                        className: 'text-link text-xs',
                        onClick: async () => {
                          const res = await addressService.setDefaultAddress(addr.id);
                          if (res.ok) showToast('Default address updated.', 'success');
                          else showToast(res.error.message, 'error');
                          renderAccount();
                        },
                      },
                      'Set Default'
                    )
                  : null,
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'text-link text-xs',
                    style: { color: 'var(--color-danger)' },
                    onClick: async () => {
                      const yes = await confirmDialog({
                        title: 'Delete address?',
                        message: `Remove "${addr.label}" from your saved addresses?`,
                        confirmLabel: 'Delete',
                      });
                      if (yes) {
                        const res = await addressService.deleteAddress(addr.id);
                        if (res.ok) showToast('Address deleted.', 'info');
                        else showToast(res.error.message, 'error');
                        renderAccount();
                      }
                    },
                  },
                  'Delete'
                )
              )
            )
          )
        )
  );

  const recentOrdersSection = el(
    'section',
    { className: 'card stack' },
    el(
      'div',
      { className: 'cluster', style: { justifyContent: 'space-between' } },
      el('h2', { className: 'h3' }, 'Recent Orders'),
      el('a', { href: './orders.html', className: 'text-link text-sm' }, 'View all')
    ),
    recentOrders.length === 0
      ? el('p', { className: 'text-sm text-secondary' }, 'You have not placed any orders yet.')
      : el(
          'div',
          { className: 'stack', style: { '--stack-gap': '0.75rem' } },
          recentOrders.map((o) =>
            el(
              'div',
              { className: 'cluster', style: { justifyContent: 'space-between', paddingBottom: '0.75rem', borderBottom: '1px solid var(--color-border)' } },
              el(
                'div',
                {},
                el('div', { className: 'font-mono text-sm', style: { fontWeight: '600' } }, o.orderNumber),
                el('div', { className: 'text-xs text-muted' }, formatDate(o.createdAt))
              ),
              el(
                'div',
                { className: 'cluster' },
                createTestBadge(o),
                createStatusBadge(o.status),
                el('span', { className: 'text-sm tabular-nums', style: { fontWeight: '600' } }, formatNaira(o.totalKobo)),
                el('a', { href: `./order.html?id=${encodeURIComponent(o.id)}`, className: 'btn btn--secondary btn--sm' }, 'Details')
              )
            )
          )
        )
  );

  const onSignOut = async () => {
    const res = await authService.signOut();
    if (!res.ok) {
      showToast(res.error?.message || 'Could not sign out.', 'error');
      return;
    }
    showToast('Signed out.', 'info');
    window.location.href = './index.html';
  };

  replaceContent(
    root,
    el(
      'div',
      { className: 'account-layout' },
      buildAccountNav('account', onSignOut, user),
      el('div', { className: 'stack', style: { '--stack-gap': '1.5rem', minWidth: '0' } }, profileForm, addressesSection, recentOrdersSection)
    )
  );
}

async function boot() {
  await Promise.all([initHeader({ activePage: 'account' }), initFooter()]);
  await renderAccount();
}

boot();
