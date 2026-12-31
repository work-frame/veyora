/**
 * The only module that talks to the Veyora API.
 * Every call resolves to a ServiceResult and never throws.
 */

import { CONFIG } from '../config.js';
import { emit } from './events.js';

function failure(code, message) {
  return { ok: false, data: null, error: { code, message } };
}

/**
 * @param {'GET'|'POST'|'PATCH'|'PUT'|'DELETE'} method
 * @param {string} path Path below the API base, e.g. '/auth/login'
 * @param {object} [body]
 * @param {Record<string, string>} [headers]
 */
export async function apiRequest(method, path, body, headers = {}) {
  let response;
  try {
    response = await fetch(`${CONFIG.apiBaseUrl}${path}`, {
      method,
      // The session is an HttpOnly cookie: scripts never see or store it.
      credentials: 'same-origin',
      headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return failure('NETWORK_ERROR', 'Unable to reach Veyora. Check your connection and try again.');
  }

  let result;
  try {
    result = await response.json();
  } catch {
    result = null;
  }
  if (typeof result?.ok !== 'boolean') {
    return failure('UNKNOWN', 'Something went wrong. Please try again.');
  }
  // Outside the sign-in endpoints, 401 means the session has ended.
  if (response.status === 401 && !path.startsWith('/auth/')) emit('auth:changed', null);
  return result;
}
