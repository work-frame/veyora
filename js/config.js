/**
 * Veyora Frontend Configuration
 *
 * Temporary defaults chosen for Phase 1 Foundation (see project.md).
 * Do NOT place secrets, service-role keys, or private credentials here.
 */

export const CONFIG = Object.freeze({
  appName: 'Veyora',
  tagline: 'Everything You Need. All in One Place.',

  // Catalogue and cart, together: a mock cart cannot hold real products. 'api' or 'mock'.
  // Checkout, addresses, orders and the admin pages have no mock.
  shopSource: 'api',

  // 'api' = real accounts through the backend. 'mock' = preview without a backend.
  authSource: 'api',
  apiBaseUrl: '/api/v1',

  // TEMP DEFAULT: Integer kobo in data contracts; whole Naira display when kobo remainder is 0.
  currency: 'NGN',
  locale: 'en-NG',

  // Real details only. Whatever is null is not shown anywhere. deploy/check-launch.mjs refuses a launch without them.
  contact: Object.freeze({
    email: null,
    phone: null, // With the country code
    address: null,
    hours: null, // 'Monday to Friday, 9:00 to 17:00'
  }),

  // Shown at the top of every page; null for none. Promise nothing that is not decided: delivery areas (D5b) and returns (D24) are not.
  announcement: 'Preview: Veyora is being prepared for launch, and its products are samples',

  // For a version that only shows the shop: on every storefront page, and it cannot be closed.
  // null for the real shop. With it, deploy/build-site.mjs builds only staging (SHOP_ENVIRONMENT), and without it only production.
  reviewNotice: 'Review version. The products, prices, delivery and orders are fictional. Nothing will be charged or delivered.',

  // Storage keys (non-sensitive client UX only)
  storageKeys: Object.freeze({
    cart: 'veyora_guest_cart_v1',
    announcementDismissed: 'veyora_announcement_dismissed_v1',
  }),

  // Base relative path helper (auto-computed for /admin/ subpages)
  getBasePath() {
    const path = window.location.pathname;
    return path.includes('/admin/') ? '../' : './';
  },
});

/**
 * Nigerian States + FCT for address forms (Phase 3 ready).
 */
export const NIGERIAN_STATES = Object.freeze([
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue',
  'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT - Abuja',
  'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi',
  'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo',
  'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara',
]);
