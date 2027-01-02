/**
 * Admin Delivery Controller: which states and areas are served, how, and for how
 * much. Design: docs/delivery-design.md, section 12. Nothing is ever deleted, and
 * orders that exist keep the terms they were placed with.
 */

import { initAdminShell } from '../../components/admin-shell.js';
import { createCheckbox, createField, createLoader, openFormModal, selectInput, textArea, textInput } from '../../components/admin-form.js';
import { checkReadiness } from '../../components/delivery-readiness.js';
import { openDrawer } from '../../components/drawer.js';
import { createPagination } from '../../components/pagination.js';
import { createEmptyState } from '../../components/states.js';
import { showToast } from '../../components/toast.js';
import { icon } from '../../components/icons.js';
import { adminService } from '../../services/admin.service.js';
import { el, replaceContent, formatNaira, formatDateTime } from '../../core/dom.js';
import { koboToNairaText, parseNairaToKobo } from '../../core/validators.js';

const root = document.getElementById('admin-delivery-root');
const KEEP = 'Orders that exist keep their fee and terms.';
let config = null;
let notice = '';

const load = createLoader(root, adminService.getDelivery, (data) => {
  config = data;
  render();
});
/** Somebody else saved first. Nothing was overwritten, and the page shows their values. */
const onOutdated = () => {
  notice = 'Someone else changed this meanwhile, so nothing of yours was saved. The page now shows the current values. Check them and try again.';
  load();
};
const saved = (message) => () => {
  notice = '';
  showToast(message, 'success');
  load();
};

const areaName = (area) => area.name || `Anywhere ${config.areas.some((a) => a.state === area.state && !a.isStatewide && a.isActive) ? 'else ' : ''}in ${area.state}`;
const rateOf = (area, method) => config.rates.find((r) => r.areaId === area.id && r.methodId === method.id);
const isOn = (list, key, value) => list.find((item) => item[key] === value)?.isActive;
/** The choices customers have now, of those that `matches` picks. */
const countOffered = (matches) =>
  config.rates.filter((rate) => {
    const area = config.areas.find((a) => a.id === rate.areaId);
    return rate.isActive && area.isActive && isOn(config.states, 'state', area.state) && isOn(config.methods, 'id', rate.methodId) && matches(rate, area);
  }).length;
const describeLoss = (count) => (count === 0 ? 'Customers cannot choose it now, so they lose nothing.' : `Customers lose ${count} delivery ${count === 1 ? 'choice' : 'choices'}.`);
const statusBadge = (isActive) => el('span', { className: `badge ${isActive ? 'badge--success' : 'badge--neutral'}` }, isActive ? 'On' : 'Off');
const smallButton = (label, onClick, attrs = {}) => el('button', { type: 'button', className: 'btn btn--soft btn--sm', onClick, ...attrs }, label);
/** For forms that show and hide fields: they grow downwards, and what was clicked stays where it is. */
const openPinnedForm = (options) => openFormModal(options).dialog.classList.add('modal--pinned');

/** Switching on or off, with what it means for customers. */
function confirmSwitch({ name, isActive, loss, extra = '', send }) {
  openFormModal({
    title: `${isActive ? 'Switch off' : 'Switch on'} ${name}?`,
    submitLabel: isActive ? 'Switch Off' : 'Switch On',
    isDanger: isActive,
    body: [el('p', {}, isActive ? describeLoss(loss) : extra || 'Customers can choose it wherever an area and a fee are switched on too.'), el('p', { className: 'text-sm text-secondary' }, KEEP)],
    submit: () => send(!isActive),
    onDone: saved(`${name} is ${isActive ? 'off' : 'on'}.`),
    onOutdated,
  });
}

const switchState = (state) =>
  confirmSwitch({
    name: state.state, isActive: state.isActive, loss: countOffered((_rate, area) => area.state === state.state),
    extra: 'Customers can order to its areas that are on and have a fee.',
    send: (isActive) => adminService.saveDeliveryStates([{ state: state.state, isActive, version: state.version }]),
  });
const switchArea = (area) =>
  confirmSwitch({
    name: areaName(area), isActive: area.isActive, loss: countOffered((rate) => rate.areaId === area.id),
    send: (isActive) => adminService.updateDeliveryArea(area.id, { isActive, version: area.version }),
  });
