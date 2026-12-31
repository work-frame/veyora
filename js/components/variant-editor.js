/**
 * Prices, stock and SKUs of a product: one set of fields for a simple product,
 * or a table with one row for each combination of its options.
 */

import { createField, textArea, textInput } from './admin-form.js';
import { icon } from './icons.js';
import { el, replaceContent, formatOptions } from '../core/dom.js';
import { koboToNairaText, parseNairaToKobo } from '../core/validators.js';

const MAX_OPTIONS = 5;
const MAX_VARIANTS = 200;

/** Every combination of the options' values. One empty combination if there are no options. */
export function combine(options) {
  return options.reduce((all, { name, values }) => all.flatMap((one) => values.map((value) => ({ ...one, [name]: value }))), [{}]);
}
/** Whether a variant has exactly one offered value for every option. */
export function fits(variantOptions, options) {
  return Object.keys(variantOptions).length === options.length && options.every(({ name, values }) => values.includes(variantOptions[name]));
}
const same = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([name, value]) => b[name] === value);

/** One value on each line, because a value may contain a comma. */
const linesOf = (text) => [...new Set(text.split('\n').map((line) => line.trim().replace(/ +/g, ' ')).filter(Boolean))];

export function createVariantEditor(product) {
  let options = (product?.options || []).map((o) => ({ name: o.name, values: [...o.values] }));
  let removed = [];
  const createRow = (variant, defaults = {}) => {
    const isNew = !variant.id;
    const label = formatOptions(variant.options) || 'this product';
    const field = (name, title, attrs, hint) => createField(title, textInput({ 'aria-label': `${title}: ${label}`, ...attrs }), { hint });
    return {
      variant,
      isNew,
      fields: {
        priceKobo: field('priceKobo', 'Price (₦) *', { inputmode: 'decimal', value: koboToNairaText(variant.priceKobo ?? defaults.priceKobo), placeholder: 'e.g. 15000' }),
        compareAtPriceKobo: field('compareAtPriceKobo', 'Price Before (₦)', { inputmode: 'decimal', value: koboToNairaText(variant.compareAtPriceKobo), placeholder: 'optional' }),
        sku: field('sku', 'SKU', { className: 'input font-mono', maxlength: 64, value: variant.sku || '', placeholder: 'made for you' }),
        stockQty: isNew ? field('stockQty', 'Opening Stock', { type: 'number', min: '0', step: '1', value: '0' }) : null,
        lowStockThreshold: field('lowStockThreshold', 'Low Alert At', { type: 'number', min: '0', step: '1', value: String(variant.lowStockThreshold ?? 5) }),
      },
      active: el('input', { type: 'checkbox', 'aria-label': `Sell ${label}`, checked: variant.isActive ?? true }),
      error: el('p', { className: 'field__error', hidden: true }),
    };
  };

  const existing = product?.variants || [];
  let rows = existing.filter((v) => fits(v.options, options)).map((v) => createRow(v));
  // A product without options has one variant on sale. Others are left from when it had options.
  if (options.length === 0 && rows.length > 1) rows = [rows.find((r) => r.variant.isActive) || rows[0]];
  if (rows.length === 0) rows = combine(options).slice(0, MAX_VARIANTS).map((o) => createRow({ options: o }));

  const stockText = (row) => `${row.variant.stockQty} available`;
  const pricesMount = el('div', { className: 'stack' });
  const optionsMount = el('div', { className: 'stack' });
  const notice = el('div', { className: 'alert alert--warning text-sm', role: 'status', hidden: true });

  const renderRows = () => {
    if (options.length === 0) {
      const [row] = rows;
      const { priceKobo, compareAtPriceKobo, sku, stockQty, lowStockThreshold } = row.fields;
      replaceContent(
        pricesMount,
        el('div', { className: 'admin-form-2' }, priceKobo.wrap, compareAtPriceKobo.wrap),
        el('div', { className: 'admin-form-2' }, sku.wrap, lowStockThreshold.wrap),
        stockQty?.wrap,
        row.isNew ? null : el('p', { className: 'text-sm text-secondary' }, `Stock: ${stockText(row)}. `, el('a', { href: 'inventory.html', className: 'text-link' }, 'Change it in Inventory'), ', so that it is recorded.'),
        row.error
      );
      return;
    }
    const heading = (text, className) => el('th', { className }, text);
    replaceContent(
      pricesMount,
      el(
        'div',
        { className: 'table-scroll' },
        el(
          'table',
          { className: 'data-table variant-table' },
          el('thead', {}, el('tr', {}, heading('Combination'), heading('Price (₦) *'), heading('Price Before (₦)'), heading('SKU'), heading('Stock'), heading('Low Alert At'), heading('Sell'), heading(''))),
          el(
            'tbody',
            {},
            rows.map((row) => {
              const cell = (field) => el('td', {}, field.control, field.wrap.querySelector('.field__error'));
              return el(
                'tr',
                {},
                el('td', {}, el('strong', {}, formatOptions(row.variant.options)), row.error),
                cell(row.fields.priceKobo),
                cell(row.fields.compareAtPriceKobo),
                cell(row.fields.sku),
                row.isNew ? cell(row.fields.stockQty) : el('td', { className: 'text-secondary' }, stockText(row)),
                cell(row.fields.lowStockThreshold),
                el('td', {}, row.active),
                el('td', {}, el('button', {
                  type: 'button', className: 'icon-btn', 'aria-label': `Remove ${formatOptions(row.variant.options)}`,
                  disabled: rows.length === 1,
                  onClick: () => {
                    rows = rows.filter((r) => r !== row);
                    if (!row.isNew) removed.push(row);
                    render();
                  },
                }, icon('trash', { size: 16 })))
              );
            })
          )
        )
      ),
      el('p', { className: 'text-xs text-muted' }, 'Opening stock is entered once. Later changes are made in Inventory, so that they are recorded.')
    );
  };

  const renderNotice = () => {
    notice.hidden = removed.length === 0;
    replaceContent(notice, `When you save, these are no longer sold: ${removed.map((r) => formatOptions(r.variant.options) || 'the version without options').join('; ')}. Those with stock history are kept, switched off.`);
  };
  const render = () => { renderRows(); renderNotice(); };

  // The options themselves
  const optionRows = options.map((o) => ({ name: o.name, values: o.values.join('\n') }));
  const optionError = el('p', { className: 'field__error', role: 'alert', hidden: true });
  const showOptionError = (message) => {
    optionError.hidden = !message;
    optionError.textContent = message;
  };
  let isDirty = false; // Typed, but not yet applied to the table.

  const applyOptions = () => {
    const next = optionRows.map((r) => ({ name: r.name.trim(), values: linesOf(r.values) })).filter((o) => o.name || o.values.length > 0);
    if (next.some((o) => !o.name || o.values.length === 0)) return showOptionError('Give every option a name and at least one value.');
    if (new Set(next.map((o) => o.name.toLowerCase())).size < next.length) return showOptionError('Option names must be different.');
    const combinations = combine(next);
    if (combinations.length > MAX_VARIANTS) return showOptionError(`These options make ${combinations.length} combinations. The most is ${MAX_VARIANTS}.`);
    showOptionError('');
    const known = [...rows, ...removed];
    const defaults = { priceKobo: parseNairaToKobo(rows[0].fields.priceKobo.control.value) ?? undefined };
    options = next;
    // A version that comes back keeps its identity, its stock and what was typed.
    rows = combinations.map((o) => known.find((r) => same(r.variant.options, o)) || createRow(existing.find((v) => same(v.options, o)) || { options: o }, defaults));
    removed = known.filter((r) => !r.isNew && !rows.includes(r));
    isDirty = false;
    render();
    renderOptions();
  };

  const renderOptions = () => {
    const change = (row, key) => (event) => { row[key] = event.target.value; isDirty = true; };
    replaceContent(
      optionsMount,
      optionRows.map((row, index) =>
        el(
          'div',
          { className: 'option-editor-row' },
          el('input', { type: 'text', className: 'input', maxlength: 50, placeholder: 'Option, e.g. Size', 'aria-label': `Option ${index + 1} name`, value: row.name, onInput: change(row, 'name') }),
          textArea(row.values, { 'aria-label': `Option ${index + 1} values, one on each line`, placeholder: 'One value on each line', onInput: change(row, 'values') }),
          el('button', { type: 'button', className: 'icon-btn', 'aria-label': `Remove option ${index + 1}`, onClick: () => { optionRows.splice(index, 1); isDirty = true; renderOptions(); } }, icon('trash', { size: 16 }))
        )
      ),
      optionError,
      el(
        'div',
        { className: 'cluster' },
        optionRows.length < MAX_OPTIONS ? el('button', { type: 'button', className: 'btn btn--soft btn--sm', onClick: () => { optionRows.push({ name: '', values: '' }); renderOptions(); } }, icon('plus', { size: 14 }), 'Add Option') : null,
        optionRows.length > 0 || options.length > 0 ? el('button', { type: 'button', className: 'btn btn--secondary btn--sm', onClick: applyOptions }, 'Update Combinations') : null
      )
    );
  };

  /** What the API expects, or null after marking what is wrong. */
  function read() {
    if (isDirty) {
      showOptionError('Press "Update Combinations" first, so that you see what will be sold.');
      optionError.scrollIntoView?.({ block: 'center' });
      return null;
    }
    let first = null;
    const variants = rows.map((row) => {
      const { priceKobo, compareAtPriceKobo, sku, stockQty, lowStockThreshold } = row.fields;
      row.error.hidden = true;
      const fail = (field, message) => { field.setError(message); first ||= field.control; };
      for (const field of Object.values(row.fields)) field?.setError('');
      const price = parseNairaToKobo(priceKobo.control.value);
      if (!price) fail(priceKobo, 'Enter an amount.');
      const before = compareAtPriceKobo.control.value.trim() === '' ? null : parseNairaToKobo(compareAtPriceKobo.control.value);
      if (before === null && compareAtPriceKobo.control.value.trim() !== '') fail(compareAtPriceKobo, 'Enter an amount.');
      const units = (field) => {
        const number = Number(field.control.value);
        if (field.control.value === '' || !Number.isInteger(number) || number < 0) fail(field, 'Enter a whole number.');
        return number;
      };
      return {
        ...(row.isNew ? { stockQty: units(stockQty) } : { id: row.variant.id }),
        options: row.variant.options,
        ...(sku.control.value.trim() ? { sku: sku.control.value } : {}),
        priceKobo: price,
        compareAtPriceKobo: before,
        lowStockThreshold: units(lowStockThreshold),
        isActive: options.length === 0 ? true : row.active.checked,
      };
    });
    if (first) {
      first.focus();
      return null;
    }
    return { options, variants };
  }

  /** The API names the row, such as "variants.2.sku". Returns whether anything was marked. */
  function showErrors(fieldErrors = {}) {
    let count = 0;
    for (const [name, message] of Object.entries(fieldErrors)) {
      const [, index, key] = /^variants\.(\d+)\.?(\w*)/.exec(name) || [];
      const row = rows[index];
      if (!row) continue;
      count += 1;
      if (row.fields[key]) row.fields[key].setError(message);
      else {
        row.error.hidden = false;
        row.error.textContent = message;
      }
    }
    return count > 0;
  }

  render();
  renderOptions();
  const node = el(
    'section',
    { className: 'card stack' },
    el('h2', { className: 'h4' }, 'Options, Prices & Stock'),
    el('p', { className: 'text-sm text-secondary' }, 'Add options only if customers must choose, for example a size or colour. Product prices include VAT.'),
    optionsMount,
    notice,
    pricesMount
  );
  return { node, read, showErrors, getRemoved: () => removed };
}
