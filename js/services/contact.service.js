/**
 * Contact Inquiry Service (Mock Preview — does not send real emails)
 */

import { validateContactForm } from '../core/validators.js';
import { getMockDb, saveMockDb, generateId } from '../mock/mock-store.js';
import { ok, fail } from '../mock/mock-client.js';

export const contactService = {
  async submitInquiry(payload) {
    const { valid, fieldErrors } = validateContactForm(payload);
    if (!valid) {
      return fail('VALIDATION_ERROR', 'Please review the highlighted fields.', fieldErrors);
    }

    const db = getMockDb();
    const record = {
      id: generateId('msg'),
      ...payload,
      createdAt: new Date().toISOString(),
    };
    db.contactMessages = db.contactMessages || [];
    db.contactMessages.unshift(record);
    saveMockDb(db);

    return ok({
      id: record.id,
      message: 'Inquiry saved in preview mode (no real email sent until backend integration).',
    });
  },
};