const switchMethod = (method) =>
  confirmSwitch({
    name: method.name, isActive: method.isActive, loss: countOffered((rate) => rate.methodId === method.id),
    send: (isActive) => adminService.updateDeliveryMethod(method.id, { isActive, version: method.version }),
  });

/**
 * A changed text is shown beside the old one, with a question that has no
 * answer selected: software cannot tell a corrected typo from changed terms.
 */
function openTextForm({ title, item, texts, send, message }) {
  const fields = Object.fromEntries(texts.map(({ key, label, control }) => [key, createField(label, control)]));
  const changesTerms = createField('Does this change what customers agree to?', selectInput([
    ['', 'Choose an answer'],
    ['yes', 'Yes: customers who have not ordered yet must confirm again'],
    ['no', 'No: only the wording changes'],
  ]));
  const changeNote = createField('Why is this only wording? *', textInput({ maxlength: 300 }));
  const wasWrong = createCheckbox('Without changing the text: the last edit was called "only wording", but it did change the terms.');
  const comparison = el('div', { className: 'stack' });
  const changed = () => texts.filter(({ key }) => fields[key].control.value.trim() !== item[key]);

  const sync = () => {
    const edits = changed();
    replaceContent(
      comparison,
      edits.map(({ key, label }) => el('div', { className: 'text-comparison' }, el('div', {}, el('div', { className: 'text-xs text-muted' }, `${label} now`), item[key] || '(empty)'), el('div', {}, el('div', { className: 'text-xs text-muted' }, 'After saving'), fields[key].control.value.trim() || '(empty)')))
    );
    wasWrong.wrap.hidden = edits.length > 0;
    changesTerms.wrap.hidden = edits.length === 0;
    const isCorrection = edits.length === 0 && wasWrong.control.checked;
    changeNote.wrap.hidden = !isCorrection && !(edits.length > 0 && changesTerms.control.value === 'no');
    changeNote.wrap.querySelector('label').textContent = isCorrection ? 'Why was the earlier answer wrong? *' : 'Why is this only wording? *';
  };
  for (const { control } of Object.values(fields)) control.addEventListener('input', sync);
  changesTerms.control.addEventListener('change', sync);
  wasWrong.control.addEventListener('change', sync);
  sync();

  openFormModal({
    title,
    fields: { ...fields, changesTerms, changeNote },
    body: [Object.values(fields).map((f) => f.wrap), comparison, changesTerms.wrap, wasWrong.wrap, changeNote.wrap, el('p', { className: 'text-sm text-secondary' }, KEEP)],
    submit: ({ showAlert }) => {
      const edits = changed();
      if (edits.length === 0) {
        if (!wasWrong.control.checked) return showAlert('Nothing has been changed.');
        return send({ changesTerms: true, changeNote: changeNote.control.value, version: item.version });
      }
      if (!changesTerms.control.value) return void changesTerms.setError('Choose an answer.');
      const isWording = changesTerms.control.value === 'no';
      return send({
        ...Object.fromEntries(edits.map(({ key }) => [key, fields[key].control.value])),
        changesTerms: !isWording,
        ...(isWording ? { changeNote: changeNote.control.value } : {}),
        version: item.version,
      });
    },
    onDone: saved(message),
    onOutdated,
  });
}

const editArea = (area) =>
  openTextForm({
    title: `Edit ${areaName(area)}`, item: area, message: 'Area saved.', send: (changes) => adminService.updateDeliveryArea(area.id, changes),
    texts: [
      ...(area.isStatewide ? [] : [{ key: 'name', label: 'Name', control: textInput({ maxlength: 80, value: area.name }) }]),
      { key: 'covers', label: 'Places it covers', control: textArea(area.covers, { maxlength: 300 }) },
    ],
  });
const editMethod = (method) =>
  openTextForm({
    title: `Edit ${method.name}`, item: method, message: 'Method saved.', send: (changes) => adminService.updateDeliveryMethod(method.id, changes),
    texts: [
      { key: 'name', label: 'Name', control: textInput({ maxlength: 60, value: method.name }) },
      { key: 'description', label: 'Description', control: textInput({ maxlength: 200, value: method.description }) },
    ],
  });

