import { AppError } from '../lib/errors.ts';

interface Violation {
  field?: string;
  message: string;
}

/** Turns named constraint violations into messages an admin can act on. */
export async function translateViolations<T>(violations: Record<string, Violation>, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    const name = err instanceof Error && 'constraint' in err ? String(err.constraint) : '';
    const violation = violations[name];
    if (!violation) throw err;
    throw new AppError(
      'CONFLICT',
      violation.message,
      violation.field ? { [violation.field]: violation.message } : undefined,
    );
  }
}
