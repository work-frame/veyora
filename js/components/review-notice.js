/**
 * The notice of a review version, on every storefront page. Unlike the announcement it
 * cannot be closed. It stays at the bottom of the window, also while a drawer is open.
 */

import { CONFIG } from '../config.js';
import { el, replaceContent } from '../core/dom.js';

/** Whether orders are fictional. Then no text may ask for a payment or announce a parcel. */
export const isReviewVersion = Boolean(CONFIG.reviewNotice);
/** One of two wordings. In HTML: the review wording as text, and the one of the real shop in data-shop-text. */
export const forReview = (reviewText, shopText) => (isReviewVersion ? reviewText : shopText);
export const NO_PAYMENT = 'Demo order — no payment required';

export function initReviewNotice(notice = CONFIG.reviewNotice) {
  if (!notice) {
    document.querySelectorAll('[data-shop-text]').forEach((node) => { node.textContent = node.dataset.shopText; });
    return;
  }
  if (document.getElementById('review-notice')) return;
  const bar = el('div', { id: 'review-notice', className: 'review-notice', role: 'region', 'aria-label': 'About this review version' }, el('p', { className: 'container' }, notice));
  document.body.append(bar);
  // Where a page explains ordering, it says so there as well.
  document.querySelectorAll('[data-review-alert]').forEach((mount) => replaceContent(mount, createReviewAlert(notice)));
  // Its height depends on the screen. Nothing else may end up underneath.
  const keepFree = () => document.documentElement.style.setProperty('--review-notice-h', `${bar.offsetHeight}px`);
  keepFree();
  new ResizeObserver(keepFree).observe(bar);
}

/** The same words inside a page, where someone decides or is told something. Null for the real shop. */
export const createReviewAlert = (notice = CONFIG.reviewNotice) => (notice ? el('div', { className: 'alert alert--warning review-alert', role: 'note' }, notice) : null);
