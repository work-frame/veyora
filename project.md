# Veyora — Project Progress Tracker

**Frontend Owner:** Codex (handoff from Antigravity)  
**Backend Owner:** Claude Code (Node.js, Express, PostgreSQL; replaces the earlier Supabase plan)  
**Design Spec:** [`docs/frontend-design.md`](docs/frontend-design.md)  
**Last Updated:** 2027-01-01

---

## Delivery plan: 2 January 2027

**The final deadline is 2 January 2027** (client, given on 2026-12-31). It replaces the target of 3 January. Supabase is the approved target for PostgreSQL, product images and database administration; Express keeps all business logic and the current sign-in.

| Date | Engineering | Needed from the owner that day |
| --- | --- | --- |
| 31 December | Restricted database role and Row Level Security; Supabase image storage; removal of photo metadata; rehearsal on a local Supabase | Supabase staging project; answers on payment, delivery and hosting |
| 1 January | Staging database and images; deployment files and content security policy; upload clean-up; contact details; warnings when two administrators edit the same product; payment method, if approved | Email service, domain, real contact details, delivery areas and fees |
| 2 January | Full QA on staging in Firefox and Chrome, phone and desktop; restore rehearsal; final documents; deployment after approval | Final approval to push and deploy; real products and photos |

### Tracker, 1 January 2027, evening

**Completed and tested on this computer**

- The shop for customers and administrators, in a client demonstration with one command: [`docs/demo.md`](docs/demo.md)
- New on 1 January: returned parcels with a single return of stock (D32, without choosing a policy), alerts to the shop about new orders (D13), the contact form, and migration 0014 for the first two
- `npm run staging`, safe database commands, answers during an outage
- New navigation (Magnetic Underline): a floating pill from 1024 px, a flat bar with a menu below. The header now really stays on top while scrolling, which it never did. Tested in Chrome on all 16 storefront pages at 320, 375, 768, 1024 and 1280 px.
- Staging database: migrations 0001 to 0013 and the restricted role, verified with read-only queries

**Partly done:** staging. The shop has never run against it. Migration 0014 is not applied there.

**What is left**

| Task | Class | Waits for |
| --- | --- | --- |
| – | MUST FIX BEFORE CLIENT DEMO | Nothing known |
| Client reads [`docs/handover.md`](docs/handover.md) and answers its list | REQUIRED FOR CLIENT HANDOVER | Client |
| Back up this work: commit and push, and decide whether the public repository should be private | REQUIRED FOR CLIENT HANDOVER | Owner |
| Migrations 0014 and 0015, sign-in of `veyora_api`, `AUTH_SECRET` and storage keys, image buckets, administrator with sign-in codes, sample data | REQUIRED BEFORE STAGING | Owner's approval for each: [`docs/staging.md`](docs/staging.md) |
| Projects on Render and Vercel for staging, a mail catcher with port 2525, branch `staging` | REQUIRED BEFORE STAGING | Owner's approval: [`docs/deployment.md`](docs/deployment.md) |
| The same journeys against hosted staging | REQUIRED BEFORE STAGING | The line above |
| Delivery areas, methods, fees and days (D5b to D5d) | REQUIRED BEFORE PUBLIC PRODUCTION LAUNCH | Client |
| Real products, prices, pictures and stock | REQUIRED BEFORE PUBLIC PRODUCTION LAUNCH | Client |
| Contact details, terms, privacy and returns texts (D24) | REQUIRED BEFORE PUBLIC PRODUCTION LAUNCH | Client |
| Refused parcels: attempts and costs (D32); how the courier collects, highest order value (D33) | REQUIRED BEFORE PUBLIC PRODUCTION LAUNCH | Client |
| Addresses for new orders and for contact messages | REQUIRED BEFORE PUBLIC PRODUCTION LAUNCH | Client |
| Email service (D7), paid plans on Vercel, Render and Supabase, Supabase project for the real shop; a domain is recommended | REQUIRED BEFORE PUBLIC PRODUCTION LAUNCH | Owner's accounts |
| Test at the real address, on real phones and in Safari; rehearse a restore on hosted Supabase; daily backups | REQUIRED BEFORE PUBLIC PRODUCTION LAUNCH | The line above |
| Review the accepted risks below | REQUIRED BEFORE PUBLIC PRODUCTION LAUNCH | Owner |
| Online payments and refunds after dispatch, customer list, sales report, filter by size or colour, a limit for pay on delivery | OPTIONAL FUTURE IMPROVEMENT | – |

