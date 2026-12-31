/**
 * Contact Page Controller. There is no form: customers write or call directly.
 */

import { createContactValue, getContactDetails } from '../components/contact-details.js';
import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { icon } from '../components/icons.js';
import { el, replaceContent } from '../core/dom.js';

function renderContactInfo() {
  const details = getContactDetails();
  replaceContent(
    document.getElementById('contact-info-mount'),
    details.length === 0
      ? el('div', { className: 'alert alert--info', role: 'note' }, 'Our contact details will be published here before the store opens.')
      : details.map((item) =>
          el(
            'div',
            { className: 'contact-info-item' },
            el('div', { className: 'contact-info-item__icon' }, icon(item.iconName, { size: 18 })),
            el('div', {}, el('div', { className: 'text-xs text-muted' }, item.label), createContactValue(item, 'wrap-anywhere'))
          )
        )
  );
}

initHeader({ activePage: 'contact' });
initFooter();
renderContactInfo();
