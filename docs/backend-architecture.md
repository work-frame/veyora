# Veyora Backend Architecture

Status: Phases 1 to 4 implemented. Phase 5 is approved and in progress; Phase 6 is outlined. Last updated 2026-12-27.

## Shape

One Node.js process (a modular monolith), one PostgreSQL database, and the existing static frontend. All are served from **one origin** by a reverse proxy:

```
browser -> reverse proxy -> /            static frontend (unchanged HTML/CSS/JS)
                         -> /api/v1/...  Node API -> PostgreSQL
                         -> /media/...   Node API -> uploaded images
```

One origin means session cookies can be `SameSite=Lax`, with no CORS configuration.

## Stack

| Choice | Why it fits Veyora |
| --- | --- |
| Express 5 + TypeScript | Around 45 endpoints and one team. NestJS's dependency-injection and decorator layer would add structure this size does not need. |
| PostgreSQL 17 | Transactions, row locks and constraints are what prevent overselling and duplicate orders. |
| `pg` + SQL migrations (`node-pg-migrate`) | See "Why not Prisma". |
| Kysely | Typed queries that map directly to SQL. |
| argon2 | Argon2id password hashing. Node 22 has no built-in version. |
| nodemailer | SMTP, so any email provider works without provider-specific code. |
| Zod | One validation library for configuration, requests and generated OpenAPI. |
| pino, helmet | Structured logs; safe response headers. |
| `node:test`, native type stripping | No test framework, bundler or TypeScript runner to install. The existing frontend tests already use `node:test`. |

Not used, because nothing requires them yet: Redis, queues, microservices, a frontend build step.

### Why not Prisma

Prisma was preferred "if suitable". Two findings on 2026-12-27 counted against it:

1. npm's `latest` CLI is 8.0.1, a rewrite with a new runtime package, while `@prisma/client` stops at 7.10.1 and v7 is tagged `prev`. A new project would start on either a days-old major version or a superseded one.
2. The critical rules here need CHECK constraints, partial unique indexes and row locks. Prisma's schema does not express these, so the riskiest code would be raw SQL anyway.

## Code layout

```
backend/src
  config/    environment validation
  cli/       server-side commands (first admin, development sample data)
  db/        pool, table types, migration runner
  http/      envelopes, validation, origin check, rate limits, OpenAPI
  lib/       errors, logger, background tasks
  mail/      SMTP
  modules/   one folder per domain: routes -> service -> SQL
  app.ts     builds the app from its dependencies (tests pass their own)
  server.ts  process start and graceful shutdown
```

In development the API process can also serve the storefront (`SERVE_FRONTEND=true`), standing in for the reverse proxy. Production refuses that setting.

Modules so far: `health`, `auth`, `catalog`, `inventory`, `media`, `cart`. Planned: `addresses`, `checkout`, `orders`, `payments`, `customers`, `contact`.

A module may read another's tables in a query, but writes them only through that module's service. (Before Phase 3 this rule also forbade reads; that would have replaced simple joins, such as stock with product names, with extra calls.) In particular, `changeStock()` in `inventory.service.ts` is the only code that writes stock quantities.

## Images

PostgreSQL stores only an image's https address or storage key. Files go through the small `ImageStorage` interface. Today it writes to `UPLOAD_DIR` and the API serves them at `/media/`; an object-storage version can replace it without touching the catalogue or the database.

Two pieces of work remain before launch. Both are designed but **not implemented**.

### Removing photo metadata

Phone photos can contain the location where they were taken, and uploads are currently stored unchanged. The upload route should re-encode each image before `images.save()`:

```ts
await sharp(data, { limitInputPixels: 40_000_000 }).autoOrient().toFormat(format).toBuffer();
```

- `sharp` drops EXIF and GPS data unless told to keep it. `autoOrient()` must come first: it applies the rotation stored in the metadata, or phone photos would appear sideways.
- It also refuses files that only pretend to be images, and the pixel limit stops small files that expand to huge ones.
- Tried on 2026-12-27 with sharp 0.35.6, outside the project: JPEG, PNG and WebP all came out upright and without EXIF, and a fake PNG was refused.
- Cost: one dependency (Apache-2.0) with a platform-specific binary, about 20 MB installed. Removing the metadata bytes by hand was rejected: it means a parser for each format and loses the rotation.
- Do this before real photos are uploaded. Otherwise the existing files must be processed once as well.

### Cleaning up unused uploads

A command run by hand or on a schedule, never part of a request:

1. List files whose names match the storage-key pattern and that are more than 7 days old.
2. Keep every file that is still referenced. References are `product_images.storage_key`, and the `/media/<key>` address wherever an address is stored: `product_images.url`, `categories.image_url` and, from Phase 5, order item snapshots.
3. By default only report. With an explicit flag, move the rest to a quarantine folder outside `UPLOAD_DIR`.
4. Delete from quarantine after 30 days, longer than the oldest backup in use. Until then a mistake is undone by moving the file back.

The 7 days protect images uploaded for a product that is not saved yet. An older upload could still be attached while the command runs, so it checks references again after moving and restores any file that has gained one. Each new table that stores an image must be added to step 2 in the same change.

## Cart

