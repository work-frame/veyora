# Veyora — Project Progress Tracker

**Frontend Owner:** Codex (handoff from Antigravity)  
**Backend Owner:** Claude Code (Node.js, Express, PostgreSQL; replaces the earlier Supabase plan)  
**Design Spec:** [`docs/frontend-design.md`](docs/frontend-design.md)  
**Last Updated:** 2026-12-27

---

## Backend Progress

**Current phase:** Phase 5 (checkout and orders). Revision 4 of `docs/checkout-design.md` was approved by the owner on 2026-12-27. Checkpoint 1 (deadlock fixes) is complete and approved. Checkpoint 2 (stock and reservations) is complete. Migration 0006 was applied to the local development database on 2026-12-27, with the owner's approval.

**Exact next action:** wait for the owner's approval of checkpoint 3 (delivery configuration). Nothing for it has been started.

| Phase 5 checkpoint | Status |
| --- | --- |
| 1 Deadlock fixes and lock order | Complete and approved |
| 2 Inventory and reservation foundation | Complete; migration 0006 applied to the development database |
| 3 onwards: delivery, addresses, orders, cancelling and expiry, guest access, emails, admin orders | Not started; each is a separate checkpoint |

| Phase | Status |
| --- | --- |
| 0 Discovery and architecture | Complete |
| 1 Backend foundation | Complete |
| 2 Authentication and authorisation | Complete |
| 3 Catalogue and inventory | Complete (backend). The storefront and admin pages still use mock data. |
| 4 Cart | Complete (backend). The storefront still uses its mock cart. |
| 5 Checkout and orders | In progress; see the checkpoints above |
| 6 Payments | Not started; provider needs approval |
| 7 Customer frontend integration | Authentication only; everything else still uses mock data |
| 8 Admin frontend integration | Access check only; admin data is still mock |
| 9 Full QA | Not started |
| 10 Deployment preparation | Not started |

### Decisions needed from the owner

| # | Question | Recommendation | Blocks |
| --- | --- | --- | --- |
| D5b | Which states do you deliver to? | None: depends on your agreements | Launch |
| D5c | Which delivery methods, and is express real? | None: the current page's options are invented | Launch |
| D5d | Fee and delivery days for each state and method | None: today's figures are invented | Launch |
| D5g | Which carriers? | None; typed on each order, so not needed by the software | Launch |
| D6 | Payment provider and methods? | Paystack, test mode first. Decide separately on bank transfer and pay on delivery. | Phase 6 |
| D7 | Which email service will send confirmations and resets? | Any SMTP provider with TLS. Development uses a local mail catcher. | Launch: nobody can register without it |
| D11 | How long may an order stay unpaid? | 1 hour online, 24 hours bank transfer | Phase 6 |
| D13 | Should the shop be emailed about new orders, and where? | Yes; address needed | Launch |
| D15 | Does the delivery fee include VAT, and must receipts show the VAT amount? | Ask your accountant | Launch |
| D16 | How long are orders and guest details kept? | Ask your adviser | Launch |
| D17 | Add an admin page for delivery fees? | Yes, in the existing style | Phase 8 |
| D18 | How long to wait after the payment deadline before releasing stock? | Choose it with the provider | Phase 6 |
| D19 | Are refunds approved by an administrator, or automatic? When should an unfinished one raise an alert? | By an administrator at first; choose the time with the provider | Phase 6 |

### Decisions made