function addArea(stateName = '') {
  const state = createField('State *', selectInput([['', 'Choose a state'], ...config.states.map((s) => [s.state, s.state])], stateName));
  const name = createField('Name *', textInput({ maxlength: 80, placeholder: 'e.g. Ikeja and Maryland' }));
  const covers = createField('Places it covers *', textArea('', { maxlength: 300, placeholder: 'Customers use this to find their area' }));
  const createKind = (value, title, text) => {
    const control = el('input', { type: 'radio', name: 'area-kind', value, checked: value === 'named', onChange: () => sync() });
    return { control, wrap: el('label', { className: 'radio-card' }, control, el('div', {}, el('strong', { className: 'text-sm' }, title), el('p', { className: 'text-xs text-secondary' }, text))) };
  };
  const named = createKind('named', 'Named area', 'Part of a state, such as a city or some districts.');
  const whole = createKind('whole', 'Whole state', 'Everywhere in the state that no other area covers. Before you can offer a fee here, the courier must confirm that it covers the whole state. You will enter who confirmed it, and when.');
  const sync = () => { name.wrap.hidden = whole.control.checked; covers.wrap.hidden = whole.control.checked; };
  openPinnedForm({
    title: 'Add Area',
    fields: { state, name, covers, isStatewide: { setError: () => {} } },
    body: [
      el('fieldset', { className: 'area-kinds' }, el('legend', { className: 'field__label' }, 'What does it cover?'), named.wrap, whole.wrap),
      state.wrap, name.wrap, covers.wrap,
      el('p', { className: 'text-sm text-secondary' }, 'Customers see it once its state is on and it has a fee.'),
    ],
    submitLabel: 'Add Area',
    submit: async ({ showAlert }) => {
      if (!state.control.value) return void state.setError('Choose a state.');
      const res = await adminService.createDeliveryArea(
        whole.control.checked
          ? { state: state.control.value, isStatewide: true, isActive: true }
          : { state: state.control.value, name: name.control.value, covers: covers.control.value, isActive: true }
      );
      if (res.error?.fieldErrors?.isStatewide) return showAlert(res.error.fieldErrors.isStatewide);
      return res;
    },
    onDone: saved('Area added.'),
  });
}

function addMethod() {
  const name = createField('Name *', textInput({ maxlength: 60, placeholder: 'e.g. Standard' }));
  const description = createField('Description', textInput({ maxlength: 200, placeholder: 'e.g. Delivered by courier' }));
  openFormModal({
    title: 'Add Method', submitLabel: 'Add Method', fields: { name, description }, body: [name.wrap, description.wrap],
    submit: () => adminService.createDeliveryMethod({ name: name.control.value, description: description.control.value, isActive: true }),
    onDone: saved('Method added.'),
  });
}

