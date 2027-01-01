/**
 * Shared Storefront Header, Navigation, Mobile Drawer, Search, Account & Mini-Cart
 */

import { CONFIG } from '../config.js';
import { el, replaceContent, formatNaira, formatOptions, resolveAssetUrl, responsiveImageSrcSet, imageOrFallback } from '../core/dom.js';
import { on } from '../core/events.js';
import { readStorage, writeStorage } from '../core/storage.js';
import { catalogService } from '../services/catalog.service.js';
import { cartService } from '../services/cart.service.js';
import { authService } from '../services/auth.service.js';
import { icon } from './icons.js';
import { openDrawer } from './drawer.js';
import { createEmptyState, createErrorState } from './states.js';
import { showToast } from './toast.js';
import { initMotion } from './motion.js';
import { resolveNavState } from './nav-state.js';

/** In this order. Categories come after Shop, and are loaded. */
const NAV_LINKS = [
  { item: 'home', label: 'Home', href: 'index.html' },
  { item: 'shop', label: 'Shop', menuLabel: 'Shop All', href: 'shop.html' },
  { item: 'new', label: 'New Arrivals', href: 'shop.html?sort=newest' },
  { item: 'about', label: 'About', href: 'about.html' },
  { item: 'contact', label: 'Contact', href: 'contact.html' },
];

function createSearchForm({ basePath, placeholder = 'Search products…' }) {
  const input = el('input', {
    type: 'search',
    name: 'q',
    id: 'veyora-search',
    className: 'search-bar__input',
    placeholder,
    'aria-label': 'Search products',
    autocomplete: 'off',
  });

  const clearBtn = el(
    'button',
    {
      type: 'button',
      className: 'search-bar__clear',
      'aria-label': 'Clear search',
      hidden: true,
      onClick: () => {
        input.value = '';
        clearBtn.hidden = true;
        input.focus();
      },
    },
    icon('close', { size: 14 })
  );

  input.addEventListener('input', () => {
    clearBtn.hidden = input.value.trim().length === 0;
  });

  return el(
    'form',
    {
      className: 'search-bar',
      role: 'search',
      onSubmit: (event) => {
        event.preventDefault();
        const query = input.value.trim();
        window.location.href = query
          ? `${basePath}shop.html?q=${encodeURIComponent(query)}`
          : `${basePath}shop.html`;
      },
    },
    el('span', { className: 'search-bar__icon' }, icon('search', { size: 16 })),
    input,
    clearBtn
  );
}

async function openMiniCartDrawer(basePath) {
  const result = await cartService.getCart();
  if (!result.ok) {
    openDrawer({
      title: 'Your Cart',
      content: createErrorState({ title: 'Unable to load your cart', message: result.error?.message, onRetry: () => openMiniCartDrawer(basePath) }),
      side: 'right',
    });
    return;
  }
  const cart = result.data;

  const bodyContent =
    cart.items.length === 0
      ? createEmptyState({
          iconName: 'cart',
          title: 'Your cart is empty',
          message: 'Browse our categories to add everyday essentials to your cart.',
          actionLabel: 'Browse Catalog',
          actionHref: `${basePath}shop.html`,
        })
      : el(
          'div',
          { className: 'mini-cart-list' },
          cart.items.map((item) =>
            el(
              'div',
              { className: 'mini-cart-item' },
              el(
                item.status === 'unavailable' ? 'div' : 'a',
                item.status === 'unavailable' ? {} : { href: `${basePath}product.html?slug=${encodeURIComponent(item.slug)}` },
                imageOrFallback(item.imageUrl, item.name, {
                  src: resolveAssetUrl(item.imageUrl, basePath),
                  alt: item.imageAlt || item.name,
                  className: 'mini-cart-item__img',
                  width: 64,
                  height: 80,
                  srcset: responsiveImageSrcSet(item.imageUrl, [160, 320], basePath),
                  sizes: '64px',
                })
              ),
              el(
                'div',
                { style: { minWidth: '0' } },
                item.status === 'unavailable'
                  ? el('span', { className: 'mini-cart-item__title' }, item.name)
                  : el(
                      'a',
                      { href: `${basePath}product.html?slug=${encodeURIComponent(item.slug)}`, className: 'mini-cart-item__title' },
                      item.name
                    ),
                formatOptions(item.options) ? el('div', { className: 'text-xs text-secondary' }, formatOptions(item.options)) : null,
                item.isAvailable ? null : el('div', { className: 'text-xs' }, el('span', { className: 'badge badge--danger' }, item.status === 'unavailable' ? 'No longer sold' : 'Not enough stock')),
                el(
                  'div',
                  { className: 'mini-cart-item__meta' },
                  el('span', {}, `Qty: ${item.quantity}`),
                  el('span', { className: 'mini-cart-item__price' }, formatNaira(item.lineTotalKobo))
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'text-link text-xs',
                    style: { marginTop: '6px' },
                    onClick: async (event) => {
                      const button = event.currentTarget;
                      button.disabled = true;
                      const removed = await cartService.removeItem(item.id);
                      if (!removed.ok) {
                        button.disabled = false;
                        showToast(removed.error?.message || 'Unable to remove this item.', 'error');
                        return;
                      }
                      showToast(`Removed "${item.name}".`, 'info');
                      openMiniCartDrawer(basePath);
                    },
                  },
                  'Remove'
                )
              )
            )
          )
        );

  const footerContent =
    cart.items.length > 0
      ? el(
          'div',
          { className: 'stack', style: { '--stack-gap': '0.625rem' } },
          el(
            'div',
            { className: 'order-summary__total', style: { fontSize: '1rem' } },
            el('span', {}, 'Estimated Subtotal'),
            el('span', {}, formatNaira(cart.subtotalKobo))
          ),
          el('p', { className: 'text-xs text-muted' }, 'Delivery fee and final total calculated at checkout.'),
          el('a', { href: `${basePath}checkout.html`, className: 'btn btn--primary btn--block' }, 'Checkout'),
          el('a', { href: `${basePath}cart.html`, className: 'btn btn--secondary btn--block' }, 'View Full Cart')
        )
      : null;

  openDrawer({
    title: `Your Cart (${cart.itemCount})`,
    content: bodyContent,
    footer: footerContent,
    side: 'right',
  });
}