**Security risks that remain**

- The password of `veyora_api` no longer opens an administrator's account (1 January 2027), but still lets its holder read and change customers' data, orders and stock: `docs/security.md`.
- Product images are public to anyone with their address. Accepted for staging.
- The repository on GitHub is public, with all internal documents.
- Two moderate advisories in the migration tool, which the running shop does not use.

**1. Implemented and tested** (evening of 31 December)

| Part | Evidence |
| --- | --- |
| Storefront, accounts, catalogue, variants, cart, checkout, orders, tracking, cancellation, admin pages | 294 integration, 25 unit and 19 frontend tests |
| Pay on delivery: ordering, accepting, dispatch, delivery, recording the payment, emails | The same, and complete guest, customer and administrator journeys in Firefox and Chrome at 1280 and 375 px: 4 runs of 176 checks, no problem left |
| Edit conflicts of products and categories | Tests, and in the same browser journeys |
| Restricted database role, Row Level Security, migrations 0001 to 0013 | The suite passes on a local Supabase PostgreSQL 17.12 too, where the owner is no superuser |
| Images in Supabase Storage, photo metadata, unused images | Tests, and `npm run test:supabase` on a local Supabase with both kinds of key |
| Backup and restore scripts | Rehearsed into a local Supabase; identical |

**2. Implemented, not fully tested**

| Part | What is missing |
| --- | --- |
| Hosting on Vercel and Render: `vercel.json`, `deploy/render.*.yaml`, `deploy/build-site.mjs`, the proxy's secret, `deploy/check-hosted.mjs` | The production build passed complete journeys in Chrome behind stand-ins for both hosts and for Supabase Storage. **The real hosts were never used:** their handling of cookies, `Origin` and visitors' addresses must be confirmed on staging. |
| Not in use any more: containers, Cloudflare Tunnel, visitor addresses, caching headers, versions and going back | Rehearsed on this computer with a stand-in for the tunnel: forged addresses had no effect, and going back to an earlier version worked. **No real tunnel, zone, server or domain yet.** What only staging can show is listed in `docs/origin-security.md`. |
| Emails | Every message read in a local mail catcher. Not through a real provider. |
| Supabase | The hosted database and its certificate are verified. The shop itself has not used it yet, nor the pooler with the restricted role, nor the hosted storage. |
| Safari and real phones | Not tested |

**3. Waiting for the owner's accounts:** Vercel, Render, email service.

**4. Waiting for a business decision:** attempts and costs for refused parcels (D32), what the courier collects and a highest order value (D33), delivery areas, methods, fees and days (D5b to D5d), contact details, returns, terms and privacy texts (D24), who is told about new orders (D13), real products, photos and stock.

**5. Not started:** terms and privacy pages (need the texts), real deployment, final QA on staging. A customers page is left out of this launch.

**Not part of this launch:** online payments. The owner approved pay on delivery for the launch and Paystack afterwards.

---

## Backend Progress

**Current phase:** Phase 7 (customer frontend integration) is complete. Phase 8 (admin) is complete, except a customers page. The contact page has a form if the shop has an address for messages. The backend of Phase 5 (checkout and orders) is complete. Revision 4 of `docs/checkout-design.md` was approved by the owner on 2026-12-27. Checkpoint 1 (deadlock fixes) is complete and approved. Checkpoint 2 (stock and reservations) is complete. Migration 0006 was applied to the local development database on 2026-12-27, with the owner's approval.

**Checkpoint 3 (delivery configuration):** complete and approved on 2026-12-27. Migration 0007 is applied to the local development database. No real area, method, fee or number of days exists; those are the owner's decisions. The local development database holds invented ones for the demonstration, all named DEMO.

**Checkpoint 4 (saved addresses):** complete. Migration 0008 is applied to the local development database.

**Checkpoint 5 (quotes and orders):** complete and approved on 2026-12-27. It covers quotes, placing orders as a guest or customer, order history, cancelling by signed-in customers, and expiry. Migration 0009 is applied to the local development database. No payment method is approved, so the list in `payment-methods.ts` is empty and every real order is refused.

