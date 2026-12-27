/**
 * Customer Order History Controller
 */

import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { createEmptyState, createErrorState } from '../components/states.js';
import { showToast } from '../components/toast.js';
import { icon } from '../components/icons.js';
import { authService } from '../services/auth.service.js';
import { orderService } from '../services/order.service.js';
import { el, replaceContent, formatNaira, formatDate, resolveAssetUrl, responsiveImageSrcSet, imageErrorHandler } from '../core/dom.js';

const STATUS_BADGE = {
  pending: 'badge--warning',
  confirmed: 'badge--info',
  processing: 'badge--info',
  shipped: 'badge--brand',
  delivered: 'badge--success',
  cancelled: 'badge--danger',
};

let statusFilter = '';

async function renderOrders() {
  const root = document.getElementById('orders-root');
  if (!root) return;

  const userRes = await authService.getCurrentUser();
  if (!userRes.ok) {
    replaceContent(root, createErrorState({ message: userRes.error?.message, onRetry: renderOrders }));
    return;
  }
  const user = userRes.data;

  if (!user) {
    replaceContent(
      root,
      createEmptyState({
        iconName: 'clipboard',
        title: 'Sign in to view your orders',
        message: 'Your order history and delivery updates appear here once you sign in.',
        actionLabel: 'Sign In',
        actionHref: './login.html?next=./orders.html',
      })
    );
    return;
  }

  const res = await orderService.listMyOrders({ status: statusFilter });
  const orders = res.ok ? res.data.items : [];

  const onSignOut = async () => {
    const signOutRes = await authService.signOut();
    if (!signOutRes.ok) {
      showToast(signOutRes.error?.message || 'Could not sign out.', 'error');
      return;
    }
    showToast('Signed out.', 'info');
    window.location.href = './index.html';
  };

  const nav = el(
    'nav',
    { className: 'account-nav', 'aria-label': 'Account navigation' },
    el('a', { href: './account.html', className: 'account-nav__link' }, icon('user', { size: 17 }), el('span', {}, 'Profile & Addresses')),
    el('a', { href: './orders.html', className: 'account-nav__link', 'aria-current': 'page' }, icon('clipboard', { size: 17 }), el('span', {}, 'Order History')),
    el('a', { href: './cart.html', className: 'account-nav__link' }, icon('cart', { size: 17 }), el('span', {}, 'Shopping Cart')),
    el('button', { type: 'button', className: 'account-nav__link', onClick: onSignOut }, icon('logout', { size: 17 }), el('span', {}, 'Sign Out'))
  );

  const filters = el(
    'div',
    { className: 'cluster' },
    [
      ['', 'All'],
      ['pending', 'Pending'],
      ['processing', 'Processing'],
      ['shipped', 'Shipped'],
      ['delivered', 'Delivered'],
      ['cancelled', 'Cancelled'],
    ].map(([val, label]) =>
      el(
        'button',
        {
          type: 'button',
          className: statusFilter === val ? 'btn btn--primary btn--sm' : 'btn btn--secondary btn--sm',
          onClick: () => {
            statusFilter = val;
            renderOrders();
          },
        },
        label
      )
    )
  );

  const list = orders.length === 0
    ? createEmptyState({
        iconName: 'package',
        title: statusFilter ? `No ${statusFilter} orders` : 'No orders yet',
        message: 'When you place an order, it will appear here with status updates.',
        actionLabel: 'Browse Shop',
        actionHref: './shop.html',
      })
    : el(
        'div',
        { className: 'order-list' },
        orders.map((order) =>
          el(
            'article',
            { className: 'order-card' },
            el(
              'div',
              { className: 'order-card__top' },
              el(
                'div',
                {},
                el('div', { className: 'font-mono text-sm', style: { fontWeight: '700' } }, order.orderNumber),
                el('div', { className: 'text-xs text-muted' }, `Placed ${formatDate(order.createdAt)}`)
              ),
              el(
                'span',
                { className: `badge ${STATUS_BADGE[order.status] || 'badge--neutral'}` },
                order.status.charAt(0).toUpperCase() + order.status.slice(1)
              )
            ),
            el(
              'div',
              { className: 'order-card__thumbs' },
              (order.items || []).slice(0, 4).map((item) =>
                el('img', {
                  src: resolveAssetUrl(item.imageUrlSnapshot),
                  alt: item.nameSnapshot,
                  width: 48,
                  height: 60,
                  srcset: responsiveImageSrcSet(item.imageUrlSnapshot, [160, 320]),
                  sizes: '48px',
                  onError: imageErrorHandler(`${item.nameSnapshot} image unavailable`),
                })
              ),
              el('span', { className: 'text-xs text-secondary' }, `${order.itemCount || order.items?.length || 0} item(s)`)
            ),
            el(
              'div',
              { className: 'order-card__bottom' },
              el('strong', { className: 'tabular-nums' }, formatNaira(order.totalKobo)),
              el('a', { href: `./order.html?id=${encodeURIComponent(order.id)}`, className: 'btn btn--secondary btn--sm' }, 'View Order Details')
            )
          )
        )
      );

  replaceContent(
    root,
    el(
      'div',
      { className: 'account-layout' },
      nav,
      el('div', { className: 'stack', style: { '--stack-gap': '1.25rem', minWidth: '0' } }, filters, list)
    )
  );
}

async function boot() {
  await Promise.all([initHeader({ activePage: 'account' }), initFooter()]);
  await renderOrders();
}

boot();