| Question | Decision |
| --- | --- |
| Who owns a guest cart? | Whoever holds a random 256-bit token in an `HttpOnly`, `SameSite=Lax` cookie. It is created when the first item is added, not when browsing. The database stores only its hash. |
| Who owns an account's cart? | The signed-in user, found from the session. One cart per account, shared by all their devices. |
| Can a request name a cart? | No. Cart IDs and tokens are never accepted in an address or body, and never returned. Items are addressed by variant within the caller's own cart. |
| How do carts merge? | `POST /cart/merge` after signing in. See below. |
| Same variant in both? | Quantities are added together, up to the stock available. |
| Unavailable items? | They stay in the cart, marked with a `status`, and are left out of the subtotal. Nothing disappears without the customer being told. |
| Price changes? | Every response uses the current price. `priceChanged` and `priceWhenAddedKobo` let the page explain a difference. |
| Expiry? | Guest carts: 30 days after the last change. Account carts: never. Expired carts are ignored at once and deleted hourly. |
| Simultaneous requests? | Each change locks its cart, so changes to one cart happen one at a time. |
| Repeated requests? | Setting a quantity, removing, clearing and merging can be repeated safely. Adding can too, if the request has an `Idempotency-Key`. |
| Limits? | 50 different items, and 999 of each. These also keep totals within exact number range. |

**The cart does not reserve stock.** Two customers can have the last item in their carts; the first to complete checkout gets it.

### Merging

One transaction locks the guest cart, then the account's cart, moves the items and deletes the guest cart. If anything fails, both are unchanged.

1. A guest item that is inactive, archived or sold out is not moved. An account item for the same variant is left as it is.
2. Otherwise the new quantity is guest plus account, limited to stock and to 999. If the account already had more than is in stock, this lowers it.
3. Items beyond 50 different ones are not moved.
4. Every difference is listed in `adjustments`, so the page can tell the customer.

Merging is a separate request, not part of signing in, for three reasons: a cart problem can never stop someone signing in; the page receives the list of adjustments; and the existing frontend already has a matching `syncGuestCartOnLogin()` step. Until it is called the guest cart is untouched, and `GET /cart` returns `canMergeGuestCart: true`, so a missed merge can be picked up on the next page.

The guest cart comes only from the caller's own cookie, and its token stops working once merged. Two tabs merging at once add the items once.

## Checkout, orders and stock reservation

**Approved.** Implemented so far: the lock order, and stock and reservations (`src/modules/orders/order-stock.ts`). No endpoint can place an order yet. The full design is in `checkout-design.md`. In short:

- Guests can order without an account (D4). Product prices include VAT, and checkout never adds it (D8).
- The customer confirms a quote. The server recalculates it when the order is placed and refuses if anything differs.
- One transaction locks the cart, checks everything again, creates the order, reserves the stock and empties the cart. A repeated request returns the first order.
- Stock is three quantities: on hand (physical), reserved, and available (`on hand - reserved`). Catalogue, cart and checkout use available; counts and adjustments change only on hand. Today's `stock_qty` becomes on hand.
- An order reserves stock. It is released only if the order is cancelled before payment, or its refund is confirmed.
- A guest's link only shows the order. Cancelling needs a second, single-use link.
- Payment is started **after** the order is saved, so a slow provider never holds locks. Unpaid orders expire, by a timer that can safely run more than once.

The states of orders, payments and reservations are defined once, in `checkout-design.md` section 9; late payments in section 10; the lock order for every transaction in section 22, implemented in `src/db/locks.ts`. For online payments only server-side verification can set `paid`. Recording a bank transfer or cash by hand is an audited admin action in Phase 6.

## Payment provider

**Recommendation: Paystack.** Not yet approved.

| | Paystack | Flutterwave |
| --- | --- | --- |
| Local fee | 1.5% + ₦100; ₦100 waived under ₦2,500; capped at ₦2,000 | Sources conflict: 1.4% (cap ₦2,000), or 2% including a platform fee |
| Settlement | Within 24 hours / next working day | Next day; small balances may be batched |
| Methods | Card, transfer, USSD (matches the checkout wording) | Similar, with wider multi-country reach |
| Amount unit | Kobo, same as Veyora | Confirm before use |
| Webhooks | Documented HMAC-SHA512 signature | Available; signature scheme not confirmed |
| Refunds | Refund webhook events exist; API and fee policy not confirmed | Reported free, original fee kept (third-party source) |

Paystack fits a Nigeria-only, Naira-only shop with the least work. Flutterwave becomes attractive if Veyora sells in several countries. Fees came from search results, partly third-party, so confirm them on the providers' own pages before signing up.

Phase 6 note: Paystack has deprecated `X-Paystack-Signature`. New integrations should verify `Paystack-Signature`, an HMAC over the timestamp and **raw** body using a separate webhook signing secret.

## Risks

| Risk | Response |
| --- | --- |
| Overselling under concurrent checkout | Stock reservation under row locks, and the database refuses to reserve more than is on hand |
| Payment succeeds after the order has expired | Reinstated only if everything is available, otherwise refunded (designed) |
| Existing pages show API failures as "empty" | Fix during integration; see `frontend-integration.md` |
| A stock count could release reserved units | Counts change only on hand, and cannot go below reserved |
| Deadlocks between requests that change the same items | Variants are locked in ID order through `lockVariants()`, which makes deadlocks rare. The rest, such as two new products with the same SKUs, are handled by one retry (`runTransaction()`). If that fails too, the user is asked to try again and PostgreSQL's error is logged. No data is damaged. |
| Product photos are hot-linked from Unsplash | Move to owned storage before launch |
| Product data is fictional | Real catalogue needed before launch; the seed is development-only |
| Kysely is pre-1.0 | Pin the version; it is a thin layer over SQL |