**Checkpoint 6 (guest access and order emails):** complete and approved on 2026-12-27. Migration 0010 is applied to the local development database. Emails were sent only to test mailers.

**Checkpoint 7 (orders for administrators):** complete and approved. Built and tested on 2026-12-27; the owner approved migration 0011 on 2026-12-31. It covers the order list and details, status changes, dispatch, address and email corrections (D28), revised arrangements (D22), notes, ending guest access, sending failed emails again, and the "shipped" and "delivery changed" emails. Migration 0011 was moved from `docs/proposals/` to `backend/migrations/` and applied to the local development database on 2026-12-31.

How it was applied: a fresh backup (`~/veyora-backups/veyora-dev-before-0011-20261231-122047.dump`, with checksum) was restored into a separate PostgreSQL 17 container, where schema and data were identical to the original. There 0011 was applied, undone and applied again. Afterwards the development schema was identical to the rehearsed one, all its new constraints, triggers and indexes were valid, and the only changed data was the new row in `schema_migrations`. Afterwards only its first comment, which still called it a proposal, was corrected.

**Test orders (development only):** built on 2026-12-31 with the owner's approval. See "Test orders" in `docs/security.md`. It is separate from pay on delivery, the shop's real method.

**Demonstration:** prepared on 2026-12-31 on the local development database, see [`docs/demo.md`](docs/demo.md). A verified backup was made before and after. The complete customer, guest and administrator walk passed there in Firefox. The production build refuses to start on this database.

**Exact next action:** see the delivery plan above. Migrations 0012 and 0013 were applied on 2027-01-01, with the owner's approval, to the local development database only (`veyora` at `127.0.0.1:5433`), which still holds the demonstration. Later that day all 13 migrations were applied to the staging database too. No production database exists.

How they were applied: a fresh backup (`~/veyora-backups/veyora-20270101-094952.dump`, with checksum) was restored into a separate local database, where the schema and all 26 tables were identical to the original. Then 0012 and 0013 were applied and checked one at a time. Users, products, categories, stock and orders were unchanged. Afterwards admin login, the product and category forms, the order list and storefront browsing worked on the demonstration database; saving edits, and refusing outdated ones, was checked on an identical temporary copy.

| Phase 5 checkpoint | Status |
| --- | --- |
| 1 Deadlock fixes and lock order | Complete and approved |
| 2 Inventory and reservation foundation | Complete; migration 0006 applied to the development database |
| 3 Delivery configuration | Complete and approved; migration 0007 applied to the development database |
| 4 Saved addresses | Complete; migration 0008 applied to the development database |
| 5 Quotes, orders, customer cancelling, expiry | Complete and approved; migration 0009 applied to the development database |
| 6 Guest access and order emails | Complete and approved; migration 0010 applied to the development database |
| 7 Orders for administrators, dispatch, address correction (D28), revised arrangements (D22) | Complete and approved; migration 0011 applied to the development database |

| Phase | Status |
| --- | --- |
| 0 Discovery and architecture | Complete |
| 1 Backend foundation | Complete |
| 2 Authentication and authorisation | Complete |
| 3 Catalogue and inventory | Complete (backend), and connected to the storefront and admin pages |
| 4 Cart | Complete, and connected to the storefront |
| 5 Checkout and orders | Complete (backend); see the checkpoints above |
| 6 Payments | Not started; provider needs approval |
| 7 Customer frontend integration | Complete, with the contact form since 2027-01-01 |
| 8 Admin frontend integration | Complete: overview, products, categories, inventory, orders and delivery. The customers page has no API and was removed for now. |
| 9 Full QA | Not started |
| 10 Deployment preparation | Not started |

### Decisions needed from the owner