function editRate(area, method) {
  const rate = rateOf(area, method);
  const days = (value) => textInput({ type: 'number', min: '1', max: '365', value: value ? String(value) : '' });
  const fee = createField('Fee (₦) *', textInput({ inputmode: 'decimal', value: koboToNairaText(rate?.feeKobo), placeholder: 'e.g. 2500' }), {
    hint: 'The customer pays exactly this amount. VAT treatment not confirmed.',
  });
  const minDays = createField('Shortest Time (working days) *', days(rate?.minDays));
  const maxDays = createField('Longest Time (working days) *', days(rate?.maxDays));
  const offered = createCheckbox('Offer this to customers', rate ? rate.isActive : true);
  const free = createCheckbox('Yes, offer free delivery here.');
  const courier = createCheckbox('The courier has confirmed that it covers the whole state.');
  const coverageNote = createField('Who confirmed it, and when? *', textInput({ maxlength: 300 }));
  const repeat = el('div', { className: 'alert alert--info text-sm', 'aria-live': 'polite' });
  // Asked when a statewide fee is switched on, as the API requires.
  const needsCourier = () => area.isStatewide && offered.control.checked && !rate?.isActive;

  const sync = () => {
    const kobo = parseNairaToKobo(fee.control.value);
    free.wrap.hidden = kobo !== 0;
    courier.wrap.hidden = !needsCourier();
    coverageNote.wrap.hidden = !needsCourier();
    const lines = [];
    if (kobo === null) lines.push('Enter the fee in naira.');
    else if (!offered.control.checked) lines.push(rate?.isActive ? describeLoss(countOffered((r) => r === rate)) : 'It is saved, but not offered to customers.');
    else {
      lines.push(`Customers pay ${kobo === 0 ? 'nothing' : formatNaira(kobo)} for ${method.name} to ${areaName(area)}.`);
      if (rate && rate.feeKobo !== kobo) lines.push(`Before: ${formatNaira(rate.feeKobo)}.`);
    }
    replaceContent(repeat, el('div', {}, lines.map((line) => el('p', {}, line)), el('p', {}, KEEP)));
  };
  fee.control.addEventListener('input', sync);
  offered.control.addEventListener('change', sync);
  sync();

  openPinnedForm({
    title: `${method.name}: ${areaName(area)}`,
    fields: { 'rates.0.feeKobo': fee, 'rates.0.minDays': minDays, 'rates.0.maxDays': maxDays, 'rates.0.coverageNote': coverageNote },
    body: [fee.wrap, free.wrap, el('div', { className: 'admin-form-2' }, minDays.wrap, maxDays.wrap), offered.wrap, courier.wrap, coverageNote.wrap, repeat],
    submitLabel: 'Save Fee',
    submit: ({ showAlert }) => {
      const feeKobo = parseNairaToKobo(fee.control.value);
      if (feeKobo === null) return void fee.setError('Enter an amount in naira, such as 2500 or 2500.50.');
      if (feeKobo === 0 && !free.control.checked) return showAlert('Confirm that delivery is free here.');
      if (needsCourier() && !courier.control.checked) return showAlert('The courier must confirm that it covers the whole state.');
      return adminService.saveDeliveryRates([{
        areaId: area.id,
        methodId: method.id,
        feeKobo,
        minDays: Number(minDays.control.value),
        maxDays: Number(maxDays.control.value),
        isActive: offered.control.checked,
        ...(feeKobo === 0 ? { confirmFree: true } : {}),
        ...(needsCourier() ? { courierCoversWholeState: true, coverageNote: coverageNote.control.value } : {}),
        version: rate?.version ?? null,
      }]);
    },
    onDone: saved('Fee saved.'),
    onOutdated,
  });
}

const VALUE_LABELS = { isActive: 'On', name: 'Name', covers: 'Covers', description: 'Description', sortOrder: 'Position', feeKobo: 'Fee', minDays: 'Shortest time', maxDays: 'Longest time', coverageNote: 'Courier\'s confirmation' };
const CHANGE_TYPES = { created: 'Created', material: 'Terms changed', wording: 'Only wording', settings: 'Setting' };
const showValue = (key, value) => {
  if (value === null || value === '') return '—';
  if (key === 'isActive') return value ? 'yes' : 'no';
  return key === 'feeKobo' ? formatNaira(value) : String(value);
};

function openHistory() {
  const list = el('div', { className: 'stack' });
  let page = 1;
  const loadHistory = createLoader(list, () => adminService.listDeliveryChanges({ page, pageSize: 20 }), (data) => {
    replaceContent(
      list,
      data.items.length === 0 ? el('p', { className: 'text-sm text-secondary' }, 'Nothing has been changed yet.') : null,
      data.items.map((change) => {
        const about = [change.methodName, change.areaName || (change.areaId ? `Anywhere in ${change.state}` : change.state)].filter(Boolean).join(': ');
        const keys = Object.keys(change.newValue).filter((key) => key in VALUE_LABELS && change.oldValue?.[key] !== change.newValue[key]);
        return el(
          'div',
          { className: 'admin-log-item' },
          el('div', { className: 'admin-log-item__head' }, el('strong', {}, about), el('span', { className: 'text-xs text-muted' }, formatDateTime(change.createdAt))),
          keys.map((key) => el('div', {}, `${VALUE_LABELS[key]}: ${change.oldValue ? `${showValue(key, change.oldValue[key])} → ` : ''}${showValue(key, change.newValue[key])}`)),
          change.changeNote ? el('div', {}, change.changeNote) : null,
          el('div', { className: 'text-xs text-muted' }, `${CHANGE_TYPES[change.changeType]} · ${change.actor.fullName}`)
        );
      }),
      data.totalPages > 1 ? createPagination({ ...data, onPageChange: (next) => { page = next; loadHistory(); } }) : null
    );
  });
  openDrawer({ title: 'Delivery History', side: 'right', content: list });
  loadHistory();
}

