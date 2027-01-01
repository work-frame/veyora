import { z } from 'zod';
import { email, fullName } from '../auth/auth.schemas.ts';

export const contactBody = z.strictObject({
  name: fullName,
  email,
  /** Free text, because people mistype it. Nothing is looked up, so the answer reveals nothing. */
  orderNumber: z.string().trim().max(40, 'Use 40 characters or fewer.').default(''),
  message: z.string('Enter your message.').trim().min(10, 'Enter at least 10 characters.').max(2_000, 'Use 2,000 characters or fewer.'),
});
/** Whether the shop has an address for messages, so whether there is a form. */
export const contactStatus = z.strictObject({ available: z.boolean() });
export const contactResponse = z.strictObject({ message: z.string() });