| # | Question | Recommendation | Blocks |
| --- | --- | --- | --- |
| D5b | Which states and areas do you deliver to? | None: depends on your agreements | Launch |
| D5c | Which delivery methods, and is express real? | None. The development options are invented. | Launch |
| D5d | Fee and delivery days for each area and method | None. The development figures are invented. | Launch |
| D5g | Which carriers? | None; typed on each order, so not needed by the software | Launch |
| D24, D25, D30 | Refund policy; no collection from a shop; smallest launch | As designed; the refund policy needs a lawyer's answers | Launch |
| D26 | How long to wait for a customer who does not answer about their address? | 5 working days is only a suggestion | Handling orders |
| D32 | Pay-on-delivery parcel refused or undeliverable: what happens, and who pays? | Option B in `docs/delivery-design.md`, P6-R2: one new attempt, then closed; the shop bears the cost | **Launch** |
| D33 | How do customers pay the courier: cash, transfer, card? Is there a highest order value? | Ask the courier what it collects. A limit is wise at first. | Launch |
| D6 | Which online payment provider? | Paystack, after the launch, test mode first | Phase 6 |
| D7 | Which email service will send confirmations and resets? | Any SMTP provider with TLS. Development uses a local mail catcher. | Launch: nobody can register without it |
| D11 | How long may an order stay unpaid? | 1 hour online, 24 hours bank transfer | Phase 6 |
| D13 | Should the shop be emailed about new orders, and where? | Yes; address needed | Launch |
| D15 | Does the delivery fee include VAT, and must receipts show the VAT amount? | Ask your accountant | Launch |
| D16 | How long are orders and guest details kept? | Ask your adviser | Launch |
| D18 | How long to wait after the payment deadline before releasing stock? | Choose it with the provider | Phase 6 |
| D19 | Are refunds approved by an administrator, or automatic? When should an unfinished one raise an alert? | By an administrator at first; choose the time with the provider | Phase 6 |

### Decisions made

- Hosting (owner, 2026-12-31): one Node.js server for the storefront and Express, Cloudflare in front, Supabase for the database and images. Nothing moves to Cloudflare Workers.
- Origin (engineering, under that approval): Cloudflare Tunnel instead of open ports. Reasons in `docs/origin-security.md`.
- D6, in part (owner, 2026-12-31): pay on delivery for the launch. Paystack follows later.
- Deadline (client, 2026-12-31): 2 January 2027.
- D17 (owner, 2026-12-31): an admin page for delivery, in the existing style.
- D1 (owner, 2026-12-27): single store, not a marketplace.
- D2 (owner, 2026-12-27): exactly two roles, `customer` and `admin`.
- D3 (owner, 2026-12-27): products may have sizes, colours, both, neither, or other options later. Price, SKU and stock belong to the variant.
- D4 (owner, 2026-12-27): guests can place orders without an account.
- D5a (owner, 2026-12-27): version 1 charges one flat delivery fee per state and delivery method. **Replaced by D20.**
- D20 (owner, 2026-12-27): one flat delivery fee per delivery **area** and method.
- D21 (owner, 2026-12-27): a statewide fallback area only when the courier confirms coverage of the entire state.
- D23 (owner, 2026-12-27): delivery days are Monday to Friday, excluding Nigerian national public holidays. Day 1 is the next working day after confirmation. Estimates are not guarantees.
- D27 (owner, 2026-12-27): customers confirm again after material delivery changes; wording edits do not invalidate a quote.
- D29 (owner, 2026-12-27): proposed delivery limits are not business requirements. Technical limits are fixed; operational ones can be set.
- D21, D27 and D29, details (owner, 2026-12-27): the courier's confirmation is recorded for each method; a text edit must say whether it changes the terms, and wording-only edits need a reason; fees up to ₦1,000,000,000, 50 fees per request, optional `DELIVERY_MAX_FEE_KOBO` with no value set.
- D22 (owner, 2026-12-27): a wrong address never changes the fee. The order's status decides what is possible, and every revised arrangement is recorded with the customer's answer.
- D28 (owner, 2026-12-27): administrators may correct the street, landmark, city or phone of an order before dispatch, at the customer's request, within the same area. It is recorded.
- D31 (owner, 2026-12-27): delivery rows are locked last.
- D5e (owner, 2026-12-27): orders store a carrier name and tracking number, both optional until dispatch.
- D5f (owner, 2026-12-27): no free-delivery threshold in version 1.
- D8 (owner, 2026-12-27): product prices include VAT. Checkout must not add VAT again.
- D9 (owner, 2026-12-27): new accounts must confirm their email before they exist, to prevent account enumeration. Exception (owner, 2027-01-02): not in the staging shop under review, see `docs/staging.md`.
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
- Test orders (owner, 2026-12-31): a method "Test order – no payment taken" and invented delivery fees, in development only. Never marked as paid.
- Express, TypeScript, PostgreSQL and SQL migrations; Prisma was evaluated and not used. Reasons are in `docs/backend-architecture.md`.
- Money is integer kobo. API responses use the existing `ServiceResult` shape.
- The frontend and API share one origin, with cookie sessions stored in PostgreSQL.
- The older Supabase references in this file and in `docs/frontend-design.md` are historical.

