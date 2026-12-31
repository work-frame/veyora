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
  // Resolve it the way the browser will: "/\\evil.com" and "/<tab>/evil.com" both leave the site.
  try {
    if (new URL(trimmed, window.location.href).origin !== window.location.origin) return fallback;
  } catch {
    return fallback;
  }
  if (!trimmed.startsWith('/') && !trimmed.startsWith('./') && !/^[a-zA-Z0-9_-]+\.html/.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}

/** A suggestion for the address of a product or category. The API decides. */
export function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