function createRateCell(area, method) {
  const rate = rateOf(area, method);
  return el(
    'td',
    {},
    rate
      ? [el('div', { style: { fontWeight: '600' } }, rate.feeKobo === 0 ? 'Free' : formatNaira(rate.feeKobo)), el('div', { className: 'text-xs text-secondary' }, `${rate.minDays} to ${rate.maxDays} days`), rate.isActive ? null : el('div', {}, statusBadge(false))]
      : el('div', { className: 'text-sm text-muted' }, 'Not offered'),
    smallButton(rate ? 'Change' : 'Set Fee', () => editRate(area, method), { 'aria-label': `${rate ? 'Change' : 'Set'} fee: ${method.name}, ${areaName(area)}` })
  );
}

const STATUS = { on: ['On', 'badge--success'], off: ['Off', 'badge--neutral'], 'not-ready': ['Not ready', 'badge--warning'] };
/** The one thing to do next, in words and as a button. */
function describeNext(state, { action, area, method }) {
  switch (action) {
    case 'add-method': return ['add a delivery method', 'Add Method', addMethod];
    case 'switch-method': return [`switch on ${method.name}`, 'Switch On', () => switchMethod(method)];
    case 'add-area': return [`add an area in ${state.state}`, 'Add Area', () => addArea(state.state)];
    case 'switch-area': return [`switch on ${areaName(area)}`, 'Switch On', () => switchArea(area)];
    default: return [`${rateOf(area, method) ? 'offer' : 'set'} the ${method.name} fee for ${areaName(area)}`, 'Set Fee', () => editRate(area, method)];
  }
}
function createNextStep(state, { status, missing, next }) {
  if (!next) return status === 'off' ? el('p', { className: 'text-sm text-secondary' }, 'Everything is set up. Switch it on when customers may order.') : null;
  const [text, label, onClick] = describeNext(state, next);
  return el(
    'div',
    { className: `alert ${status === 'not-ready' ? 'alert--warning' : ''} text-sm delivery-next` },
    el(
      'div',
      {},
      status === 'not-ready' ? el('p', {}, `${state.state} is switched on, but nothing can be ordered there.`) : null,
      el('p', {}, `Missing: ${missing.join(', ')}.`),
      el('p', {}, el('strong', {}, `Next: ${text}`))
    ),
    smallButton(label, onClick, { 'aria-label': `${label} for ${state.state}: ${text}` })
  );
}

function createStatePanel(state) {
  const areas = config.areas.filter((a) => a.state === state.state);
  const readiness = checkReadiness(config, state);
  const nextStep = createNextStep(state, readiness);
  const [statusText, statusClass] = STATUS[readiness.status];
  return el(
    'section',
    { className: 'admin-panel', 'aria-label': state.state },
    el(
      'div',
      { className: 'admin-panel__header' },
      el('div', { className: 'cluster' }, el('h2', { className: 'h4' }, state.state), el('span', { className: `badge ${statusClass}` }, statusText)),
      smallButton(state.isActive ? 'Switch Off' : 'Switch On', () => switchState(state), { 'aria-label': `Switch ${state.isActive ? 'off' : 'on'} ${state.state}` })
    ),
    nextStep ? el('div', { className: 'admin-panel__body' }, nextStep) : null,
    areas.length === 0
      ? null // The step above says so.
      : el(
          'div',
          { className: 'table-scroll' },
          el(
            'table',
            { className: 'data-table' },
            el('thead', {}, el('tr', {}, el('th', {}, 'Area'), config.methods.length === 0 ? el('th', {}, 'Fee') : config.methods.map((m) => el('th', {}, m.name, m.isActive ? null : ' (off)')))),
            el(
              'tbody',
              {},
              areas.map((area) =>
                el(
                  'tr',
                  {},
                  el(
                    'td',
                    { style: { minWidth: '200px' } },
                    el('div', { style: { fontWeight: '600' } }, areaName(area), ' ', area.isActive ? null : statusBadge(false)),
                    area.covers ? el('div', { className: 'text-xs text-secondary' }, area.covers) : null,
                    el(
                      'div',
                      { className: 'cluster delivery-actions' },
                      smallButton('Edit', () => editArea(area), { 'aria-label': `Edit ${areaName(area)}` }),
                      smallButton(area.isActive ? 'Switch Off' : 'Switch On', () => switchArea(area), { 'aria-label': `Switch ${area.isActive ? 'off' : 'on'} ${areaName(area)}` })
                    )
                  ),
                  config.methods.length === 0 ? el('td', { className: 'text-sm text-muted' }, 'Needs a delivery method') : config.methods.map((method) => createRateCell(area, method))
                )
              )
            )
          )
        )
  );
}