/**
 * The thin line under the current item. It follows the mouse and then returns.
 * Measured instead of calculated, because the font arrives later than the page.
 */
function createNavIndicator(nav) {
  const line = el('span', { className: 'site-nav__indicator', 'aria-hidden': 'true' });
  nav.append(line);
  let current = null;
  let shown = null;

  const moveTo = (item, { glide = true } = {}) => {
    const box = item?.getBoundingClientRect();
    shown = item;
    if (!box?.width) { // No current item, or the navigation is hidden on this screen.
      line.classList.remove('is-visible');
      return;
    }
    // Appears where it belongs, instead of arriving from the last place it was seen.
    const jump = !glide || !line.classList.contains('is-visible');
    if (jump) line.classList.add('is-still');
    const style = getComputedStyle(item);
    const inset = parseFloat(style.paddingLeft);
    line.style.transform = `translateX(${box.left - nav.getBoundingClientRect().left + inset}px)`;
    line.style.width = `${box.width - inset - parseFloat(style.paddingRight)}px`;
    if (jump) {
      line.getBoundingClientRect(); // Applies the position before movement is switched on again.
      line.classList.remove('is-still');
    }
    line.classList.add('is-visible');
  };

  nav.addEventListener('pointerover', (event) => {
    const item = event.target.closest('.site-nav__link, .site-nav__trigger');
    if (item && event.pointerType === 'mouse' && item !== shown) moveTo(item);
  });
  nav.addEventListener('pointerleave', () => moveTo(current));
  new ResizeObserver(() => moveTo(current, { glide: false })).observe(nav);

  return {
    setCurrent(item) {
      current = item;
      moveTo(item);
    },
  };
}

