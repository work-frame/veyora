import { randomInt } from 'node:crypto';
import { AppError } from '../../lib/errors.ts';

export function slugFrom(name: string): string {
  const slug = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/[\s-]+/g, '-')
    .replace(/^-|-$/g, '');
  if (!slug) {
    const message = 'Enter a web address, because the name has no letters that can be used in one.';
    throw new AppError('VALIDATION_ERROR', message, { slug: message });
  }
  return slug;
}

/** No 0/O or 1/I, so it survives being read aloud or written down. */
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function generateSku(): string {
  return `VYR-${Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')}`;
}
