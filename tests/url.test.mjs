import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.window = { location: new URL('https://shop.example/login.html') };
const { sanitizeRedirect } = await import('../js/core/url.js');

test('sign-in redirects stay on the site', () => {
  for (const target of ['./account.html', '/orders.html', 'orders.html', './admin/order.html?id=1']) {
    assert.equal(sanitizeRedirect(target, 'fallback'), target);
  }
  for (const target of ['//evil.example', '/\\evil.example', '/\t/evil.example', '/\\/evil.example', 'https://evil.example', 'javascript:alert(1)', '', null]) {
    assert.equal(sanitizeRedirect(target, 'fallback'), 'fallback', JSON.stringify(target));
  }
});
