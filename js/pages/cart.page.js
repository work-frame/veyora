/**
 * Full Shopping Cart Page Controller
 */

import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { createOrderSummary } from '../components/order-summary.js';
import { createReviewAlert } from '../components/review-notice.js';
import { createEmptyState, createErrorState } from '../components/states.js';
import { confirmDialog } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import { icon } from '../components/icons.js';
import { cartService } from '../services/cart.service.js';
import { el, replaceContent, formatNaira, formatOptions, resolveAssetUrl, responsiveImageSrcSet, imageOrFallback } from '../core/dom.js';

const STATUS_NOTES = {
  unavailable: () => 'No longer sold. Please remove it.',
  out_of_stock: () => 'Out of stock',
  insufficient_stock: (item) => `Only ${item.stockQty} left`,
};

let isChanging = false;

/** One change at a time, then the cart as the server has it. */
async function change(request, { success, failure }) {
  if (isChanging) return;
  isChanging = true;
  document.getElementById('cart-content')?.setAttribute('aria-busy', 'true');
  const res = await request();
  if (!res.ok) showToast(res.error?.message || failure, 'error');
  else if (success) showToast(success, 'info');
  await renderCart();
  document.getElementById('cart-content')?.removeAttribute('aria-busy');
  isChanging = false;
}

