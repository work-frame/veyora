/**
 * Which item of the main navigation is the current one. Without the DOM, so that
 * it can be tested, and so that the header and the mobile menu always agree.
 */

/**
 * @param {string} activePage The name that the page gives to initHeader()
 * @param {string} [query] The query string. On the shop page it decides, because its filters change without a reload.
 * @returns {{ item: 'home'|'shop'|'categories'|'new'|'about'|'contact'|null, category: string }}
 */
export function resolveNavState(activePage, query = '') {
  if (['home', 'about', 'contact'].includes(activePage)) return { item: activePage, category: '' };
  if (activePage !== 'shop') return { item: null, category: '' }; // Cart, account and sign-in have icons instead.
  const params = new URLSearchParams(query);
  const category = params.get('category') || '';
  if (category) return { item: 'categories', category };
  // A search that happens to be sorted by date is still a search.
  if (params.get('sort') === 'newest' && !params.get('q')) return { item: 'new', category: '' };
  return { item: 'shop', category: '' };
}

/**
 * The account part of the mobile menu. Nobody counts as an administrator until the server has
 * said so. This only decides what is shown: the server checks every admin request itself.
 */
export function getAccountLinks(currentUser) {
  return [
    ...(currentUser
      ? [{ href: 'account.html', label: 'My Account' }, { href: 'orders.html', label: 'Order History' }]
      : [{ href: 'login.html', label: 'Sign In' }, { href: 'register.html', label: 'Create Account' }]),
    { href: 'cart.html', label: 'Shopping Cart' },
    ...(currentUser?.role === 'admin' ? [{ href: 'admin/index.html', label: 'Admin Dashboard' }] : []),
  ];
}