- D1 (owner, 2026-12-27): single store, not a marketplace.
- D2 (owner, 2026-12-27): exactly two roles, `customer` and `admin`.
- D3 (owner, 2026-12-27): products may have sizes, colours, both, neither, or other options later. Price, SKU and stock belong to the variant.
- D4 (owner, 2026-12-27): guests can place orders without an account.
- D5a (owner, 2026-12-27): version 1 charges one flat delivery fee per state and delivery method.
- D5e (owner, 2026-12-27): orders store a carrier name and tracking number, both optional until dispatch.
- D5f (owner, 2026-12-27): no free-delivery threshold in version 1.
- D8 (owner, 2026-12-27): product prices include VAT. Checkout must not add VAT again.
- D9 (owner, 2026-12-27): new accounts must confirm their email before they exist, to prevent account enumeration.
- D10 (owner, 2026-12-27): exact stock stays visible to customers for now, because the current pages use it.
- D12 (owner, 2026-12-27): customers can cancel their own unpaid orders.
- D14 (owner, 2026-12-27): guest order links expire after 30 days; a replacement can be requested through the order's email address.
- Phase 5 (owner, 2026-12-27): stock for unpaid orders is a reservation, returned exactly once. Orders keep their delivery fee and method when the configuration changes, and every fee change is recorded.
- Phase 5 (owner, 2026-12-27): stock has three quantities: on hand (physical), reserved, and available (on hand minus reserved). Counts never release reserved stock. Reserved also covers paid orders until they are dispatched or refunded (approved with revision 4).
- Phase 5 (owner, 2026-12-27): a guest link only shows an order. Cancelling is a separate, confirmed and audited action, for unpaid orders only.
- Phase 5 (owner, 2026-12-27): late payments are verified with the provider and never confirm an order that cannot be fulfilled; those go to refund or review. A refunded payment can never reinstate an order.
- Phase 5 (owner, 2026-12-27): a paid order never returns stock by accident, and a refunded order does not keep it. The design releases it when the refund is confirmed.
- Phase 4: guest carts belong to a random token in an `HttpOnly` cookie, last 30 days after the last change, and are merged by a separate `POST /cart/merge` after sign-in. Matching quantities are added, up to stock.
- Phase 4: carts never reserve stock and always show current prices. The stored price is the one when the item was added, not the last one seen as first proposed, so a change cannot be hidden by the next click.
- Phase 4: unavailable items stay visible in the cart but are left out of the subtotal.
- Phase 3: a product or variant that ever held stock is archived or deactivated, never deleted, to keep its history.
- Phase 3: modules may now read, but still not write, each other's tables. See `docs/backend-architecture.md`.
- Phase 3: uploaded images are stored on disk behind an interface, so object storage can replace it.
- Express, TypeScript, PostgreSQL and SQL migrations; Prisma was evaluated and not used. Reasons are in `docs/backend-architecture.md`.
- Money is integer kobo. API responses use the existing `ServiceResult` shape.
- The frontend and API share one origin, with cookie sessions stored in PostgreSQL.
- The older Supabase references in this file and in `docs/frontend-design.md` are historical.

### Database changes

- `0001_baseline`: `citext` extension and `set_updated_at()` function.
- `0002_auth`: `users`, `pending_registrations`, `sessions`, `password_reset_tokens`, `rate_limits`. The last and `pending_registrations` were added to the original design.
- `0003_catalog`: `categories`, `products`, `product_images`, `product_variants`, `inventory_movements`, and the `reject_change()` trigger function. Applied to the local development database, which has no products yet.
- `0004_protect_stock_history`: a trigger that stops `TRUNCATE` from erasing stock history. Applied to the local development database.
- `0005_cart`: `carts`, `cart_items`, `cart_add_requests`. Applied to the local development database.

### Tests

Latest full run, 2026-12-27, after Phase 5 checkpoint 2: backend unit 13 of 13, integration 142 of 142 (PostgreSQL 17, temporary databases, 5 runs in a row), frontend 3 of 3, typecheck and build passed, `npm audit --omit=dev` found 0 vulnerabilities.

