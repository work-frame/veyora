import { z } from 'zod';
import { NIGERIAN_STATES } from '../../lib/nigerian-states.ts';
import { fullName, isNigerianMobile } from '../auth/auth.schemas.ts';

const text = (min: number, max: number, message: string) =>
  z.string(message).trim().min(min, message).max(max, `Use ${max} characters or fewer.`);

const fields = {
  label: text(2, 50, 'Add a short label (e.g. Home, Office).'),
  recipientName: fullName,
  phone: text(1, 30, 'Enter a valid Nigerian phone number.').refine(isNigerianMobile, 'Enter a valid Nigerian phone number.'),
  street: text(5, 200, 'Enter the street address.'),
  landmark: z.string().trim().max(200, 'Use 200 characters or fewer.'),
  city: text(2, 100, 'Enter city or town.'),
  state: z.enum(NIGERIAN_STATES, 'Select a state.'),
  isDefault: z.boolean(),
};

export const createAddressBody = z.strictObject({
  ...fields,
  landmark: fields.landmark.default(''),
  isDefault: fields.isDefault.default(false),
});
/** Only the fields sent are changed. */
export const updateAddressBody = z.strictObject(fields).partial();

export const addressResponse = z.object({
  id: z.uuid(),
  label: z.string(),
  recipientName: z.string(),
  phone: z.string(),
  street: z.string(),
  landmark: z.string(),
  city: z.string(),
  state: z.string(),
  isDefault: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type AddressResponse = z.infer<typeof addressResponse>;
