/**
 * A text field that filters a list, from which exactly one option is chosen. Whatever is
 * typed is only a search: leaving the field without choosing brings the last choice back.
 * Focus stays in the field; the highlighted option is announced through aria-activedescendant.
 */

import { el, replaceContent } from '../core/dom.js';
import { icon } from './icons.js';

const MAX_LIST_HEIGHT = 280;
const MIN_LIST_HEIGHT = 96;
/** Four rows. With less, the list opens above the field if there is more room there. */
const ENOUGH_BELOW = 180;
const GAP = 8;
let count = 0;

/** "FCT - Abuja" becomes "fct abuja". */
const toWords = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ');

/** The options in which a word begins with the search: "og" finds Ogun, but not Kogi. */
export function filterOptions(options, search) {
  const words = toWords(search);
  return words ? options.filter((option) => ` ${toWords(option)}`.includes(` ${words}`)) : search.trim() ? [] : options;
}

/**
 * @param {object} settings
 * @param {string} settings.label Names the list. The field itself needs a <label>.
 * @param {(value: string) => void} [settings.onChange] Only when the customer chooses something else
 * @param {(count: number) => string} [settings.describeCount] Read out while the list is open
 * @param {(search: string) => string} [settings.describeNoMatch] Shown and read out
 */
export function createCombobox({
  label,
  onChange = () => {},
  describeCount = (n) => `${n} ${n === 1 ? 'option' : 'options'} available.`,
  describeNoMatch = (search) => `Nothing matches '${search}'.`,
}) {
  const listId = `combobox-list-${(count += 1)}`;
  let options = [];
  let shown = [];
  let value = '';
  let active = -1;
  let isOpen = false;

  const input = el('input', {
    type: 'text', className: 'input combobox__input', role: 'combobox', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    'aria-autocomplete': 'list', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-controls': listId,
  });
  const list = el('ul', { id: listId, className: 'combobox__list', role: 'listbox', 'aria-label': label });
  const noMatch = el('p', { className: 'combobox__empty', hidden: true });
  const popup = el('div', { className: 'combobox__popup', hidden: true }, list, noMatch);
  const status = el('div', { className: 'sr-only', role: 'status' });
  const root = el('div', { className: 'combobox' }, input, icon('chevronDown', { size: 18, className: 'combobox__arrow' }), popup, status);

  const highlight = (index) => {
    active = index;
    [...list.children].forEach((option, i) => option.setAttribute('aria-selected', String(i === active)));
    const option = list.children[active];
    if (!option) return input.removeAttribute('aria-activedescendant');
    input.setAttribute('aria-activedescendant', option.id);
    // Not scrollIntoView, which would move the page as well.
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
  };

  /** Where there is room: not under the keyboard of a phone, nor under the review notice. */
  const place = () => {
    const field = input.getBoundingClientRect();
    const view = window.visualViewport;
    const top = view?.offsetTop ?? 0;
    const page = document.documentElement;
    const notice = parseFloat(getComputedStyle(page).getPropertyValue('--review-notice-h')) || 0;
    const below = Math.min(top + (view?.height ?? page.clientHeight), page.clientHeight - notice) - field.bottom - GAP;
    const above = field.top - top - GAP;
    const isAbove = below < ENOUGH_BELOW && above > below;
    popup.classList.toggle('combobox__popup--above', isAbove);
    list.style.maxHeight = `${Math.round(Math.min(MAX_LIST_HEIGHT, Math.max(MIN_LIST_HEIGHT, isAbove ? above : below)))}px`;
  };
  const watch = (method) => {
    window.visualViewport?.[method]('resize', place);
    window.visualViewport?.[method]('scroll', place);
    window[method]('resize', place);
    window[method]('scroll', place);
  };

  const show = (search) => {
    shown = filterOptions(options, search);
    replaceContent(
      list,
      shown.map((option, i) => el('li', { id: `${listId}-${i}`, className: `combobox__option${option === value ? ' is-chosen' : ''}`, role: 'option' }, option, option === value ? icon('checkCircle', { size: 16 }) : null))
    );
    const isEmpty = shown.length === 0;
    list.hidden = isEmpty;
    noMatch.hidden = !isEmpty;
    noMatch.textContent = isEmpty ? describeNoMatch(search.trim()) : '';
    status.textContent = isEmpty ? noMatch.textContent : describeCount(shown.length);
    input.setAttribute('aria-expanded', String(!isEmpty));
    if (!isOpen) {
      isOpen = true;
      popup.hidden = false;
      watch('addEventListener');
    }
    place();
    highlight(search.trim() ? (isEmpty ? -1 : 0) : shown.indexOf(value));
  };

  /** Also puts the last choice back, whatever was typed. */
  const close = () => {
    input.value = value;
    if (!isOpen) return;
    isOpen = false;
    popup.hidden = true;
    status.textContent = '';
    input.setAttribute('aria-expanded', 'false');
    highlight(-1);
    watch('removeEventListener');
  };

  const choose = (option) => {
    const isNew = option !== value;
    value = option;
    close();
    if (isNew) onChange(value);
  };

  const open = () => {
    if (isOpen || input.disabled || options.length === 0) return;
    show('');
    input.select(); // Typing replaces the old choice.
  };

  input.addEventListener('click', open);
  input.addEventListener('input', () => show(input.value));
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (!isOpen) {
        open();
        if (isOpen && active < 0) highlight(step > 0 ? 0 : shown.length - 1);
      } else if (shown.length > 0) {
        highlight(active < 0 ? (step > 0 ? 0 : shown.length - 1) : (active + step + shown.length) % shown.length);
      }
    } else if (!isOpen) {
      return;
    } else if (event.key === 'Enter') {
      event.preventDefault(); // Never sends the form while the list is open.
      if (active >= 0) choose(shown[active]);
    } else if (event.key === 'Tab') {
      // Focus moves on by itself, to a field that the choice may just have enabled.
      if (active >= 0) choose(shown[active]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  // Keeps focus in the field, also while the list is scrolled. A click, unlike a touch, is never part of scrolling.
  popup.addEventListener('mousedown', (event) => event.preventDefault());
  list.addEventListener('click', (event) => {
    const index = [...list.children].findIndex((option) => option.contains(event.target));
    if (index >= 0) choose(shown[index]);
  });

  return {
    root,
    input,
    get value() { return value; },
    /** Chooses without calling onChange. Anything that is not an option means no choice. */
    setValue(next) {
      value = options.includes(next) ? next : '';
      close();
    },
    /** Keeps the choice if it is still offered. */
    setOptions(next) {
      options = [...next];
      this.setValue(value);
    },
    setDisabled(isDisabled, placeholder) {
      input.disabled = isDisabled;
      input.placeholder = placeholder;
      if (isDisabled) close();
    },
  };
}