| Phase | Integration tests | Protections broken on purpose, all caught | Also checked |
| --- | --- | --- | --- |
| 2 | 40 of 40 | 12 | Firefox end to end with real emails, 15 of 15; 23 routes at 375 px and 1440 px without console errors or overflow; production install with secure cookie, foreign origin and unencrypted mail refused |
| 3 | 77 of 77 | 20 (one missed at first; a test was added) | Concurrency tests repeated 5 times; all 12 sample products match the current frontend data; production install |
| 3, after the audit | 81 of 81 | 24 | Production install |
| 4 | 106 of 106 | 21 | Cart tests repeated 3 times; production install with a guest-to-account merge |
| 5, checkpoint 1 | 114 of 114 | 5 (one missed at first; the test was corrected) | Two-session lock tests repeated 15 times; 4 of them fail on the code before the fix |
| 5, checkpoint 1, after its review | 117 of 117 | 7 | The review found that PostgreSQL's error was lost when a retry also deadlocked. It is now kept and logged. Lock tests repeated 8 times. |
| 5, checkpoint 2 | 142 of 142 | 28 (one needed two rules broken together, because either is enough) | Every change from 18 order states tried (4,518 combinations). A speed trial with 250,000 history rows found a missing index; fixed. One checkpoint 1 lock test depended on timing under load; made exact. |

The Firefox script is not part of the repository. Safari and Chrome were not tested. Phases 3 and 4 changed no frontend file, so no browser test was run for them.

### Phase 3 audit, 2026-12-27

Six defects were found and fixed, each with a test that fails on the old code:

- Medium: `TRUNCATE` could erase the stock history despite the edit protection.
- Medium: a product that had dropped its options could not have its price or SKU edited, and returned variants could not be sent back.
- Low: option values that look the same (`UK 8` with one or two spaces) counted as different; some accented letters were refused.
- Low: any other file placed in the upload directory would have been served publicly.
- Low: an empty price filter was read as 0, which could hide every product.
- Low: a broken emoji in a product specification caused a server error.

### Known issues and risks

- **Before launch:** the storefront promises "Nationwide delivery" and an "Easy returns policy". Neither is confirmed; see D5b.
- **Before real photos are uploaded:** remove photo metadata such as location. Designed, not implemented; it needs one new dependency (`sharp`).
- **Before launch:** clean-up of unused uploads, and a separate database role for the API. Designed, not implemented.
- Mock-frontend problems found in review: `docs/security.md` and `docs/frontend-integration.md`.
- Authentication, catalogue, upload and cart limitations: `docs/security.md`.
- The product listing cannot be filtered by size or colour yet.
- Category images can be set only by https address, not chosen from product images.
- Other risks: `docs/backend-architecture.md`.
- Backup and restore steps are written but not rehearsed.

### Unfinished operations

None. All work up to Phase 5, checkpoint 2 is in the local recovery commit on `main`; it has not been pushed. The local PostgreSQL and mail-catcher containers are running; stop them with `npm run db:stop` in `backend/`. No admin account exists in the development database yet.

### Documentation

[Architecture](docs/backend-architecture.md) · [Database](docs/database-design.md) · [API](docs/api-contract.md) · [Checkout design](docs/checkout-design.md) · [Security](docs/security.md) · [Frontend integration](docs/frontend-integration.md) · [Deployment](docs/deployment.md) · [Running the backend](backend/README.md)

---

## Frontend Status

These are the original frontend's own phases, not the backend phases above.

| Frontend phase | Description | Status |
| --- | --- | --- |
| Planning | Frontend design system, architecture, contracts (`docs/frontend-design.md`) | Completed |
| **Phase 1** | **Frontend Foundation** (tokens, CSS layers, core JS, mock services, components, shared shells) | **Completed** |
| **Phase 2** | **Full Storefront Discovery** (`index`, `shop` filters, `product`, `about`, `contact`) | **Completed** |
| **Phase 3** | **Cart, Checkout & Customer Account** (`cart`, `checkout`, `login`, `register`, `account`, `orders`, `order`) | **Completed** |
| **Phase 4** | **Full Admin Dashboard** (`products`, `product-form`, `categories`, `inventory`, `orders`, `order`, `customers`) | **Completed** |
| Phase 5 | Backend adapter swap plus final accessibility/performance hardening | **Frontend QA completed; integration tracked under Backend Progress** |

---

## Temporary Defaults Chosen for Phase 1 (Pending Section 13 Decisions)

These defaults keep Phase 1 moving cleanly and can be changed in one place (`js/config.js` / `js/core/dom.js`) once confirmed:

