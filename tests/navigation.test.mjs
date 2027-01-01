import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { getAccountLinks, resolveNavState } from '../js/components/nav-state.js';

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

const labels = (user) => getAccountLinks(user).map((link) => link.label);

test('only an administrator sees the link to the administration', () => {
  assert.deepEqual(labels(null), ['Sign In', 'Create Account', 'Shopping Cart'], 'visitor');
  assert.deepEqual(labels({ role: 'customer' }), ['My Account', 'Order History', 'Shopping Cart'], 'customer');
  assert.deepEqual(getAccountLinks({ role: 'admin' }).at(-1), { href: 'admin/index.html', label: 'Admin Dashboard' });
});

test('without a known role there is no link to the administration', () => {
  for (const user of [undefined, null, {}, { role: null }, { role: 'Admin' }, { role: ['admin'] }, { isAdmin: true }]) assert.ok(!labels(user).includes('Admin Dashboard'), JSON.stringify(user));
});

test('the header starts signed out, ignores a failed session lookup, and nothing else shared links to the administration', async () => {
  const folder = new URL('../js/components/', import.meta.url);
  const header = await readFile(new URL('header.js', folder), 'utf8');
  assert.match(header, /let currentUser = null;/);
  assert.match(header, /if \(userRes\.ok\) syncAuthUI\(userRes\.data\);/);
  assert.match(header, /getAccountLinks\(currentUser\)/);
  for (const file of (await readdir(folder)).filter((f) => f.endsWith('.js') && !['nav-state.js', 'admin-shell.js', 'admin-form.js'].includes(f))) {
    assert.doesNotMatch(await readFile(new URL(file, folder), 'utf8'), /admin\/index|Admin Dashboard/, file);
  }
});

test('My Account links to the administration only for an administrator', async () => {
  const page = await readFile(new URL('../js/pages/account.page.js', import.meta.url), 'utf8');
  const lines = page.split('\n').filter((line) => line.includes('admin/'));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^ +user\.role === 'admin' \? el\('a', \{ href: '\.\/admin\/index\.html'.* : null,$/);
});
