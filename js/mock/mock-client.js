/**
 * Shared Mock Result Helpers
 * Matches the ServiceResult<T> contract defined in docs/frontend-design.md.
 */

export function ok(data) {
  return { ok: true, data, error: null };
}

export function fail(code, message, fieldErrors = undefined) {
  return {
    ok: false,
    data: null,
    error: fieldErrors ? { code, message, fieldErrors } : { code, message },
  };
}

/**
 * Resolves asynchronously while avoiding unnecessary artificial latency.
 * Pass a positive ms value if explicitly previewing skeleton loading states.
 * @param {number} [ms=0]
 */
export function delay(ms = 0) {
  if (!ms) return Promise.resolve();
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}