| Decision | Temporary Default | Where Configured | Needs Later Decision? |
| --- | --- | --- | --- |
| Currency storage & display | Integer `kobo` (`priceKobo`); whole Naira display (`₦15,000`) when kobo remainder is `0`, 2 decimals otherwise | `js/config.js`, `js/core/dom.js` (`formatNaira`) | No; the API uses the same |
| Data source mode | `'mock'` using isolated fixtures in `js/mock/`; authentication already uses the API (`CONFIG.authSource`) | `js/config.js` (`CONFIG.dataSource`) | No; switched service by service in Phases 7 and 8 |
| Payment methods list | Placeholder labels (Online Card/Transfer/USSD, Bank Transfer, Pay on Delivery) — no live processing | `js/config.js` (`CONFIG.paymentMethods`) | Yes (choose gateway & eligibility) |
| Guest cart persistence | `localStorage` (`veyora_guest_cart_v1`) behind `cartService` | `js/services/cart.service.js` | No; merged into the account's cart on login (built in Phase 4) |
| Product image fit | `object-fit: cover` inside `4:5` neutral container (`data-fit="contain"` supported) | `css/components.css`, `js/components/product-card.js` | Yes (confirm electronics framing) |
| Add-to-cart interaction | Toast notification + header cart badge update; header cart icon opens mini-cart drawer | `js/components/product-card.js`, `js/components/header.js` | Optional confirmation |
| Typography loading | Google Fonts (`Inter` + `Plus Jakarta Sans`) with local sans-serif fallbacks | HTML `<head>` + `css/tokens.css` | Yes (consider self-hosted `.woff2`) |
| Contact & support details | Clearly marked placeholders (`support@veyora.example`, `+234 (0) 000 000 0000 (TBD)`) | `js/config.js` (`CONFIG.contact`) | Yes (real business info before launch) |
| Product variants | Single-SKU mock records; the API supports sizes, colours and other options | `js/mock/products.mock.js` | No; decided (D3) |
| Imagery | Real product and lifestyle photography from Unsplash, served with `auto=format`, responsive crop, and quality parameters | `js/mock/products.mock.js`, `js/mock/categories.mock.js` | Replace mock photography with approved manufacturer/supplier imagery before launch if required |

---

## Phase 1 Deliverables Built

- **Brand Assets:** `assets/brand/logo-mark.svg`, `assets/brand/favicon.svg`. Product/category/hero artwork now uses genuine Unsplash photography; the old local SVG illustration files are retained but no longer referenced by the application.
- **CSS Design System:** `css/tokens.css`, `reset.css`, `base.css`, `layout.css`, `components.css`, `storefront.css`, `admin.css`.
- **Core JS Modules:** `js/config.js`, `js/core/dom.js`, `events.js`, `storage.js`, `url.js`, `validators.js`.
- **Separated Service Layer:** `js/services/auth.service.js`, `catalog.service.js`, `cart.service.js`, `address.service.js`, `checkout.service.js`, `order.service.js`, `contact.service.js`, `admin.service.js`.
- **Mock Fixtures (Dev Only):** `js/mock/categories.mock.js`, `products.mock.js`, `orders.mock.js`, `mock-client.js`.
- **Reusable UI Components:** `js/components/icons.js`, `toast.js`, `drawer.js`, `modal.js`, `states.js`, `product-card.js`, `category-card.js`, `pagination.js`, `order-summary.js`, `header.js`, `footer.js`, `admin-shell.js`.
- **Foundation Pages:** `index.html`, `shop.html`, `design-system.html`, `admin/index.html` + their controllers in `js/pages/`.

---

> The dated reports below describe the frontend as it was on 2026-12-21, before the backend existed. Where they mention Supabase or missing authentication, see Backend Progress above instead.

## Final Independent QA — 2026-12-21

### Test matrix and results

