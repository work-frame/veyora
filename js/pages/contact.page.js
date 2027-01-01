/**
 * Contact Page Controller. The form is shown only if the shop can receive messages.
 */

import { createField, showFieldErrors, textArea, textInput } from '../components/admin-form.js';
import { createContactValue, getContactDetails } from '../components/contact-details.js';
import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { icon } from '../components/icons.js';
import { el, replaceContent } from '../core/dom.js';
import { validateContactForm } from '../core/validators.js';
import { authService } from '../services/auth.service.js';
import { contactService } from '../services/contact.service.js';

function renderContactInfo(hasForm) {
  const details = getContactDetails();
  replaceContent(
    document.getElementById('contact-info-mount'),
    details.length === 0
      ? el('div', { className: 'alert alert--info', role: 'note' }, hasForm ? 'Please use the form. Other contact details will be published here before the store opens.' : 'Our contact details will be published here before the store opens.')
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

function renderForm(user) {
  const mount = document.getElementById('contact-form-mount');
  const fields = {
    name: createField('Full Name *', textInput({ maxlength: 120, autocomplete: 'name', value: user?.fullName || '' })),
    email: createField('Email Address *', textInput({ type: 'email', maxlength: 254, autocomplete: 'email', value: user?.email || '' }), { hint: 'We answer to this address.' }),
    orderNumber: createField('Order Number (optional)', textInput({ maxlength: 40, autocomplete: 'off', placeholder: 'VYR-2701-ABC234' })),
    message: createField('Message *', textArea('', { maxlength: 2000, style: { minHeight: '140px' } })),
  };
  const problem = el('div', { className: 'alert alert--danger', role: 'alert', hidden: true });
  const button = el('button', { type: 'submit', className: 'btn btn--primary' }, 'Send Message');
  const showProblem = (message) => {
    problem.hidden = !message;
    replaceContent(problem, message);
  };
  /** Marks the fields, moves to the first of them, and says what is left to say. */
  const fail = (error) => {
    showProblem(showFieldErrors(fields, error));
    Object.values(fields).find(({ control }) => control.getAttribute('aria-invalid') === 'true')?.control.focus();
  };

  const form = el(
    'form',
    {
      className: 'stack',
      novalidate: true,
      onInput: () => showProblem(''),
      onSubmit: async (event) => {
        event.preventDefault();
        if (button.disabled) return;
        const message = Object.fromEntries(Object.entries(fields).map(([name, { control }]) => [name, control.value]));
        const { valid, fieldErrors } = validateContactForm(message);
        if (!valid) return fail({ fieldErrors, message: '' });
        showProblem('');
        button.disabled = true;
        button.classList.add('is-loading');
        const res = await contactService.sendMessage(message);
        button.disabled = false;
        button.classList.remove('is-loading');
        if (!res.ok) return fail(res.error);
        const sent = el('div', { className: 'alert alert--success', role: 'status', tabindex: '-1' }, res.data.message);
        replaceContent(mount, sent);
        sent.focus();
      },
    },
    fields.name.wrap, fields.email.wrap, fields.orderNumber.wrap, fields.message.wrap,
    problem,
    el('div', {}, button)
  );
  replaceContent(mount, el('section', { className: 'card stack', 'aria-labelledby': 'contact-form-heading' }, el('h2', { id: 'contact-form-heading', className: 'h3' }, 'Send Us a Message'), form));
}

initHeader({ activePage: 'contact' });
initFooter();
const [hasForm, session] = await Promise.all([contactService.isAvailable(), authService.getCurrentUser()]);
renderContactInfo(hasForm);
if (hasForm) renderForm(session.ok ? session.data : null);
