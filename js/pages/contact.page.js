/**
 * Contact Us Page Controller
 */

import { CONFIG } from '../config.js';
import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { icon } from '../components/icons.js';
import { showToast } from '../components/toast.js';
import { contactService } from '../services/contact.service.js';
import { el, replaceContent } from '../core/dom.js';
import { getQueryParam } from '../core/url.js';

function renderContactInfo() {
  const mount = document.getElementById('contact-info-mount');
  if (!mount) return;

  const items = [
    { iconName: 'info', label: 'Email (Placeholder)', value: CONFIG.contact.email },
    { iconName: 'headphones', label: 'Phone / WhatsApp (TBD)', value: CONFIG.contact.phoneDisplay },
    { iconName: 'package', label: 'Location (TBD)', value: CONFIG.contact.locationDisplay },
    { iconName: 'refresh', label: 'Support Hours (TBD)', value: CONFIG.contact.hoursDisplay },
  ];

  replaceContent(
    mount,
    items.map((item) =>
      el(
        'div',
        { className: 'contact-info-item' },
        el('div', { className: 'contact-info-item__icon' }, icon(item.iconName, { size: 18 })),
        el(
          'div',
          {},
          el('div', { className: 'text-xs text-muted' }, item.label),
          el('div', { className: 'text-sm wrap-anywhere', style: { fontWeight: '500' } }, item.value)
        )
      )
    )
  );
}

async function boot() {
  await Promise.all([initHeader({ activePage: 'contact' }), initFooter()]);
  renderContactInfo();

  // Prefill order reference if navigated from Order Details
  const orderParam = getQueryParam('order', '');
  const orderInput = document.getElementById('contact-order');
  const subjectSelect = document.getElementById('contact-subject');
  if (orderParam && orderInput) {
    orderInput.value = orderParam;
    if (subjectSelect) subjectSelect.value = 'Order Inquiry';
  }

  const form = document.getElementById('contact-form');
  const statusBanner = document.getElementById('contact-status-banner');
  const submitBtn = document.getElementById('contact-submit-btn');

  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const payload = {
      name: String(data.get('name') || ''),
      email: String(data.get('email') || ''),
      phone: String(data.get('phone') || ''),
      subject: String(data.get('subject') || ''),
      orderNumber: String(data.get('orderNumber') || ''),
      message: String(data.get('message') || ''),
    };

    submitBtn.classList.add('is-loading');
    submitBtn.disabled = true;
    const res = await contactService.submitInquiry(payload);
    submitBtn.classList.remove('is-loading');
    submitBtn.disabled = false;

    const fieldErrors = res.error?.fieldErrors || {};
    for (const key of ['name', 'email', 'phone', 'subject', 'message']) {
      const input = form.querySelector(`[name="${key}"]`);
      const errEl = document.getElementById(`contact-err-${key}`);
      const msg = fieldErrors[key] || '';
      if (input) input.setAttribute('aria-invalid', msg ? 'true' : 'false');
      if (errEl) {
        errEl.textContent = msg;
        errEl.hidden = !msg;
      }
    }

    if (!res.ok) {
      statusBanner.hidden = false;
      statusBanner.className = 'alert alert--danger';
      replaceContent(statusBanner, res.error?.message || 'Please fix the highlighted fields.');
      return;
    }

    statusBanner.hidden = false;
    statusBanner.className = 'alert alert--success';
    replaceContent(statusBanner, res.data.message);
    showToast('Message saved in preview mode.', 'success');
    form.reset();
  });
}

boot();