- **Routes:** 21/21 loaded successfully: 13 storefront/customer/reference routes plus 8 admin routes. No route-level JavaScript console errors were observed.
- **Responsive layouts:** 63/63 route-and-viewport combinations passed at 375×844 (mobile), 768×1024 (tablet), and 1440×900 (desktop). No horizontal overflow was detected; admin tables remain intentionally scrollable within their table containers.
- **Customer journeys:** Passed browsing, header and shop search, category filtering, price/sort controls, product quantity selection, add-to-cart, cart quantity updates, checkout validation, mock order creation, redirect to order details, demo sign-in, order history, and order-detail navigation.
- **Admin journeys:** Passed dashboard KPI rendering, product search, product-form required-field validation, category modal open/cancel, inventory adjustment modal open/cancel, order search, order-status save, and customer search.
- **Integrity scans:** JavaScript syntax passed for every module; 206 local HTML asset/link references resolved; no React, TypeScript, Tailwind, Bootstrap, jQuery, Vue, Angular, Axios, Supabase client, database, or backend implementation was found.
- **Accessibility:** Image alt text, button names, duplicate IDs, and form control labels were checked across all routes. One genuine issue was found and fixed: dynamic product specification inputs and admin order-status controls now have explicit accessible labels. No remaining concrete issues were found in the final source review.

### Failure and fix log

- **Initial failure:** Two dynamically generated product specification inputs had no accessible label, and the three admin order-detail controls relied on visually adjacent text without label associations.
- **Fix:** Added accessible `aria-label` values to specification inputs and stable IDs/`for` associations to fulfillment status, payment status, and internal note controls in `js/pages/admin/product-form.page.js` and `js/pages/admin/order.page.js`.
- **Non-defects observed:** Impeccable’s detector reported incumbent-style warnings for common fonts, skeleton shimmer animation, all-caps labels, and spacing heuristics. These are not functional/accessibility failures in the current design system and were intentionally not redesigned during this QA pass.

Remaining work is deliberately outside this frontend scope: Supabase adapters, server-side authorization/RLS, real authentication, real payment processing, final business contact details, and production photography.

## Visual Upgrade — 2026-12-21

Implemented a coordinated visual refinement using the supplied Baseline specification as an interaction-quality reference while preserving Veyora's identity, copy, routes, mock services, and existing architecture.

- Added a shared `js/components/motion.js` reveal layer with IntersectionObserver, staggered rise/fade/blur transitions, dynamic-content observation, and `prefers-reduced-motion` support. It is initialized by the existing storefront header and admin shell.
- Strengthened the design tokens with deeper pine surfaces, alabaster tint layers, editorial easing, controlled elevation, and shared reveal timing.
- Refined the storefront hero, trust strip, promotional cards, story band, product/category cards, buttons, sticky header, footer, scrollbar, selection state, and focus-adjacent presentation with subtle gradients, layered surfaces, hover lift, and image framing.
- Refined the admin workspace with a softer workspace canvas, glassy sticky topbar, graduated sidebar, elevated KPI cards, and clearer panel depth.
- No route markup, service interface, backend, Supabase code, authentication implementation, payment processing, or dependency was added.

### Visual upgrade verification

- **Route matrix:** 21/21 routes rendered after the visual changes.
- **Responsive matrix:** 63/63 route-and-viewport checks passed at 375×844, 768×900, and 1440×900. No horizontal overflow and no browser console errors were observed.
- **Customer flows:** Search passed on mobile and desktop-targeted controls; add-to-cart updated the cart badge and toast; cart quantity changed from 1 to 2; empty checkout submission showed 7 required-field errors; completing the mock form created local order `VYR-DEV-0007` and opened its order detail page.
- **Admin flows:** Product filtering narrowed the visible copy to headphones; category create modal opened; existing admin routes rendered without errors.
- **Static checks:** New/modified JavaScript passed `node --check`; existing HTML asset/reference and backend-boundary scans remain clean.
- **Impeccable detector:** Reported only non-blocking incumbent heuristics: section edge padding interpretation, common font naming, the existing skeleton shimmer, and the existing toast accent border. These were retained because they are part of the established system or loading/status semantics, not verified defects.

The frontend remains ready for review. Supabase adapters, server-side authorization/RLS, real authentication, payment processing, production photography, and final business contact details remain intentionally outside this frontend visual pass.

