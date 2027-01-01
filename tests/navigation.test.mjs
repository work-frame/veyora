import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveNavState } from '../js/components/nav-state.js';

const item = (page, query) => resolveNavState(page, query).item;

test('each page marks its own item, and pages with an icon mark none', () => {
  for (const page of ['home', 'about', 'contact', 'shop']) assert.equal(item(page), page);
  for (const page of ['cart', 'checkout', 'account', 'login', 'register', 'design-system', '', undefined]) assert.equal(item(page), null);
});

test('on the shop page, its filters decide', () => {
  assert.deepEqual(resolveNavState('shop', '?category=home-living'), { item: 'categories', category: 'home-living' });
  assert.equal(item('shop', '?sort=newest'), 'new');
  assert.equal(item('shop', '?sort=newest&page=2'), 'new');
  assert.equal(resolveNavState('shop', '?category=fashion&sort=newest').item, 'categories');
  for (const query of ['?sort=price_asc', '?q=shirt', '?q=shirt&sort=newest', '?category=', '?slug=sample-shirt']) assert.equal(item('shop', query), 'shop', query);
});

test('a query string means nothing on other pages', () => {
  assert.deepEqual(resolveNavState('about', '?category=fashion'), { item: 'about', category: '' });
  assert.equal(item('cart', '?sort=newest'), null);
});
