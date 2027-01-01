import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.window = { location: new URL('https://shop.example/login.html') };
const { getSignInDestination, sanitizeRedirect } = await import('../js/core/url.js');

test('sign-in redirects stay on the site', () => {
  for (const target of ['./account.html', '/orders.html', 'orders.html', './admin/order.html?id=1']) {
    assert.equal(sanitizeRedirect(target, 'fallback'), target);
  }
  for (const target of ['//evil.example', '/\\evil.example', '/\t/evil.example', '/\\/evil.example', 'https://evil.example', 'javascript:alert(1)', '', null]) {
    assert.equal(sanitizeRedirect(target, 'fallback'), 'fallback', JSON.stringify(target));
  }
});

test('after signing in, administrators start at the dashboard and customers at their account', () => {
  const [admin, customer] = [{ role: 'admin' }, { role: 'customer' }];
  for (const none of ['', null, undefined]) {
    assert.equal(getSignInDestination(admin, none), './admin/index.html');
    assert.equal(getSignInDestination(customer, none), './account.html');
  }
  for (const user of [null, {}, { role: null }, { role: 'Admin' }]) assert.equal(getSignInDestination(user, ''), './account.html', 'an unknown role is no administrator');
});

test('a safe page that someone came for goes first, and an unsafe one never', () => {
  for (const [user, home] of [[{ role: 'admin' }, './admin/index.html'], [{ role: 'customer' }, './account.html']]) {
    for (const next of ['./checkout.html', './orders.html', './order.html?id=1', './admin/order.html?id=1', './account.html']) assert.equal(getSignInDestination(user, next), next);
    for (const next of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)']) assert.equal(getSignInDestination(user, next), home, next);
    for (const next of ['./login.html', '/login.html', 'login.html?next=./login.html', './login.html#x']) assert.equal(getSignInDestination(user, next), home, 'never back to signing in');
  }
});
