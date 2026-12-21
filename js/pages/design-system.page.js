/**
 * Design System & Reusable Component Harness Controller (Phase 1 Dev Tool)
 */

import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { showToast } from '../components/toast.js';
import { openModal, confirmDialog } from '../components/modal.js';
import { openDrawer } from '../components/drawer.js';
import { createProductCard } from '../components/product-card.js';
import { createOrderSummary, createOrderTimeline } from '../components/order-summary.js';
import { createEmptyState, createErrorState, createProductSkeletonGrid } from '../components/states.js';
import { catalogService } from '../services/catalog.service.js';
import { el, replaceContent } from '../core/dom.js';
import { validateContactForm } from '../core/validators.js';

async function boot() {
  await Promise.all([initHeader({ activePage: 'design-system' }), initFooter()]);

  // Interactive Toast buttons
  document.getElementById('btn-toast-success')?.addEventListener('click', () => {
    showToast('Item added to your cart (preview).', 'success');
  });
  document.getElementById('btn-toast-error')?.addEventListener('click', () => {
    showToast('We could not complete that request. Please try again.', 'error');
  });
  document.getElementById('btn-toast-warning')?.addEventListener('click', () => {
    showToast('Only 3 units remaining in stock.', 'warning');
  });

  // Modal & Confirm dialog triggers
  document.getElementById('btn-open-modal')?.addEventListener('click', () => {
    const modal = openModal({
      title: 'Standard Veyora Modal',
      body: el('p', {}, 'Built with the native HTML <dialog> element, keyboard Escape dismissal, focus restoration, and Veyora design tokens.'),
      footer: [
        el('button', { type: 'button', className: 'btn btn--secondary', onClick: () => modal.close() }, 'Close'),
        el('button', { type: 'button', className: 'btn btn--primary', onClick: () => { modal.close(); showToast('Saved changes.', 'success'); } }, 'Confirm'),
      ],
    });
  });

  document.getElementById('btn-open-confirm')?.addEventListener('click', async () => {
    const confirmed = await confirmDialog({
      title: 'Remove item?',
      message: 'This demonstrates a reusable destructive confirmation dialog.',
      confirmLabel: 'Remove',
      variant: 'danger',
    });
    showToast(confirmed ? 'Confirmed destructive action.' : 'Cancelled.', confirmed ? 'warning' : 'info');
  });

  document.getElementById('btn-open-drawer')?.addEventListener('click', () => {
    const drawer = openDrawer({
      title: 'Filter Drawer Preview',
      side: 'right',
      content: el(
        'div',
        { className: 'stack' },
        el('p', { className: 'text-sm text-secondary' }, 'Reusable slide-over drawer used for mobile navigation, shop filters, and mini-cart.'),
        el('label', { className: 'checkbox' }, el('input', { type: 'checkbox' }), el('span', {}, 'In stock only')),
        el('label', { className: 'checkbox' }, el('input', { type: 'checkbox' }), el('span', {}, 'Featured items'))
      ),
      footer: el('button', { type: 'button', className: 'btn btn--primary btn--block', onClick: () => drawer.close() }, 'Apply (Preview)'),
    });
  });

  // Quantity stepper demo
  let qty = 1;
  const qtyVal = document.getElementById('demo-qty-val');
  const decBtn = document.getElementById('demo-qty-dec');
  const incBtn = document.getElementById('demo-qty-inc');
  const syncQty = () => {
    if (qtyVal) qtyVal.textContent = String(qty);
    if (decBtn) decBtn.disabled = qty <= 1;
    if (incBtn) incBtn.disabled = qty >= 5;
  };
  decBtn?.addEventListener('click', () => { qty = Math.max(1, qty - 1); syncQty(); });
  incBtn?.addEventListener('click', () => { qty = Math.min(5, qty + 1); syncQty(); });
  syncQty();

  // Sample form validation demo
  const form = document.getElementById('demo-validation-form');
  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    const formData = new FormData(form);
    const { valid, fieldErrors } = validateContactForm({
      name: String(formData.get('name') || ''),
      email: String(formData.get('email') || ''),
      phone: String(formData.get('phone') || ''),
      subject: 'General Inquiry',
      message: String(formData.get('message') || ''),
    });

    for (const key of ['name', 'email', 'phone', 'message']) {
      const input = form.querySelector(`[name="${key}"]`);
      const errEl = document.getElementById(`demo-err-${key}`);
      const msg = fieldErrors[key] || '';
      if (input) input.setAttribute('aria-invalid', msg ? 'true' : 'false');
      if (errEl) {
        errEl.textContent = msg;
        errEl.hidden = !msg;
      }
    }

    if (valid) {
      showToast('Validation passed (form not submitted — mock preview).', 'success');
      form.reset();
    } else {
      showToast('Please fix the highlighted fields.', 'error');
    }
  });

  // Render sample product cards
  const productsMount = document.getElementById('ds-products-mount');
  if (productsMount) {
    const res = await catalogService.listProducts({ pageSize: 4 });
    if (res.ok) {
      replaceContent(productsMount, el('div', { className: 'product-grid' }, res.data.items.map((p) => createProductCard(p))));
    }
  }

  // Order summary & timeline preview
  const summaryMount = document.getElementById('ds-order-summary-mount');
  if (summaryMount) {
    replaceContent(
      summaryMount,
      createOrderSummary({
        subtotalKobo: 6700000,
        deliveryFeeKobo: null,
        actionNode: el('a', { href: './checkout.html', className: 'btn btn--primary btn--block' }, 'Proceed to Checkout'),
      })
    );
  }

  const timelineMount = document.getElementById('ds-timeline-mount');
  if (timelineMount) {
    replaceContent(timelineMount, createOrderTimeline('processing'));
  }

  // State panels preview
  const statesMount = document.getElementById('ds-states-mount');
  if (statesMount) {
    replaceContent(
      statesMount,
      el(
        'div',
        { className: 'stack', style: { '--stack-gap': '1.25rem' } },
        createEmptyState({
          iconName: 'search',
          title: 'Empty State Preview',
          message: 'Shown cleanly when a search or category returns zero results.',
          actionLabel: 'Browse All',
          actionHref: './shop.html',
        }),
        createErrorState({
          title: 'Error State Preview',
          message: 'Shown when an API request fails, with a clear retry action.',
          onRetry: () => showToast('Retry action triggered.', 'info'),
        }),
        createProductSkeletonGrid(2)
      )
    );
  }
}

boot();
