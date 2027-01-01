import { z } from 'zod';

// Rules and wording match js/core/validators.js and the existing forms.
export const fullName = z.string('Enter your full name.').trim().min(2, 'Enter your full name.').max(120, 'Use 120 characters or fewer.');
export const email = z
  .string('Enter a valid email address.')
  .trim()
  .toLowerCase()
  .max(254, 'Enter a valid email address.')
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, 'Enter a valid email address.');
/** Spaces, hyphens and brackets are allowed. */
export const isNigerianMobile = (v: string) => /^(\+?234|0)[789][01]\d{8}$/.test(v.replace(/[\s\-()]/g, ''));
const phone = z
  .string()
  .trim()
  .max(30, 'Enter a valid Nigerian phone number.')
  .refine((v) => v === '' || isNigerianMobile(v), 'Enter a valid Nigerian phone number.')
  .optional()
  .transform((v) => v || null);
// The upper bound stops very long passwords being used to exhaust CPU.
const newPassword = z.string('Use at least 8 characters.').min(8, 'Use at least 8 characters.').max(128, 'Use 128 characters or fewer.');
const password = z.string('Enter your password.').min(1, 'Enter your password.').max(128, 'Use 128 characters or fewer.');
const token = z.string().max(100);

// strictObject: unknown fields such as "role" are rejected, not ignored.
export const registerBody = z.strictObject({
  fullName,
  email,
  phone,
  password: newPassword,
  acceptTerms: z.literal(true, 'Please accept the terms to continue.'),
});
export const confirmRegistrationBody = z.strictObject({ token, password });
export const loginBody = z.strictObject({
  email,
  password,
  /** Only for administrators who have sign-in codes. */
  code: z.string().transform((v) => v.replace(/\s/g, '')).pipe(z.string().regex(/^\d{6}$/, 'Enter the 6 digits from your authenticator app.')).optional(),
});
export const requestResetBody = z.strictObject({ email });
export const confirmResetBody = z.strictObject({ token, password: newPassword });
export const updateProfileBody = z.strictObject({ fullName, phone });

const ADMIN_PASSWORD_MIN = 15;
const adminPasswordHint = `Use at least ${ADMIN_PASSWORD_MIN} characters.`;
/** Applies wherever an administrator's password is chosen. */
export const adminPassword = z.string().min(ADMIN_PASSWORD_MIN, adminPasswordHint).max(128, 'Use 128 characters or fewer.');

export const initialAdmin = z.strictObject({
  fullName,
  email,
  password: adminPassword,
});

export const userResponse = z.object({
  id: z.uuid(),
  fullName: z.string(),
  email: z.string(),
  phone: z.string(),
  role: z.enum(['customer', 'admin']),
  createdAt: z.iso.datetime(),
});
export type UserResponse = z.infer<typeof userResponse>;
