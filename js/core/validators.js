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

export function validateContactForm({ name, email, phone, subject, message }) {
  const fieldErrors = {};
  if (!isNonEmpty(name, 2)) fieldErrors.name = 'Enter your full name.';
  if (!isValidEmail(email)) fieldErrors.email = 'Enter a valid email address.';
  if (phone && !isValidNigerianPhone(phone)) {
    fieldErrors.phone = 'Enter a valid Nigerian phone number (e.g. 0803 123 4567).';
  }
  if (!isNonEmpty(subject, 2)) fieldErrors.subject = 'Select a subject.';
  if (!isNonEmpty(message, 10)) fieldErrors.message = 'Please enter at least 10 characters.';
  return {
    valid: Object.keys(fieldErrors).length === 0,
    fieldErrors,
  };
}
