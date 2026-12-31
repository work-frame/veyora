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
    desc: 'Practical essentials from several departments, in one cart and one delivery.',
  },
  {
    iconName: 'shield',
    title: 'Security First',
    desc: 'Prices, stock and totals are checked again when you order, and your password is never stored as text.',
  },
  {
    iconName: 'truck',
    title: 'Built for Nigeria',
    desc: 'Pages that load quickly on a phone, Nigerian addresses, and clear delivery estimates.',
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
