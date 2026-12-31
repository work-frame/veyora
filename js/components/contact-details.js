/**
 * The shop's real contact details, from config.js. What is not set is left out.
 */

import { CONFIG } from '../config.js';
import { el } from '../core/dom.js';

const KINDS = [
  { key: 'email', label: 'Email', iconName: 'info', href: (value) => `mailto:${value}` },
  { key: 'phone', label: 'Phone', iconName: 'headphones', href: (value) => `tel:${value.replace(/[^+\d]/g, '')}` },
  { key: 'address', label: 'Address', iconName: 'package' },
  { key: 'hours', label: 'Hours', iconName: 'refresh' },
];

export function getContactDetails(contact = CONFIG.contact) {
  return KINDS.filter(({ key }) => contact[key]).map(({ key, label, iconName, href }) => ({ label, iconName, value: contact[key], href: href ? href(contact[key]) : null }));
}

/** Email and phone can be opened; the rest is text. */
export const createContactValue = ({ value, href }, className = '') => (href ? el('a', { href, className: `text-link ${className}` }, value) : el('span', { className }, value));
