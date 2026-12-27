import type { z } from 'zod';
import { AppError, type FieldErrors } from '../lib/errors.ts';

export function parseInput<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input ?? {});
  if (result.success) return result.data;

  const fieldErrors: FieldErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path.join('.');
    if (field) fieldErrors[field] ??= issue.message;
  }
  if (Object.keys(fieldErrors).length === 0) {
    throw new AppError('VALIDATION_ERROR', 'The request contains unexpected fields.');
  }
  throw new AppError('VALIDATION_ERROR', 'Please fix the highlighted fields.', fieldErrors);
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** A malformed ID cannot match anything, so it is "not found" rather than a database error. */
export function parseId(value: unknown): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new AppError('NOT_FOUND', 'The requested resource was not found.');
  return value;
}
