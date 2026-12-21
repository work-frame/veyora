/**
 * Query string & safe internal redirect helpers.
 */

export function getQueryParams() {
  return new URLSearchParams(window.location.search);
}

export function getQueryParam(key, fallback = '') {
  const value = getQueryParams().get(key);
  return value === null ? fallback : value;
}

export function buildUrl(path, params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== '') {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

/**
 * Only permit same-origin relative redirects to prevent open-redirect bugs.
 * @param {string} target
 * @param {string} fallback
 */
export function sanitizeRedirect(target, fallback = './index.html') {
  if (!target || typeof target !== 'string') return fallback;
  const trimmed = target.trim();
  if (trimmed.startsWith('//') || trimmed.includes('://') || trimmed.toLowerCase().startsWith('javascript:')) {
    return fallback;
  }
  if (!trimmed.startsWith('/') && !trimmed.startsWith('./') && !/^[a-zA-Z0-9_-]+\.html/.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}
