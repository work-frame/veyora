/**
 * About Veyora Controller
 */

import { initHeader } from '../components/header.js';
import { initFooter } from '../components/footer.js';
import { createCategoryCard } from '../components/category-card.js';
import { icon } from '../components/icons.js';
import { catalogService } from '../services/catalog.service.js';
import { el, replaceContent } from '../core/dom.js';

const VALUES = [
  {
    iconName: 'checkCircle',
    title: 'Everyday Clarity',
    desc: 'Straightforward product details, honest availability indicators, and crisp Naira (₦) pricing.',
  },
  {
    iconName: 'grid',
    title: 'All in One Place',
    desc: 'Six organized departments so shoppers can pick up practical essentials without jumping across cluttered tabs.',
  },
  {
    iconName: 'shield',
    title: 'Security First',
    desc: 'Sensitive checkout verification, pricing, inventory, and access control belong strictly on the backend server.',
  },
  {
    iconName: 'truck',
    title: 'Built for Nigeria',
    desc: 'Lightweight mobile-first pages, Nigerian phone and state address support, and clear delivery estimates.',
  },
];

async function boot() {
  await Promise.all([initHeader({ activePage: 'about' }), initFooter()]);

  const valuesGrid = document.getElementById('about-values-grid');
  if (valuesGrid) {
    replaceContent(
      valuesGrid,
      VALUES.map((v) =>
        el(
          'article',
          { className: 'value-card' },
          el('div', { className: 'value-card__icon' }, icon(v.iconName, { size: 20 })),
          el('h3', { className: 'h4' }, v.title),
          el('p', { className: 'text-sm text-secondary' }, v.desc)
        )
      )
    );
  }

  const catGrid = document.getElementById('about-categories-grid');
  if (catGrid) {
    const res = await catalogService.listCategories();
    if (res.ok) {
      replaceContent(catGrid, el('div', { className: 'category-grid' }, res.data.map((c) => createCategoryCard(c))));
    }
  }
}

boot();
