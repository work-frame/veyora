/**
 * Shared Storefront Footer Component
 */

import { CONFIG } from '../config.js';
import { el, replaceContent } from '../core/dom.js';
import { getContactDetails } from './contact-details.js';
import { catalogService } from '../services/catalog.service.js';

export async function initFooter() {
  const mount = document.getElementById('site-footer-mount');
  if (!mount) return;

  const basePath = CONFIG.getBasePath();
  const catRes = await catalogService.listCategories();
  const categories = catRes.ok ? catRes.data : [];

  const contact = getContactDetails();
  const footer = el(
    'footer',
    { className: 'site-footer' },
    el(
      'div',
      { className: 'container' },
      el(
        'div',
        { className: 'site-footer__main' },
        el(
          'div',
          { className: 'site-footer__brand' },
          el(
            'a',
            { href: `${basePath}index.html`, className: 'brand-link' },
            el('img', { src: `${basePath}assets/brand/logo-mark.svg`, alt: '', className: 'brand-link__mark', width: 28, height: 28 }),
            el('span', {}, CONFIG.appName)
          ),
          el('p', { className: 'site-footer__tagline' }, `${CONFIG.tagline} An online store for everyday essentials in Nigeria.`)
        ),
        el(
          'div',
          {},
          el('h2', { className: 'site-footer__heading' }, 'Categories'),
          el(
            'ul',
            { className: 'site-footer__list' },
            categories.map((cat) =>
              el(
                'li',
                {},
                el('a', { href: `${basePath}shop.html?category=${encodeURIComponent(cat.slug)}`, className: 'site-footer__link' }, cat.name)
              )
            )
          )
        ),
        el(
          'div',
          {},
          el('h2', { className: 'site-footer__heading' }, 'Explore & Account'),
          el(
            'ul',
            { className: 'site-footer__list' },
            el('li', {}, el('a', { href: `${basePath}shop.html`, className: 'site-footer__link' }, 'Shop All')),
            el('li', {}, el('a', { href: `${basePath}about.html`, className: 'site-footer__link' }, 'About Veyora')),
            el('li', {}, el('a', { href: `${basePath}contact.html`, className: 'site-footer__link' }, 'Contact')),
            el('li', {}, el('a', { href: `${basePath}cart.html`, className: 'site-footer__link' }, 'Shopping Cart')),
            el('li', {}, el('a', { href: `${basePath}account.html`, className: 'site-footer__link' }, 'My Account')),
            el('li', {}, el('a', { href: `${basePath}orders.html`, className: 'site-footer__link' }, 'Order History'))
          )
        ),
        el(
          'div',
          {},
          el('h2', { className: 'site-footer__heading' }, 'Contact'),
          el(
            'ul',
            { className: 'site-footer__list' },
            contact.length > 0
              ? contact.map((item) => el('li', { className: 'site-footer__note' }, item.href ? el('a', { href: item.href, className: 'site-footer__link' }, item.value) : item.value))
              : el('li', { className: 'site-footer__note' }, 'Published before the store opens')
          )
        )
      ),
      el(
        'div',
        { className: 'site-footer__bottom' },
        el('span', {}, `© ${new Date().getFullYear()} ${CONFIG.appName}. All rights reserved.`),
        el('span', {}, 'Product prices in Nigerian Naira (₦) include VAT')
      )
    )
  );

  replaceContent(mount, footer);
}