export async function initHeader({ activePage = '' } = {}) {
  const mount = document.getElementById('site-header-mount');
  if (!mount) return;

  const basePath = CONFIG.getBasePath();
  let categories = [];
  let currentUser = null;
  let navState = resolveNavState(activePage, window.location.search);
  const isHere = (page) => window.location.pathname.endsWith(`/${page}`);

  // Announcement bar
  const dismissed = readStorage(CONFIG.storageKeys.announcementDismissed, false);
  const announcementEl = dismissed || !CONFIG.announcement
    ? null
    : el(
        'div',
        { className: 'announcement-bar', role: 'region', 'aria-label': 'Store announcement' },
        el(
          'div',
          { className: 'container announcement-bar__inner' },
          el('span', { className: 'announcement-bar__text' }, CONFIG.announcement),
          el(
            'button',
            {
              type: 'button',
              className: 'announcement-bar__close',
              'aria-label': 'Dismiss announcement',
              onClick: () => {
                announcementEl.remove();
                writeStorage(CONFIG.storageKeys.announcementDismissed, true);
              },
            },
            icon('close', { size: 15 })
          )
        )
      );

  // Categories dropdown
  const dropdownId = 'nav-categories-menu';
  const dropdownPanel = el('div', { id: dropdownId, className: 'nav-dropdown-panel', hidden: true });

  const renderCategoryDropdown = () => {
    replaceContent(
      dropdownPanel,
      categories.map((cat) =>
        el(
          'a',
          {
            href: `${basePath}shop.html?category=${encodeURIComponent(cat.slug)}`,
            className: 'nav-dropdown-panel__link',
            'aria-current': navState.category === cat.slug ? 'page' : null,
          },
          el('span', {}, cat.name),
          icon('chevronRight', { size: 14 })
        )
      )
    );
  };

  const catTrigger = el(
    'button',
    {
      type: 'button',
      className: 'site-nav__trigger',
      'aria-expanded': 'false',
      'aria-controls': dropdownId,
      onClick: (event) => {
        event.stopPropagation();
        closeSearch();
        const isOpen = catTrigger.getAttribute('aria-expanded') === 'true';
        catTrigger.setAttribute('aria-expanded', String(!isOpen));
        dropdownPanel.hidden = isOpen;
      },
    },
    'Categories',
    icon('chevronDown', { size: 15 })
  );

  const closeDropdown = () => {
    catTrigger.setAttribute('aria-expanded', 'false');
    dropdownPanel.hidden = true;
  };
  document.addEventListener('click', (event) => {
    if (!dropdownPanel.hidden && !dropdownPanel.contains(event.target) && !catTrigger.contains(event.target)) closeDropdown();
  });
  const dropdown = el('div', { className: 'site-nav__dropdown' }, catTrigger, dropdownPanel);
  // Leaving it with the Tab key, too.
  dropdown.addEventListener('focusout', (event) => {
    if (event.relatedTarget && !dropdown.contains(event.relatedTarget)) closeDropdown();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !dropdownPanel.hidden) {
      closeDropdown();
      catTrigger.focus();
    }
  });

  // Account link. Its name for screen readers, and the tooltip, say who is signed in.
  const accountLink = el(
    'a',
    {
      href: `${basePath}login.html`,
      className: 'icon-btn site-header__account',
      'aria-label': 'Sign in or account',
      'aria-current': ['account', 'login', 'register'].includes(activePage) ? 'page' : null,
    },
    icon('user', { size: 20 })
  );

  const syncAuthUI = (user) => {
    currentUser = user;
    if (user) {
      const firstName = (user.fullName || 'Account').split(' ')[0];
      accountLink.setAttribute('href', `${basePath}account.html`);
      accountLink.setAttribute('aria-label', `My account (${firstName})`);
      accountLink.title = `My account (${firstName})`;
    } else {
      accountLink.setAttribute('href', `${basePath}login.html`);
      accountLink.setAttribute('aria-label', 'Sign in to Veyora');
      accountLink.title = 'Sign in';
    }
  };
  on('auth:changed', syncAuthUI);

  // Cart indicator
  const cartBadge = el('span', { className: 'icon-btn__count', hidden: true }, '0');
  const cartBtn = el(
    'button',
    {
      type: 'button',
      className: ['cart', 'checkout'].includes(activePage) ? 'icon-btn is-current' : 'icon-btn',
      'aria-label': 'Open shopping cart, 0 items',
      onClick: () => openMiniCartDrawer(basePath),
    },
    icon('cart', { size: 20 }),
    cartBadge
  );

  const updateCartUI = (cart) => {
    const count = cart?.itemCount || 0;
    cartBadge.textContent = count > 99 ? '99+' : String(count);
    cartBadge.hidden = count === 0;
    cartBtn.setAttribute('aria-label', `Open shopping cart, ${count} ${count === 1 ? 'item' : 'items'}`);
  };
  on('cart:updated', updateCartUI);
  // After signing in, the guest cart joins the account's cart the next time the cart is read.
  on('cart:merged', (adjustments) => {
    for (const a of adjustments) {
      const name = [a.name, formatOptions(a.options)].filter(Boolean).join(', ');
      showToast(a.quantity === 0 ? `"${name}" could not be kept in your cart.` : `"${name}": your cart now holds ${a.quantity} instead of ${a.requestedQuantity}.`, 'warning');
    }
  });
  // Only when signing out: signing in leads to another page, where a message about the merge can be read.
  on('auth:changed', async (user) => {
    if (user) return;
    const res = await cartService.getCart();
    if (res.ok) updateCartUI(res.data);
  });

  // Search: an icon that opens the field below the header, on every screen.
  const searchPanel = el(
    'div',
    { id: 'site-search-panel', className: 'site-search', hidden: true },
    el('div', { className: 'site-search__inner' }, createSearchForm({ basePath }))
  );
  const searchInput = searchPanel.querySelector('input');
  const searchBtn = el(
    'button',
    {
      type: 'button',
      className: 'icon-btn',
      'aria-label': 'Search products',
      'aria-expanded': 'false',
      'aria-controls': 'site-search-panel',
      onClick: () => {
        if (!searchPanel.hidden) return closeSearch();
        closeDropdown();
        searchBtn.setAttribute('aria-expanded', 'true');
        searchPanel.hidden = false;
        searchInput.focus();
        searchInput.select();
        return undefined;
      },
    },
    icon('search', { size: 20 })
  );
  function closeSearch() {
    searchBtn.setAttribute('aria-expanded', 'false');
    searchPanel.hidden = true;
  }
  document.addEventListener('click', (event) => {
    if (!searchPanel.hidden && !searchPanel.contains(event.target) && !searchBtn.contains(event.target)) closeSearch();
  });
  searchPanel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault(); // Otherwise the browser empties the field first.
    closeSearch();
    searchBtn.focus();
  });
  // What was searched for can be changed without typing it again.
  if (activePage === 'shop') searchInput.value = new URLSearchParams(window.location.search).get('q') || '';
  if (searchInput.value) searchInput.dispatchEvent(new Event('input'));

  // Mobile nav drawer
  const openMobileNav = () => {
    closeSearch();
    const link = (href, label, isCurrent = false, extra = null) =>
      el('a', { href: `${basePath}${href}`, className: 'drawer-nav__link', 'aria-current': isCurrent ? 'page' : null }, label, extra);
    openDrawer({
      title: 'Menu',
      side: 'left',
      content: el(
        'nav',
        { className: 'drawer-nav drawer-nav--store', 'aria-label': 'Mobile navigation' },
        NAV_LINKS.map(({ item, href, menuLabel, label }) => link(href, menuLabel || label, navState.item === item)),
        categories.length > 0 ? el('div', { className: 'drawer-nav__section-title' }, 'Categories') : null,
        categories.map((cat) => link(`shop.html?category=${encodeURIComponent(cat.slug)}`, cat.name, navState.category === cat.slug, icon('chevronRight', { size: 15 }))),
        el('div', { className: 'drawer-nav__section-title' }, 'Account'),
        currentUser
          ? [link('account.html', 'My Account', isHere('account.html')), link('orders.html', 'Order History', isHere('orders.html'))]
          : [link('login.html', 'Sign In', isHere('login.html')), link('register.html', 'Create Account', isHere('register.html'))],
        link('cart.html', 'Shopping Cart', isHere('cart.html')),
        link('admin/index.html', 'Admin Dashboard')
      ),
    });
  };

  const navItems = {};
  const nav = el(
    'nav',
    { className: 'site-nav', 'aria-label': 'Primary navigation' },
    NAV_LINKS.flatMap(({ item, href, label }) => {
      navItems[item] = el('a', { href: `${basePath}${href}`, className: 'site-nav__link' }, label);
      return item === 'shop' ? [navItems.shop, dropdown] : [navItems[item]];
    })
  );
  navItems.categories = catTrigger;
  const indicator = createNavIndicator(nav);

  const showCurrent = () => {
    for (const [item, node] of Object.entries(navItems)) {
      // The button opens a list that contains the current page, so it is not the page itself.
      if (item === navState.item) node.setAttribute('aria-current', item === 'categories' ? 'true' : 'page');
      else node.removeAttribute('aria-current');
    }
    indicator.setCurrent(navItems[navState.item] || null);
  };
  // The shop page changes category and sorting without loading again.
  on('shop:filtered', () => {
    navState = resolveNavState(activePage, window.location.search);
    renderCategoryDropdown();
    showCurrent();
  });

  const headerEl = el(
    'header',
    { className: 'site-header' },
    el(
      'div',
      { className: 'container site-header__inner' },
      el(
        'div',
        { className: 'site-header__left' },
        el(
          'button',
          {
            type: 'button',
            className: 'icon-btn site-header__menu-btn',
            'aria-label': 'Open menu',
            'aria-haspopup': 'dialog',
            onClick: openMobileNav,
          },
          icon('menu', { size: 22 })
        ),
        el(
          'a',
          { href: `${basePath}index.html`, className: 'brand-link', 'aria-label': 'Veyora Home' },
          el('img', { src: `${basePath}assets/brand/logo-mark.svg`, alt: '', className: 'brand-link__mark', width: 28, height: 28 }),
          el('span', {}, CONFIG.appName)
        )
      ),
      nav,
      el('div', { className: 'site-header__actions' }, searchBtn, accountLink, cartBtn)
    ),
    searchPanel
  );

  replaceContent(mount, announcementEl, headerEl);
  showCurrent();

  const [catRes, initialCart, userRes] = await Promise.all([
    catalogService.listCategories(),
    cartService.getCart(),
    authService.getCurrentUser(),
  ]);
  if (catRes.ok) {
    categories = catRes.data;
    renderCategoryDropdown();
  }
  if (initialCart.ok) updateCartUI(initialCart.data);
  if (userRes.ok) syncAuthUI(userRes.data);
  initMotion();
}
