/**
 * Full Shopping Cart Page Controller
 */

import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { createOrderSummary } from '../components/order-summary.js';
import { createEmptyState } from '../components/states.js';
import { confirmDialog } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import { icon } from '../components/icons.js';
import { cartService } from '../services/cart.service.js';
import { el, replaceContent, formatNaira, resolveAssetUrl, responsiveImageSrcSet, imageErrorHandler } from '../core/dom.js';

async function renderCart() {
  const root = document.getElementById('cart-content');
  const subtitle = document.getElementById('cart-subtitle');
  const clearBtn = document.getElementById('cart-clear-btn');
  if (!root) return;

  const res = await cartService.getCart();
  const cart = res.ok ? res.data : { items: [], itemCount: 0, subtotalKobo: 0 };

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
      const productUrl = `./product.html?slug=${encodeURIComponent(item.slug)}`;
      const decBtn = el(
        'button',
        {
          type: 'button',
          className: 'qty-stepper__btn',
          'aria-label': `Decrease quantity of ${item.name}`,
          disabled: item.quantity <= 1,
          onClick: async () => {
            const upd = await cartService.updateQuantity(item.productId, item.quantity - 1);
            if (!upd.ok) showToast(upd.error?.message || 'Unable to update quantity.', 'error');
            renderCart();
          },
        },
        '−'
      );

      const incBtn = el(
        'button',
        {
          type: 'button',
          className: 'qty-stepper__btn',
          'aria-label': `Increase quantity of ${item.name}`,
          disabled: item.quantity >= item.stockQty,
          onClick: async () => {
            const upd = await cartService.updateQuantity(item.productId, item.quantity + 1);
            if (!upd.ok) showToast(upd.error?.message || 'Stock limit reached.', 'warning');
            renderCart();
          },
        },
        '+'
      );

      return el(
        'article',
        { className: 'cart-row' },
        el(
          'a',
          { href: productUrl },
          el('img', {
            src: resolveAssetUrl(item.imageUrl),
            alt: item.imageAlt || item.name,
            className: 'cart-row__img',
            width: 96,
            height: 120,
            srcset: responsiveImageSrcSet(item.imageUrl, [160, 320]),
            sizes: '96px',
            onError: imageErrorHandler(`${item.name} image unavailable`),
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
              el('a', { href: productUrl, className: 'cart-row__title' }, item.name),
              el('span', { className: 'text-xs text-secondary tabular-nums' }, `${formatNaira(item.unitPriceKobo)} each`)
            ),
            el('span', { className: 'cart-row__line-total' }, formatNaira(item.lineTotalKobo))
          ),
          !item.isAvailable
            ? el('span', { className: 'badge badge--danger' }, `Only ${item.stockQty} currently available`)
            : null,
          el(
            'div',
            { className: 'cart-row__bottom' },
            el(
              'div',
              { className: 'qty-stepper', 'aria-label': `Quantity for ${item.name}` },
              decBtn,
              el('span', { className: 'qty-stepper__value' }, String(item.quantity)),
              incBtn
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn--ghost btn--sm',
                onClick: async () => {
                  await cartService.removeItem(item.productId);
                  showToast(`Removed "${item.name}".`, 'info');
                  renderCart();
                },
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
        el('a', { href: './checkout.html', className: 'btn btn--primary btn--block btn--lg' }, 'Proceed to Checkout'),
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
      await cartService.clearCart();
      showToast('Cart cleared.', 'info');
      renderCart();
    }
  });
  await renderCart();
}

boot();