### Database changes

- `0001_baseline`: `citext` extension and `set_updated_at()` function.
- `0002_auth`: `users`, `pending_registrations`, `sessions`, `password_reset_tokens`, `rate_limits`. The last and `pending_registrations` were added to the original design.
- `0003_catalog`: `categories`, `products`, `product_images`, `product_variants`, `inventory_movements`, and the `reject_change()` trigger function. Applied to the local development database.
- `0004_protect_stock_history`: a trigger that stops `TRUNCATE` from erasing stock history. Applied to the local development database.
- `0005_cart`: `carts`, `cart_items`, `cart_add_requests`. Applied to the local development database.
- `0006_stock_reservations`: three stock quantities, `orders`, `order_items`, `stock_reservations`. Applied to the local development database.
- `0007_delivery`: applied to the local development database on 2026-12-27. `delivery_states` (the 37 names, all off), `delivery_areas`, `delivery_methods`, `delivery_rates`, `delivery_changes`.
- `0008_addresses`: `addresses`. Applied to the local development database on 2026-12-27, after 0007: the migration tool refuses the other order, and a test proves it.
- `0009_orders`: applied to the local development database on 2026-12-27. Everything an order keeps, and `order_events`.
- `0010_order_access_and_emails`: applied to the local development database on 2026-12-27. `order_access`, `order_emails`, and the event `cancel_requested`.
- `0011_order_management`: applied to the local development database on 2026-12-31. Dispatch details, order versions, recorded corrections, and two more emails.
- `0012_restricted_api_role`: applied to the local development database and to staging on 2027-01-01. The role `veyora_api` for the server, and Row Level Security on every table.
- `0013_catalogue_versions`: applied to the local development database and to staging on 2027-01-01. `version` on products and categories, against overwriting another administrator's edit.
- `0014_returned_orders_and_shop_alerts`: applied only to the client demonstration (`veyora_client_demo`). Status `returned`, the return of its stock, and two emails. **Needs approval for the development database and staging.**

### Tests

Latest run, 2027-01-01, evening, with migration 0014: integration 310 of 310 (PostgreSQL 17, temporary databases), backend unit 35 of 35, frontend and scripts 23 of 23, container release and rollback 54 of 54, none skipped. In Chrome at 1280 and 375 px: the client demonstration 34 of 34, and the full journeys against a local stand-in for staging 55 of 55. Not in Firefox since 31 December, never in Safari, on real phones or on hosted staging.

Earlier full run, 2026-12-31, after the admin pages: backend unit 19 of 19, integration 275 of 275 (PostgreSQL 17, temporary databases), frontend 16 of 16, typecheck and build passed. `npm audit --omit=dev` now reports 2 moderate advisories, both for `glob` inside `node-pg-migrate`. Only the migration command uses it, on our own folder. The offered fix is a breaking downgrade, so it was not taken. No dependency has changed.

