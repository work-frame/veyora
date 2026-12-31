/**
 * Contact Page Controller. There is no form: the site has no way to deliver a message yet.
 */

import { CONFIG } from '../config.js';
import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { icon } from '../components/icons.js';
import { el, replaceContent } from '../core/dom.js';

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

initHeader({ activePage: 'contact' });
initFooter();
renderContactInfo();
