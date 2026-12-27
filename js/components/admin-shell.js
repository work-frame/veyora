/**
 * Shared Admin Dashboard Shell (Sidebar, Topbar, Mobile Drawer & Mock Warning Banner)
 *
 * Uses the exact same Veyora brand tokens & component system as the storefront.
 * The access check here only decides what to show. The API enforces admin access itself.
 */

import { CONFIG } from '../config.js';
import { el, replaceContent } from '../core/dom.js';
import { icon } from './icons.js';
import { openDrawer } from './drawer.js';
import { showToast } from './toast.js';
import { createErrorState } from './states.js';
import { authService } from '../services/auth.service.js';
import { initMotion } from './motion.js';

const ADMIN_NAV = [
  { key: 'overview', label: 'Overview', iconName: 'grid', href: 'index.html' },
  { key: 'products', label: 'Products', iconName: 'package', href: 'products.html' },
  { key: 'categories', label: 'Categories', iconName: 'tag', href: 'categories.html' },
  { key: 'inventory', label: 'Inventory', iconName: 'layers', href: 'inventory.html' },
  { key: 'orders', label: 'Orders', iconName: 'clipboard', href: 'orders.html' },
  { key: 'customers', label: 'Customers', iconName: 'users', href: 'customers.html' },
];

function buildNavItems(activeSection) {
  return ADMIN_NAV.map((item) =>
    el(
      'a',
      {
        href: item.href,
        className: 'admin-nav-link',
        'aria-current': item.key === activeSection ? 'page' : null,
      },
      icon(item.iconName, { size: 18 }),
      el('span', {}, item.label)
    )
  );
}

/** Keeps the page hidden until the server confirms this is an admin. */
async function enforceAdminAccess(basePath) {
  const layout = document.querySelector('.admin-layout');
  if (!layout) return;
  layout.style.visibility = 'hidden';

  const res = await authService.requireAdmin();
  if (res.ok) {
    layout.style.visibility = '';
    return;
  }
  if (res.error?.code === 'UNAUTHENTICATED') {
    const page = window.location.pathname.split('/').pop() || 'index.html';
    const next = `./admin/${page}${window.location.search}`;
    window.location.replace(`${basePath}login.html?next=${encodeURIComponent(next)}`);
    return;
  }
  const forbidden = res.error?.code === 'FORBIDDEN';
  layout.replaceWith(
    el(
      'main',
      { className: 'admin-content' },
      createErrorState({
        title: forbidden ? 'Admin access required' : 'Unable to open the dashboard',
        message: res.error?.message,
        onRetry: forbidden ? null : () => window.location.reload(),
      }),
      el('p', { style: { textAlign: 'center' } }, el('a', { href: `${basePath}index.html`, className: 'text-link' }, 'Back to the store'))
    )
  );
}

export function initAdminShell({ activeSection = 'overview', pageTitle = 'Dashboard Overview', headerActions = null } = {}) {
  const sidebarMount = document.getElementById('admin-sidebar-mount');
  const topbarMount = document.getElementById('admin-topbar-mount');
  const basePath = CONFIG.getBasePath();
  enforceAdminAccess(basePath);

  const handleSignOut = async () => {
    const res = await authService.signOut();
    if (!res.ok) {
      showToast(res.error?.message || 'Could not sign out.', 'error');
      return;
    }
    showToast('Signed out.', 'info');
    window.setTimeout(() => {
      window.location.href = `${basePath}index.html`;
    }, 350);
  };

  if (sidebarMount) {
    const sidebar = el(
      'aside',
      { className: 'admin-sidebar', 'aria-label': 'Admin sidebar' },
      el(
        'div',
        { className: 'admin-sidebar__brand' },
        el(
          'a',
          { href: `${basePath}admin/index.html`, className: 'brand-link' },
          el('img', { src: `${basePath}assets/brand/logo-mark.svg`, alt: '', className: 'brand-link__mark', width: 26, height: 26 }),
          el('span', {}, CONFIG.appName),
          el('span', { className: 'brand-link__badge' }, 'Admin')
        )
      ),
      el('nav', { className: 'admin-sidebar__nav', 'aria-label': 'Admin navigation' }, buildNavItems(activeSection)),
      el(
        'div',
        { className: 'admin-sidebar__footer' },
        el(
          'a',
          { href: `${basePath}index.html`, className: 'admin-nav-link' },
          icon('externalLink', { size: 18 }),
          el('span', {}, 'View Storefront')
        ),
        el(
          'button',
          { type: 'button', className: 'admin-nav-link', onClick: handleSignOut },
          icon('logout', { size: 18 }),
          el('span', {}, 'Sign Out')
        )
      )
    );
    replaceContent(sidebarMount, sidebar);
  }

  if (topbarMount) {
    const openAdminDrawer = () => {
      openDrawer({
        title: 'Veyora Admin',
        side: 'left',
        content: el('nav', { className: 'drawer-nav', 'aria-label': 'Mobile admin navigation' }, buildNavItems(activeSection)),
        footer: el(
          'div',
          { className: 'stack', style: { '--stack-gap': '0.5rem' } },
          el('a', { href: `${basePath}index.html`, className: 'btn btn--secondary btn--block' }, 'View Storefront'),
          el('button', { type: 'button', className: 'btn btn--ghost btn--block', onClick: handleSignOut }, 'Sign Out')
        ),
      });
    };

    const topbar = el(
      'header',
      { className: 'admin-topbar' },
      el(
        'div',
        { className: 'admin-topbar__left' },
        el(
          'button',
          {
            type: 'button',
            className: 'icon-btn admin-topbar__menu-btn',
            'aria-label': 'Open admin menu',
            onClick: openAdminDrawer,
          },
          icon('menu', { size: 22 })
        ),
        el('h1', { className: 'admin-topbar__title' }, pageTitle)
      ),
      el(
        'div',
        { className: 'admin-topbar__actions' },
        headerActions,
        el('a', { href: `${basePath}index.html`, className: 'btn btn--secondary btn--sm' }, 'View Store')
      )
    );

    const mockBanner =
      CONFIG.dataSource === 'mock'
        ? el(
            'div',
            { className: 'admin-mock-banner', role: 'status' },
            icon('info', { size: 15 }),
            el('span', {}, 'Development preview mode — KPI figures, products, orders, and customers use local mock data, not live records.')
          )
        : null;

    replaceContent(topbarMount, topbar, mockBanner);
  }
  initMotion();
}
