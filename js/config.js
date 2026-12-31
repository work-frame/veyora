/**
 * Veyora Frontend Configuration
 *
 * Temporary defaults chosen for Phase 1 Foundation (see project.md).
 * Do NOT place secrets, service-role keys, or private credentials here.
 */

export const CONFIG = Object.freeze({
  appName: 'Veyora',
  tagline: 'Everything You Need. All in One Place.',

  // Checkout, orders, addresses, contact and admin data still use the mock store (see docs/frontend-integration.md).
  dataSource: 'mock',

  // Catalogue and cart, together: a mock cart cannot hold real products. 'api' or 'mock'.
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

  // TEMP DEFAULT: Payment method options shown in checkout UI design (no live processing in Phase 1)
  paymentMethods: Object.freeze([
    {
      id: 'online_card_transfer',
      label: 'Card, Transfer or USSD (TBD Provider)',
      description: 'Online payment gateway integration pending backend confirmation.',
    },
    {
      id: 'bank_transfer',
      label: 'Direct Bank Transfer',
      description: 'Bank details will be provided after backend order confirmation.',
    },
    {
      id: 'pay_on_delivery',
      label: 'Pay on Delivery (Eligibility TBD)',
      description: 'Availability depends on delivery state and order value.',
    },
  ]),

  // TEMP DEFAULT: Single-page announcement text
  announcement: 'Nationwide delivery across Nigeria · Easy returns policy (final terms TBD)',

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