const addMethodButton = el('button', { type: 'button', className: 'btn btn--primary btn--sm delivery-first', hidden: true, onClick: addMethod }, icon('plus', { size: 15 }), 'Add Method');
const addAreaButton = el('button', { type: 'button', className: 'btn btn--sm', hidden: true, onClick: () => addArea() }, icon('plus', { size: 15 }), 'Add Area');

function render() {
  // Without a method no area can have a fee, so that is what to add first.
  const needsMethod = config.methods.length === 0;
  addMethodButton.hidden = !needsMethod;
  addAreaButton.hidden = false;
  addAreaButton.classList.toggle('btn--secondary', needsMethod);
  addAreaButton.classList.toggle('delivery-later', needsMethod);
  addAreaButton.classList.toggle('btn--primary', !needsMethod);
  const shown = config.states.filter((s) => s.isActive || config.areas.some((a) => a.state === s.state));
  replaceContent(
    root,
    el(
      'div',
      { className: 'stack' },
      notice ? el('div', { className: 'alert alert--warning', role: 'alert' }, notice) : null,
      config.areas.concat(config.methods).some((item) => item.name?.startsWith('DEMO '))
        ? el('div', { className: 'alert alert--danger', role: 'status' }, 'Everything named DEMO is an invented demonstration value. A database that holds them can never be used for the real shop.')
        : null,
      el('p', { className: 'text-sm text-secondary' }, 'Customers can order only where the state, area, method and fee are all on.'),
      el(
        'section',
        { className: 'admin-panel', 'aria-label': 'Delivery methods' },
        el('div', { className: 'admin-panel__header' }, el('h2', { className: 'h4' }, 'Methods'), smallButton('Add Method', addMethod)),
        el(
          'div',
          { className: 'admin-panel__body stack' },
          config.methods.length === 0 ? el('p', { className: 'text-sm text-secondary' }, 'No methods yet. Add one before you enter fees.') : null,
          config.methods.map((method) =>
            el(
              'div',
              { className: 'cluster', style: { justifyContent: 'space-between' } },
              el('div', {}, el('strong', {}, method.name), ' ', statusBadge(method.isActive), method.description ? el('div', { className: 'text-xs text-secondary' }, method.description) : null),
              el(
                'div',
                { className: 'cluster' },
                smallButton('Edit', () => editMethod(method), { 'aria-label': `Edit ${method.name}` }),
                smallButton(method.isActive ? 'Switch Off' : 'Switch On', () => switchMethod(method), { 'aria-label': `Switch ${method.isActive ? 'off' : 'on'} ${method.name}` })
              )
            )
          )
        )
      ),
      shown.length === 0 ? createEmptyState({ iconName: 'truck', title: 'Nothing can be delivered yet', message: 'Add a method and an area, enter a fee, then switch the state on.', actionLabel: needsMethod ? 'Add Method' : 'Add Area', onAction: () => (needsMethod ? addMethod() : addArea()) }) : shown.map(createStatePanel)
    )
  );
}

initAdminShell({
  activeSection: 'delivery',
  pageTitle: 'Delivery',
  headerActions: el(
    'div',
    { className: 'cluster' },
    el('button', { type: 'button', className: 'btn btn--ghost btn--sm', onClick: openHistory }, 'History'),
    addAreaButton,
    addMethodButton
  ),
});
load();