| Phase | Integration tests | Protections broken on purpose, all caught | Also checked |
| --- | --- | --- | --- |
| 2 | 40 of 40 | 12 | Firefox end to end with real emails, 15 of 15; 23 routes at 375 px and 1440 px without console errors or overflow; production install with secure cookie, foreign origin and unencrypted mail refused |
| 3 | 77 of 77 | 20 (one missed at first; a test was added) | Concurrency tests repeated 5 times; all 12 sample products match the current frontend data; production install |
| 3, after the audit | 81 of 81 | 24 | Production install |
| 4 | 106 of 106 | 21 | Cart tests repeated 3 times; production install with a guest-to-account merge |
| 5, checkpoint 1 | 114 of 114 | 5 (one missed at first; the test was corrected) | Two-session lock tests repeated 15 times; 4 of them fail on the code before the fix |
| 5, checkpoint 1, after its review | 117 of 117 | 7 | The review found that PostgreSQL's error was lost when a retry also deadlocked. It is now kept and logged. Lock tests repeated 8 times. |
| 5, checkpoint 2 | 142 of 142 | 28 (one needed two rules broken together, because either is enough) | Every change from 18 order states tried (4,518 combinations). A speed trial with 250,000 history rows found a missing index; fixed. One checkpoint 1 lock test depended on timing under load; made exact. |
| 5, saved addresses | 148 of 148 | 12 | Requests at the same moment against the limit and the single default |
| 5, delivery configuration | 177 of 177 | 32 (one missed at first; a test was added) | Upgrade and undo of 0007 on a database with orders; orders, cancellations and delivery changes at once without a deadlock; concurrency tests repeated 3 times |
| 5, quotes and orders | 207 of 207 | 38 (one missed at first; the test was corrected) | Upgrade and undo of 0009; buyers competing for the last units; changes still being saved while a customer orders; concurrency tests repeated 3 times |
| 5, guest access and order emails | 242 of 242 | 47 (4 missed at first; the tests were extended) | Real server processes killed and stopped while sending; a fake mail server that refuses, delays and accepts; upgrade and undo of 0010 with an existing order; concurrency tests repeated 6 times. A test helper that disturbed parallel tests was found and fixed. |
| 5, orders for administrators | 270 of 270 | 50 (one missed at first; the test was extended) | Administrators, customers and expiry acting on the same order at once; upgrade and undo of 0011; concurrency tests repeated 8 times. One of the repeats found a real defect: a second click on "send again" could delay the email by up to a minute. Fixed. |
| Pay on delivery, image clean-up | 294 of 294; unit 25 of 25; frontend 19 of 19 | – | Browser journeys in Firefox and Chrome; local Supabase; restore rehearsal |
| Supabase preparation, edit conflicts | 282 of 282; unit 25 of 25 | 4 | Every integration test now runs the server as the restricted role |
| Test orders | 275 of 275 | 14 | Real server processes started with eight right and wrong configurations; the production build contains no test-order code and starts on a clean database |

Catalogue and cart, 2026-12-31: a Firefox journey from guest to signed-in customer, 41 of 42 checks, at 375 px and 1280 px. The remaining one, no console errors, reported only web fonts cancelled by the script's fast page changes. Checkout and orders, 2026-12-31: a guest journey (66 of 66 checks, repeated 3 times; one earlier run stopped when Firefox reported a navigation as aborted, which the script now tolerates) and a customer journey (62 of 62) in Firefox, with every email caught by a local fake server. They include ended sessions, sold-out items, changed fees, lost answers, an outage and someone else's order. Admin, 2026-12-31: products, categories and stock (69 of 69) and orders, delivery and access (96 of 96), in the same way. The Firefox scripts are not part of the repository. Safari and Chrome were not tested. Phases 3 and 4 changed no frontend file, so no browser test was run for them.

### Phase 3 audit, 2026-12-27

Six defects were found and fixed, each with a test that fails on the old code:

- Medium: `TRUNCATE` could erase the stock history despite the edit protection.
- Medium: a product that had dropped its options could not have its price or SKU edited, and returned variants could not be sent back.
- Low: option values that look the same (`UK 8` with one or two spaces) counted as different; some accented letters were refused.
- Low: any other file placed in the upload directory would have been served publicly.
- Low: an empty price filter was read as 0, which could hide every product.
- Low: a broken emoji in a product specification caused a server error.

### Known issues and risks

- **Before launch:** delivery areas and a returns policy are not decided (D5b, D24). The storefront no longer promises "Nationwide delivery" or "Easy returns", and must not until they are.
- **Before launch:** the site has no contact details yet; `deploy/check-launch.mjs` fails until they are in `js/config.js`.
- Safari was not tested.
- **Fixed on 2026-12-31:** three integration tests, one in `pay-on-delivery.test.ts` and two in `admin-orders.test.ts`, did not wait for the background email, so "a payment is refused too early…" failed in 19 of 20 runs on an idle computer. The shop was not at fault. Each now waits with `await h.background.idle()`; afterwards all 294 integration tests passed in three complete runs. Committed as `9879969`.
- Authentication, catalogue, upload and cart limitations: `docs/security.md`.
- The product listing cannot be filtered by size or colour yet.
- Category images can be set only by https address, not chosen from product images.
- Other risks: `docs/backend-architecture.md`.
- Backup and restore were rehearsed locally on 2026-12-31, for the database only. Not yet for uploaded images or on a server, because no hosting has been chosen.

