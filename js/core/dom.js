/**
 * Safe DOM Creation & Formatting Helpers
 *
 * Always construct dynamic content via DOM nodes and textContent.
 * Never pass untrusted API or user strings to innerHTML.
 */

const BOOLEAN_ATTRS = new Set(['disabled', 'checked', 'selected', 'required', 'readonly', 'hidden', 'open', 'novalidate']);

/**
 * Create an element with attributes, event listeners, and children.
 * @param {string} tag
 * @param {Record<string, any>} [attrs]
 * @param  {...(Node|string|number|null|undefined|false)} children
 * @returns {HTMLElement}
 */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);

  if (attrs && typeof attrs === 'object') {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined || value === false) continue;

      if (key === 'className') {
        node.className = String(value);
      } else if (key === 'dataset' && typeof value === 'object') {
        for (const [dKey, dVal] of Object.entries(value)) {
          if (dVal !== null && dVal !== undefined) {
            node.dataset[dKey] = String(dVal);
          }
        }
      } else if (key === 'style' && typeof value === 'object') {
        Object.assign(node.style, value);
      } else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (BOOLEAN_ATTRS.has(key)) {
        node.setAttribute(key, '');
        if (key in node) node[key] = true;
      } else {
        node.setAttribute(key, String(value));
      }
    }
  }

  appendChildren(node, children);
  return node;
}

/**
 * Safely append nested children (ignores null/undefined/false).
 * @param {Node} parent
 * @param {Array<any>} children
 */
export function appendChildren(parent, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) {
      appendChildren(parent, child);
    } else if (child instanceof Node) {
      parent.appendChild(child);
    } else {
      parent.appendChild(document.createTextNode(String(child)));
    }
  }
}

/**
 * Replace all children of an element safely.
 * @param {Element|null} container
 * @param  {...any} children
 */
export function replaceContent(container, ...children) {
  if (!container) return;
  container.replaceChildren();
  appendChildren(container, children);
}

/** Resolve a local asset or preserve a remote/data image URL. */
export function resolveAssetUrl(path, prefix = './') {
  if (!path) return '';
  if (/^(?:https?:)?\/\//i.test(path) || path.startsWith('data:') || path.startsWith('blob:')) return path;
  return `${prefix}${path}`;
}

/**
 * Build responsive Unsplash candidates without changing the existing asset contract.
 * Local and non-Unsplash images intentionally return an empty srcset.
 */
export function responsiveImageSrcSet(path, widths = [400, 800, 1200], prefix = './') {
  const resolved = resolveAssetUrl(path, prefix);
  if (!/^https?:\/\/images\.unsplash\.com\//i.test(resolved)) return '';

  try {
    const source = new URL(resolved);
    return widths
      .filter((width) => Number.isFinite(width) && width > 0)
      .map((width) => {
        const candidate = new URL(source);
        candidate.searchParams.set('w', String(Math.round(width)));
        return `${candidate.toString()} ${Math.round(width)}w`;
      })
      .join(', ');
  } catch {
    return '';
  }
}

/** Replace a failed remote photo with a neutral, accessible image-unavailable state. */
export function imageErrorHandler(label = 'Image unavailable') {
  return (event) => {
    const image = event.currentTarget;
    if (!image || image.dataset.fallbackApplied === 'true') return;
    image.dataset.fallbackApplied = 'true';
    const fallback = document.createElement('span');
    fallback.className = 'image-fallback';
    fallback.setAttribute('role', 'img');
    fallback.setAttribute('aria-label', label);
    fallback.textContent = 'Image unavailable';
    image.replaceWith(fallback);
  };
}

/** An image, or the same neutral state at once if there is none. `attrs` are those of the img. */
export function imageOrFallback(url, label, attrs) {
  if (!url) return el('span', { className: 'image-fallback', role: 'img', 'aria-label': `${label} has no image` }, 'No image');
  return el('img', { alt: label, onError: imageErrorHandler(`${label} image unavailable`), ...attrs });
}

/** "Small, Black", or an empty string for a product without options. */
export function formatOptions(options) {
  return Object.values(options || {}).join(', ');
}

/**
 * Format an integer kobo amount as Nigerian Naira.
 * TEMP DEFAULT: Whole Naira when kobo % 100 === 0 (e.g., ₦15,000); two decimals otherwise.
 * @param {number|null|undefined} kobo
 * @returns {string}
 */
export function formatNaira(kobo) {
  if (typeof kobo !== 'number' || Number.isNaN(kobo)) {
    return '—';
  }
  const naira = kobo / 100;
  const hasKobo = kobo % 100 !== 0;

  try {
    return new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency: 'NGN',
      minimumFractionDigits: hasKobo ? 2 : 0,
      maximumFractionDigits: hasKobo ? 2 : 0,
    }).format(naira);
  } catch {
    const formatted = naira.toLocaleString('en-US', {
      minimumFractionDigits: hasKobo ? 2 : 0,
      maximumFractionDigits: hasKobo ? 2 : 0,
    });
    return `₦${formatted}`;
  }
}

/**
 * Format an ISO date string concisely for en-NG.
 * @param {string|null|undefined} iso
 * @returns {string}
 */
export function formatDate(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('en-NG', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(date);
  } catch {
    return date.toDateString();
  }
}

/** A date with its time, in Nigerian time. */
export function formatDateTime(iso) {
  return new Intl.DateTimeFormat('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

/**
 * Simple debounce utility for search inputs and resize handlers.
 * @param {Function} fn
 * @param {number} waitMs
 */
export function debounce(fn, waitMs = 250) {
  let timer;
  return (...args) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), waitMs);
  };
}
