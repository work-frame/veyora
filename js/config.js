/**
 * Veyora Frontend Configuration
 *
 * Temporary defaults chosen for Phase 1 Foundation (see project.md).
 * Do NOT place secrets, service-role keys, or private credentials here.
 */

export const CONFIG = Object.freeze({
  appName: 'Veyora',
  tagline: 'Everything You Need. All in One Place.',

  // Contact and admin data still use the mock store (see docs/frontend-integration.md).
  dataSource: 'mock',

  // Catalogue and cart, together: a mock cart cannot hold real products. 'api' or 'mock'.
  // Checkout, addresses and orders have no mock.
  shopSource: 'api',

  // 'api' = real accounts through the backend. 'mock' = preview without a backend.
  authSource: 'api',
  apiBaseUrl: '/api/v1',

  // TEMP DEFAULT: Integer kobo in data contracts; whole Naira display when kobo remainder is 0.
  currency: 'NGN',
  locale: 'en-NG',

  // Placeholder brand contact details (TBD — do not replace with fabricated real details)
  contact: Object.freeze({
    email: 'support@veyora.example',
    phoneDisplay: '+234 (0) 000 000 0000 (TBD)',
    locationDisplay: 'Lagos, Nigeria (Address TBD)',
    hoursDisplay: 'Mon – Sat, 9:00 AM – 6:00 PM WAT (TBD)',
  }),

  // Promise nothing here that is not decided: delivery areas (D5b) and returns (D24) are not.
  announcement: 'Veyora is being prepared for launch · Real orders and payments are not accepted yet',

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