async function renderCart() {
  const root = document.getElementById('cart-content');
  const subtitle = document.getElementById('cart-subtitle');
  const clearBtn = document.getElementById('cart-clear-btn');
  if (!root) return;

  const res = await cartService.getCart();
  if (!res.ok) {
    if (subtitle) subtitle.textContent = '';
    if (clearBtn) clearBtn.hidden = true;
    replaceContent(root, createErrorState({ title: 'Unable to load your cart', message: res.error?.message, onRetry: renderCart }));
    return;
  }
  const cart = res.data;
  const hasProblems = cart.items.some((item) => !item.isAvailable);

  if (subtitle) {
    subtitle.textContent = cart.itemCount === 0
      ? 'No items in your cart'
      : `${cart.itemCount} ${cart.itemCount === 1 ? 'item' : 'items'} in your cart`;
  }
  if (clearBtn) clearBtn.hidden = cart.items.length === 0;

  if (cart.items.length === 0) {
    replaceContent(
      root,
      createEmptyState({
        iconName: 'cart',
        title: 'Your shopping cart is empty',
        message: 'Browse electronics, fashion, home essentials, beauty, fitness gear, and accessories to add items.',
        actionLabel: 'Continue Shopping',
        actionHref: './shop.html',
      })
    );
    return;
  }

  const listEl = el(
    'div',
    { className: 'cart-list' },
    cart.items.map((item) => {
      const isSold = item.status !== 'unavailable'; // Otherwise its product page is gone too.
      const productLink = isSold ? { href: `./product.html?slug=${encodeURIComponent(item.slug)}` } : {};
      const optionText = formatOptions(item.options);
      const fullName = [item.name, optionText].filter(Boolean).join(', ');
      const decBtn = el(
        'button',
        {
          type: 'button',
          className: 'qty-stepper__btn',
          'aria-label': `Decrease quantity of ${fullName}`,
          disabled: item.quantity <= 1 || item.stockQty <= 0,
          // From more than is in stock, straight down to what is left.
          onClick: () => change(() => cartService.updateQuantity(item.id, Math.min(item.quantity - 1, Math.max(1, item.stockQty))), { failure: 'Unable to update quantity.' }),
        },
        '−'
      );

      const incBtn = el(
        'button',
        {
          type: 'button',
          className: 'qty-stepper__btn',
          'aria-label': `Increase quantity of ${fullName}`,
          disabled: item.quantity >= item.stockQty,
          onClick: () => change(() => cartService.updateQuantity(item.id, item.quantity + 1), { failure: 'Unable to update quantity.' }),
        },
        '+'
      );

      return el(
        'article',
        { className: 'cart-row' },
        el(
          isSold ? 'a' : 'div',
          productLink,
          imageOrFallback(item.imageUrl, item.name, {
            src: resolveAssetUrl(item.imageUrl),
            alt: item.imageAlt || item.name,
            className: 'cart-row__img',
            width: 96,
            height: 120,
            srcset: responsiveImageSrcSet(item.imageUrl, [160, 320]),
            sizes: '96px',
          })
        ),
        el(
          'div',
          { className: 'cart-row__body' },
          el(
            'div',
            { className: 'cart-row__top' },
            el(
              'div',
              { className: 'stack', style: { '--stack-gap': '0.2rem', minWidth: '0' } },
              el('span', { className: 'text-xs text-muted' }, item.categoryName || ''),
              el(isSold ? 'a' : 'span', { ...productLink, className: 'cart-row__title' }, item.name),
              optionText ? el('span', { className: 'text-xs text-secondary' }, optionText) : null,
              isSold ? el('span', { className: 'text-xs text-secondary tabular-nums' }, `${formatNaira(item.unitPriceKobo)} each`) : null,
              isSold && item.priceChanged ? el('span', { className: 'text-xs text-muted' }, `The price was ${formatNaira(item.priceWhenAddedKobo)} when you added this.`) : null
            ),
            isSold ? el('span', { className: 'cart-row__line-total' }, formatNaira(item.lineTotalKobo)) : null
          ),
          !item.isAvailable
            ? el('span', { className: 'badge badge--danger' }, (STATUS_NOTES[item.status] || STATUS_NOTES.insufficient_stock)(item))
            : null,
          el(
            'div',
            { className: 'cart-row__bottom' },
            isSold
              ? el(
                  'div',
                  { className: 'qty-stepper', role: 'group', 'aria-label': `Quantity for ${fullName}` },
                  decBtn,
                  el('span', { className: 'qty-stepper__value' }, String(item.quantity)),
                  incBtn
                )
              : null,
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn--ghost btn--sm',
                'aria-label': `Remove ${fullName}`,
                onClick: () => change(() => cartService.removeItem(item.id), { success: `Removed "${fullName}".`, failure: 'Unable to remove this item.' }),
              },
              icon('trash', { size: 15 }),
              'Remove'
            )
          )
        )
      );
    })
  );

  const summary = el(
    'div',
    { className: 'sticky-summary' },
    createOrderSummary({
      title: 'Order Summary',
      subtotalKobo: cart.subtotalKobo,
      deliveryFeeKobo: null,
      actionNode: el(
        'div',
        { className: 'stack', style: { '--stack-gap': '0.5rem' } },
        hasProblems ? el('p', { className: 'alert alert--warning text-sm', role: 'status' }, 'Some items cannot be bought as they are. Change or remove them to continue. They are not part of the subtotal.') : null,
        createReviewAlert(),
        hasProblems
          ? el('button', { type: 'button', className: 'btn btn--primary btn--block btn--lg', disabled: true }, 'Proceed to Checkout')
          : el('a', { href: './checkout.html', className: 'btn btn--primary btn--block btn--lg' }, 'Proceed to Checkout'),
        el('a', { href: './shop.html', className: 'btn btn--secondary btn--block' }, 'Continue Shopping')
      ),
    })
  );

  replaceContent(root, el('div', { className: 'split-commerce' }, listEl, summary));
}

async function boot() {
  await Promise.all([initHeader({ activePage: 'cart' }), initFooter()]);
  document.getElementById('cart-clear-btn')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Clear shopping cart?',
      message: 'All items currently in your cart will be removed.',
      confirmLabel: 'Clear Cart',
      variant: 'danger',
    });
    if (ok) {
      await change(() => cartService.clearCart(), { success: 'Cart cleared.', failure: 'Unable to clear your cart.' });
    }
  });
  await renderCart();
}

boot();