## Authentic Photography Migration — 2026-12-21

- Replaced every customer-facing product, category, hero, cart, checkout, order, and admin preview image reference with genuine Unsplash photography. No AI-generated or abstract placeholder imagery is used by the application.
- Added `resolveAssetUrl()` so local brand assets and remote photographic URLs work through the same component/service interfaces.
- Added responsive Unsplash transformation parameters (`auto=format`, `fit=crop`, bounded width, quality 82) to keep images sharp without shipping oversized originals.
- Updated all product and category alt text to describe the photographed subject; the Veyora logo/favicon remain intentional vector brand assets rather than photography.
- Bumped the mock database key from `veyora_mock_db_v2` to `veyora_mock_db_v3` so stale local preview fixtures cannot continue serving retired SVG catalog artwork.

### Photography verification

- **Source scan:** 29 active Unsplash photography references across fixtures, hero, order snapshots, and fallbacks; no active `assets/images/*.svg` references remain outside documentation/unused legacy files.
- **Remote URL checks:** 19/19 distinct Unsplash URLs returned HTTP 200 during verification.
- **Browser load check:** Fresh-origin verification loaded the hero at 1600×1068, all lazy-loaded homepage photography, the product detail gallery, and admin product thumbnails with zero broken images and zero missing photography alt text. The original test tab retained a pre-migration cached module/database state; the v3 key migration and fresh-origin run confirmed new sessions seed the photographic catalog.
- **JavaScript:** All modules passed `node --check` after the URL resolver and fixture changes.

## Photography & Visual Consistency Audit — 2026-12-21

- Audit report: [`docs/photography-audit.md`](docs/photography-audit.md).
- Actual-browser review covered all 21 routes, product/category imagery, storefront cart/checkout thumbnails, admin product/edit previews, and exact 375×844, 768×900, and 1440×900 viewports.
- Verified passes: current observed image loads had zero broken images, no horizontal overflow, stable aspect ratios, no cross-product URL duplication, and working cart/checkout image association.
- Confirmed defects: four clearly incorrect product photographs (tote/backpack, lamp/pendants, kettle/blender, exercise mat/abstract fabric), potentially misleading serum/watch/mug imagery, and an admin order-detail `ReferenceError` caused by `noteInput` being used before initialization in `js/pages/admin/order.page.js:43`.
- Audit-only constraint honored: no application code, CSS, images, mock data, configuration, or mock storage version was changed; no defects were fixed pending approval.
- Final audit verdict: **FAIL** pending correction of the High-priority issues in the report.

## Photography Audit Remediation — 2026-12-21

- Fixed the admin order-detail initialization-order defect by declaring `noteInput` before assigning its id in `js/pages/admin/order.page.js`; the valid route now renders and its status/note save interaction works.
- Replaced the tote, table-lamp, gooseneck-kettle, and exercise-mat photographs with visually inspected genuine Unsplash sources. Updated matching order snapshots and bumped the local mock seed key to `veyora_mock_db_v4` so corrected fixtures load in existing preview sessions.
- Reviewed the serum, wristwatch, and mug images and retained them: each is visually correct at the broad product/category level, while exact fictional SKU attributes cannot be verified from stock photography.
- Added `srcset`/`sizes` candidates for Unsplash images, neutral accessible image-failure states, and meaningful alt text for admin product thumbnails without changing the Vanilla JS architecture.
- Added `tests/photography-remediation.test.mjs`: 2/2 regression tests passed; all JavaScript syntax checks passed.
- Browser verification: 21/21 routes loaded with zero console errors, zero broken images, and no horizontal overflow; four corrected PDPs, cart/checkout associations, admin product/edit previews, and admin order status/note interaction passed. Exact 375×844, 768×900, and 1440×900 checks passed.
- Remaining warnings: each mock PDP still has one photograph, so alternate-gallery interaction is not exercised; production still needs an approved external image-hosting/failure-recovery strategy.
- Remediation verdict: **PASS WITH WARNINGS**; ready for another independent QA review.
