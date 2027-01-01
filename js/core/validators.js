/**
 * Client-side form validators (UX convenience only — backend MUST re-validate).
 */

export function isValidEmail(email) {
  if (typeof email !== 'string') return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

/**
 * Validates common Nigerian mobile number formats:
 * e.g. 0803 123 4567, 08031234567, +2348031234567, 2348031234567
 */
export function isValidNigerianPhone(phone) {
  if (typeof phone !== 'string') return false;
  const digits = phone.replace(/[\s\-()]/g, '');
  return /^(\+?234|0)[789][01]\d{8}$/.test(digits);
}

export function isNonEmpty(value, minLength = 1) {
  return typeof value === 'string' && value.trim().length >= minLength;
}

/** `subject` and `phone` only where the form has them. */
export function validateContactForm({ name, email, phone, subject, message }) {
  const fieldErrors = {};
  if (!isNonEmpty(name, 2)) fieldErrors.name = 'Enter your full name.';
  if (!isValidEmail(email)) fieldErrors.email = 'Enter a valid email address.';
  if (phone && !isValidNigerianPhone(phone)) {
    fieldErrors.phone = 'Enter a valid Nigerian phone number (e.g. 0803 123 4567).';
  }
  if (subject !== undefined && !isNonEmpty(subject, 2)) fieldErrors.subject = 'Select a subject.';
  if (!isNonEmpty(message, 10)) fieldErrors.message = 'Please enter at least 10 characters.';
  return {
    valid: Object.keys(fieldErrors).length === 0,
    fieldErrors,
  };
}

/**
 * "15,000" or "₦15,000.50" as whole kobo, or null if it is not an amount.
 * Works on the digits, because 0.1 + 0.2 is not 0.3 in floating point.
 */
export function parseNairaToKobo(text) {
  const match = /^₦?(\d{1,10}|\d{1,3}(?:,\d{3}){1,3})(?:\.(\d{1,2}))?$/.exec(String(text).trim());
  if (!match) return null;
  return Number(match[1].replaceAll(',', '')) * 100 + Number((match[2] || '').padEnd(2, '0'));
}

/** "15000" or "15000.50", as it is typed into a form. */
export function koboToNairaText(kobo) {
  if (typeof kobo !== 'number') return '';
  const rest = kobo % 100;
  return `${Math.floor(kobo / 100)}${rest ? `.${String(rest).padStart(2, '0')}` : ''}`;
}