### Phase 6 requirements found during delivery design

- **P6-R1:** refunds after dispatch, before any real prepaid order is accepted.
- **P6-R2:** a pay-on-delivery parcel refused at the door, before pay on delivery is offered.

Both need their own design and approval. See `docs/delivery-design.md`, section 18.

### Unfinished operations

On 2027-01-01, with the owner's approval, `main` was pushed to `work-frame/veyora` up to `55c7cdc`. Every later push needs the owner's approval too. Nothing is deployed, and no production, Cloudflare or DNS setting has been changed. Stop the local PostgreSQL and mail-catcher containers with `npm run db:stop` in `backend/`. The development database has a demonstration admin, a demonstration customer, 13 sample products and 3 test orders.

### Documentation

[Architecture](docs/backend-architecture.md) · [Database](docs/database-design.md) · [API](docs/api-contract.md) · [Checkout design](docs/checkout-design.md) · [Delivery design](docs/delivery-design.md) · [Security](docs/security.md) · [Frontend integration](docs/frontend-integration.md) · [Deployment](docs/deployment.md) · [Origin security](docs/origin-security.md) · [Running the backend](backend/README.md) · [Demonstration](docs/demo.md) · [Staging](docs/staging.md) · [Handover](docs/handover.md)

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
| Data source mode | The API for accounts (`CONFIG.authSource`), for catalogue and cart (`CONFIG.shopSource`), and always for checkout, orders, addresses and the admin pages. `js/mock/` serves only the offline preview. | `js/config.js` | No |
| Payment methods list | From the API's quote. Empty in the real shop until a method is approved. | `backend/src/modules/orders/payment-methods.ts` | Yes (D6) |
| Guest cart persistence | On the server, found by an `HttpOnly` cookie | `js/services/cart.api.js` | No; merged into the account's cart after login |
| Product image fit | `object-fit: cover` inside `4:5` neutral container (`data-fit="contain"` supported) | `css/components.css`, `js/components/product-card.js` | Yes (confirm electronics framing) |
| Add-to-cart interaction | Toast notification + header cart badge update; header cart icon opens mini-cart drawer | `js/components/product-card.js`, `js/components/header.js` | Optional confirmation |
| Typography loading | Google Fonts (`Inter` + `Plus Jakarta Sans`) with local sans-serif fallbacks | HTML `<head>` + `css/tokens.css` | Yes (consider self-hosted `.woff2`) |
| Contact & support details | Clearly marked placeholders (`support@veyora.example`, `+234 (0) 000 000 0000 (TBD)`) | `js/config.js` (`CONFIG.contact`) | Yes (real business info before launch) |
| Product variants | Sizes, colours and other options, chosen on the product page. The sample products have none. | `js/pages/product.page.js` | No; decided (D3) |
| Imagery | Real product and lifestyle photography from Unsplash, served with `auto=format`, responsive crop, and quality parameters | `js/mock/products.mock.js`, `js/mock/categories.mock.js` | Replace mock photography with approved manufacturer/supplier imagery before launch if required |

---

## Phase 1 Deliverables Built

- **Brand Assets:** `assets/brand/logo-mark.svg`, `assets/brand/favicon.svg`. Product/category/hero artwork now uses genuine Unsplash photography; the old local SVG illustration files are retained but no longer referenced by the application.
- **CSS Design System:** `css/tokens.css`, `reset.css`, `base.css`, `layout.css`, `components.css`, `storefront.css`, `admin.css`.
- **Core JS Modules:** `js/config.js`, `js/core/dom.js`, `events.js`, `storage.js`, `url.js`, `validators.js`.
- **Separated Service Layer:** `js/services/auth.service.js`, `catalog.service.js`, `cart.service.js`, `address.service.js`, `checkout.service.js`, `order.service.js`, `admin.service.js`.
- **Mock Fixtures (Dev Only):** `js/mock/categories.mock.js`, `products.mock.js`, `customers.mock.js`, `mock-store.js`, `mock-client.js`; the mock services are `auth.mock.js`, `cart.mock.js` and `catalog.mock.js`.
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
