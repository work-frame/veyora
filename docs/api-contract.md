# Veyora API Contract

Everything here is implemented except the section "Planned" at the end, which is derived from what the frontend services call. Every order, also in the administrators' list, has `isTestOrder`: true for one placed on a development server, where nothing was paid.

Outside production, `GET /api/v1/openapi.json` returns an OpenAPI 3.1 document generated from the same Zod schemas that validate requests.

## Conventions

Every response uses the frontend's existing `ServiceResult` shape, so pages do not need to change how they read results:

```json
{ "ok": true, "data": {}, "error": null }
{ "ok": false, "data": null, "error": { "code": "VALIDATION_ERROR", "message": "...", "fieldErrors": { "email": "..." } } }
```

| Code | HTTP |
| --- | --- |
| `VALIDATION_ERROR` | 400 |
| `UNAUTHENTICATED` / `FORBIDDEN` | 401 / 403 |
| `NOT_FOUND` | 404 |
| `CONFLICT` / `OUT_OF_STOCK` | 409 |
| `PAYLOAD_TOO_LARGE` | 413 |
| `RATE_LIMITED` | 429 |
| `UNKNOWN` / `SERVICE_UNAVAILABLE` | 500 / 503 |

State-changing requests must send an `Origin` header equal to `PUBLIC_ORIGIN` (browsers do this automatically). Unknown body fields are rejected.

Every response has an `X-Request-Id` that matches the server log. Lists return `{ items, total, page, pageSize, totalPages }`. Another customer's record returns 404, not 403, so its existence is not revealed.

## Implemented

| Endpoint | Purpose |
| --- | --- |
| `GET /health/live` | Process is running, and which shop it is. Does not ask the database. |
| `GET /health/ready` | Database is reachable (503 otherwise) |

From revision 4 (`c64c616`) on, `GET /health/live` answers, here with the settings of staging:

```json
{ "ok": true, "data": { "status": "ok", "environment": "staging", "reviewMode": true }, "error": null }
```

| Field | Value |
| --- | --- |
| `environment` | `"staging"` or `"production"`, from `SHOP_ENVIRONMENT`. `null` on a development server where it is not set. |
| `reviewMode` | From `REVIEW_MODE`. `true`: order emails say that the order is fictional. `false`: they are those of a real shop, also where it is not set. |

Neither is secret: both are public, and `deploy/check-hosted.mjs` reads them. `GET /health/ready` does not have them; its `data` is `{ "status": "ok" }`.

Older versions have only `status` in `/health/live` too. That includes `d98c2ae`, reported on 2 January 2027 as the version live on Render.

Under `/api/v1`:

| Endpoint | Access | Result |
| --- | --- | --- |
| `POST /auth/register` | Public | 202, same answer whether or not the email is taken |
| `POST /auth/register/confirm` | Emailed token + password | 201, signed in |
| `POST /auth/login` | Public | 200, signed in |
| `POST /auth/logout` | Public | 200, always |
| `GET /auth/session` | Public | 200, `{ user }` or `{ user: null }` |
| `POST /auth/password-reset` | Public | 202, same answer for any email |
| `POST /auth/password-reset/confirm` | Emailed token | 200, all sessions ended. An administrator's new password needs 15 characters. |
| `GET /me`, `PATCH /me` | Signed in | Own profile; name and phone can be changed |
| `GET /admin/session` | Admin | 401 for visitors, 403 for customers |

`POST /auth/login` takes an optional `code`. An administrator with sign-in codes first gets 401 `SIGN_IN_CODE_REQUIRED`, only after the right password, and sends the same request again with the 6 digits. In production an administrator without codes gets 403.

Behind Vercel, every request without the proxy's secret gets 403: see `deployment.md`.

### Catalogue (public)

| Endpoint | Result |
| --- | --- |
| `GET /categories` | Active categories, with the number of products on sale |
| `GET /products` | Page of products on sale |
| `GET /products/:slug` | One product |
| `GET /products/:id/related?limit=4` | Same category first, then newest |

`GET /products` accepts `search`, `categorySlug`, `minPriceKobo`, `maxPriceKobo`, `inStockOnly`, `featured`, `isNew`, `sort` (`featured`, `newest`, `price_asc`, `price_desc`, `name_asc`), `page` and `pageSize` (default 20, at most 100). Unknown, invalid or empty numeric parameters return 400, so leave out filters that are not set. A page past the end returns the last page.

- Only `active` products with at least one active variant are visible. Inactive variants, their SKUs, and option values used only by them are never sent. Product images are always all sent, including one chosen for an inactive variant.
- Price and stock filters must be met by the **same** variant.
- Products in an inactive category stay visible, as in the mock. The category is only removed from the menu.

### Product shape

All fields the frontend uses today are unchanged. All prices include VAT. These are added:

| Field | Meaning |
| --- | --- |
| `options` | `[{ "name": "Size", "values": ["Small", "Medium"] }]`; empty when there is nothing to choose |
| `variants` | Each has `id`, `sku`, `options` (`{ "Size": "Small" }`), `priceKobo`, `compareAtPriceKobo`, `stockQty`, `lowStockThreshold`, `imageId`, `isActive` |
| `priceVaries` | True when variants have different prices: show "From ₦..." |

At product level, `priceKobo`, `compareAtPriceKobo` and `sku` come from the cheapest active variant, `stockQty` is the total of active variants, and `lowStockThreshold` is the highest among them. The cart uses a variant's `id`, not the product's.

### Admin catalogue and inventory

All require an admin: 401 for visitors, 403 for customers.

| Endpoint | Purpose |
| --- | --- |
| `GET`, `POST /admin/categories`; `PATCH`, `DELETE /admin/categories/:id` | Manage categories. Deleting one that is in use returns 409. |
| `GET /admin/products` | Filter by `search`, `categoryId`, `status`, `stock` (`in_stock`, `low_stock`, `out_of_stock`) |
| `GET /admin/products/:id` | One product, including inactive variants |
| `POST /admin/products` | Create. Send either `priceKobo`, `sku`, `stockQty`... for a simple product, or `options` and `variants`. |
| `PATCH /admin/products/:id` | Change only the fields sent. `stockQty` is refused. SKU and price are accepted only for a product without options, and change its default variant. | With `version`, 409 if the product has changed since. The same applies to `PUT …/variants` and to categories.
| `PUT /admin/products/:id/variants` | Replace the whole set of `options` and `variants`, see below |
| `DELETE /admin/products/:id` | `{ "outcome": "deleted" }`, or `"archived"` if it ever held stock |
| `POST /admin/images` | The body is the JPEG, PNG or WebP file, at most 2 MB. Returns `storageKey` and `url`. The file is stored unchanged. |
| `GET /admin/inventory` | Stock per variant, plus a `summary`, see below. Filter by `search`, `filter` (`all`, `low`, `out`, `ok`), `includeInactive`. |
| `GET /admin/inventory/movements` | History, newest first. Filter by `variantId` or `productId`. |
| `POST /admin/variants/:id/stock-adjustments` | `{ mode, amount, reason }`, see below |

**Slugs and SKUs** are generated when omitted. Changing a product's name does not change its slug, so links keep working.

**Images** are sent as a complete ordered list; the first is the primary one. Each item has exactly one of `id` (already on the product), `storageKey` (just uploaded) or `url` (https only), plus `alt`.

**Replacing variants.** An item with an `id` updates that variant, and omitted fields keep their value. An item without one is created, with optional opening `stockQty`. A variant left out is deleted, or deactivated if it has stock history. Existing stock can never be changed here. Variants can be sent back as `GET` returned them, without `stockQty`. A deactivated variant may keep an option the product no longer offers, but cannot be reactivated with it.

**Stock quantities.** `stockQty` keeps its name everywhere and means **available**: what can still be sold. `GET /admin/inventory` adds three fields: `onHandQty` (physical units), `reservedUnpaid` (held for unpaid orders) and `reservedToDispatch` (paid or accepted, not yet sent, or waiting for a refund). `stockQty` is `onHandQty` less both. `stockStatus`, the filters and the `summary`, including `totalUnits`, use available stock.

**Stock history.** `delta`, `qtyBefore` and `qtyAfter` still mean on hand. New: `reservedDelta`, `reservedBefore`, `reservedAfter`, and the kinds `order_reserved`, `order_released`, `sale` and `order_returned`. `actor` is `null` when no administrator was involved, such as an order that expired.

**Adjusting stock.** `mode` is `add`, `subtract` or `set`; `reason` is required. `set` also requires `expectedQty`, the quantity **on hand** the admin was looking at (`onHandQty`, not `stockQty`), and returns 409 if stock has changed since. Subtracting more than is available returns 409 `OUT_OF_STOCK`; it is not reduced to zero. `set` below the reserved quantity returns 409 `CONFLICT`. In the reply, `qtyBefore` and `qtyAfter` are on hand and `stockQty` is available. `expectedQty` is optional for `add` and `subtract`; sending it also stops a repeated click from being applied twice. Stock of archived products and inactive variants can be adjusted too.

### Cart

Works the same for guests and signed-in customers. The server finds the cart from the session or the guest cookie; no request can name a cart. Browsers send the cookie by themselves, so pages never handle a token.

| Endpoint | Body | Result |
| --- | --- | --- |
| `GET /cart` | | The cart; an empty one if there is none |
| `POST /cart/items` | `{ variantId, quantity }`, quantity 1 if omitted | 201. Adds to any quantity already there. |
| `PATCH /cart/items/:id` | `{ quantity }` | Sets the quantity, 1 to 999. To remove an item, use `DELETE`. |
| `DELETE /cart/items/:id` | | Removes the item; succeeds even if it is not there |
| `DELETE /cart` | | Empties the cart |
| `POST /cart/merge` | | Signed-in only. `{ cart, adjustments }` |

`:id` is the variant's ID. Every endpoint except merge returns the whole cart, so pages can redraw from the response:

```json
{
  "items": [{
    "id": "<variant id>", "variantId": "<variant id>", "productId": "...", "slug": "...", "name": "Classic T-Shirt",
    "categoryName": "Fashion", "sku": "TEE-S-B", "options": { "Size": "Small", "Colour": "Black" },
    "imageUrl": "https://...", "imageAlt": "...", "quantity": 2,
    "unitPriceKobo": 1100000, "compareAtPriceKobo": null, "lineTotalKobo": 2200000,
    "stockQty": 5, "status": "available", "isAvailable": true,
    "priceChanged": false, "priceWhenAddedKobo": 1100000
  }],
  "itemCount": 2, "subtotalKobo": 2200000, "hasUnavailableItems": false, "canMergeGuestCart": false
}
```

| `status` | Meaning |
| --- | --- |
| `available` | Can be bought as it is |
| `insufficient_stock` | Fewer left than the quantity in the cart; `stockQty` says how many |
| `out_of_stock` | None left |
| `unavailable` | No longer sold. `unitPriceKobo`, `compareAtPriceKobo` and `lineTotalKobo` are `null`, and the product page returns 404. |

- `subtotalKobo` adds up only `available` items. `itemCount` counts everything in the cart. Prices include VAT. Delivery and the final total are not part of the cart.
- Prices are always current. `priceChanged` compares with the price when the item was first added.
- `imageUrl` is `null` if the product has no image.
- Nothing is reserved: stock can sell out while it is in a cart.

| Error | When |
| --- | --- |
| 404 `NOT_FOUND` | Adding something that is not on sale; changing an item that is not in the cart |
| 409 `OUT_OF_STOCK` | More than is in stock, counting what is already in the cart. The message can be shown to the customer. |
| 409 `CONFLICT` | Changing an item that is no longer sold; more than 50 different items or 999 of one; an `Idempotency-Key` reused for a different request |
| 429 `RATE_LIMITED` | More than 300 new guest carts from one address in an hour |

**Repeated requests.** Everything except `POST /cart/items` can be repeated safely. For that one, send an `Idempotency-Key` header (1 to 100 letters, numbers, hyphens or underscores), new for each click and the same for each retry. Keys are remembered for at least a day, per cart.

**Merging.** Call `POST /cart/merge` after signing in or confirming registration, and whenever `canMergeGuestCart` is true. `adjustments` lists what could not be kept in full, as `{ variantId, name, options, reason, requestedQuantity, quantity }`. `reason` is `unavailable`, `out_of_stock`, `limited_stock`, `quantity_limit` or `cart_full`. `requestedQuantity` is what both carts held together, `quantity` what the cart holds now. The rules are in `backend-architecture.md`, under Cart.

## Saved addresses

Signed-in users only, each reaching only their own.

| Endpoint | Purpose |
| --- | --- |
| `GET /addresses` | All of them: the default first, then the oldest |
| `POST /addresses` | Save one (201) |
| `PATCH /addresses/:id` | Change only the fields sent. `{ "isDefault": true }` makes it the default. |
| `DELETE /addresses/:id` | Returns `true`. If it was the default, the oldest one left becomes the default. |

```json
{ "id": "...", "label": "Home", "recipientName": "Ada Obi", "phone": "0803 123 4567", "street": "12 Allen Avenue",
  "landmark": "", "city": "Ikeja", "state": "Lagos", "isDefault": true, "createdAt": "2026-12-27T12:00:00.000Z" }
```

- Requests take the same fields except `id` and `createdAt`. `landmark` and `isDefault` are optional; anything else is refused.
- The first address is always the default. `isDefault: false` on the default has no effect: choose another one instead.
- 400 for invalid fields, 401 without a session, 404 for an address that does not exist or belongs to someone else, 409 for more than 20.

## Delivery

Nothing is configured yet, so the public lists are empty. Full requests, responses and rules: `delivery-design.md`, sections 11, 12 and 19.

| Endpoint | Who | Purpose |
| --- | --- | --- |
| `GET /delivery-areas` | Anyone | Areas that can be ordered to now, by state. An empty list is a valid answer. |
| `GET /delivery-options?areaId=` | Anyone | Methods, fees and days for one area. 404 if there are none. |
| `GET /admin/delivery` | Admin | States, areas, methods, rates and warnings |
| `PUT /admin/delivery/states` | Admin | Switch states on or off; all or none |
| `POST /admin/delivery/areas`, `PATCH /admin/delivery/areas/:id` | Admin | Create (201) or edit an area |
| `POST /admin/delivery/methods`, `PATCH /admin/delivery/methods/:id` | Admin | Create (201) or edit a method |
| `PUT /admin/delivery/rates` | Admin | Create or change up to 50 fees; all or none |
| `GET /admin/delivery/changes` | Admin | History, newest first, in pages. Filters: `state`, `areaId`, `methodId`. |

- Every edit sends the `version` it is based on (`null` for a new fee). 409 on `version` means that someone else changed it: reload and ask again.
- A changed text needs `changesTerms`. `false` also needs `changeNote`.
- A fee of 0 needs `confirmFree: true`. Switching on a statewide fee needs `courierCoversWholeState: true` and `coverageNote`.
- In lists, field errors name the item, such as `rates.3.feeKobo`.
- Editing a named area can also raise the version of the statewide area in that state. Reload the configuration after saving an area.

## Checkout and orders

Built. The one payment method is `pay_on_delivery`. In a development server with test orders it is `test_order` instead.

| Endpoint | Who | Purpose |
| --- | --- | --- |
| `POST /checkout/quote` | Anyone, for their own cart | The exact cost. Changes and reserves nothing. |
| `POST /orders` | Anyone, for their own cart | Place the quoted order (201). Needs an `Idempotency-Key` header. |
| `GET /orders?status=&page=&pageSize=` | Signed in | Own orders, newest first |
| `GET /orders/:id` | Signed in, or a guest whose browser may view it | One order. 404 for anyone else's; 401 for a guest without access, whether or not it exists. |
| `POST /orders/:id/cancel` with `{ "confirm": true }` | Signed in | Cancel an unpaid order. Repeating it changes nothing. 409 once it is paid or accepted. |

**Quote.** The request is `{ "areaId"?, "methodId"? }`:

```json
{ "items": [ { "variantId": "...", "name": "...", "sku": "...", "options": {}, "imageUrl": null, "quantity": 1, "unitPriceKobo": 1100000, "lineTotalKobo": 1100000 } ],
  "subtotalKobo": 1100000,
  "deliveryOptions": [ { "methodId": "...", "name": "...", "description": "", "feeKobo": 123400, "minDays": 2, "maxDays": 5 } ],
  "delivery": { "areaId": "...", "areaName": "...", "areaCovers": "...", "state": "Lagos", "methodId": "...", "name": "...", "description": "", "feeKobo": 123400, "minDays": 2, "maxDays": 5 },
  "paymentMethods": [ { "id": "pay_on_delivery", "name": "Pay on delivery", "payOnDelivery": true } ], "problems": [], "totalKobo": 1223400, "quoteId": "64 hex characters" }
```

`totalKobo` and `quoteId` are `null` until area and method are chosen, and while there is a problem. `problems[].reason` is `empty_cart`, `unavailable`, `out_of_stock`, `insufficient_stock`, `area_not_served` or `method_not_offered`, with a `variantId` for items.

**Order.** The request:

```json
{ "contact": { "fullName": "Ada Obi", "email": "ada@example.com", "phone": "0803 123 4567" },
  "shippingAddress": { "street": "12 Allen Avenue", "landmark": "", "city": "Ikeja", "state": "Lagos" },
  "areaId": "...", "methodId": "...", "paymentMethodId": "...", "customerNote": "", "quoteId": "..." }
```

- Guests must send `contact.email`. For a signed-in customer it may be left out, and must otherwise be the account's.
- Prices, fees and totals are refused as unknown fields.
- The response uses the names that the order pages already read (`orderNumber`, `shippingAddressSnapshot`, `items[].nameSnapshot`, `deliveryFeeKobo` and so on), plus `options`, `delivery`, `expiresAt`, `cancelReason`, `canCancel` and `payOnDelivery`. With `payOnDelivery` and `paymentStatus: "unpaid"`, the total is due when the parcel arrives.

| Status | When |
| --- | --- |
| 400 | Invalid field, or `shippingAddress.state` differs from the area's state |
| 409 `CONFLICT` | `fieldErrors.quoteId`: something changed, show the new quote. `areaId` or `methodId`: no longer offered. None: the cart is empty, too many unpaid orders, or the key was used for a different order. |
| 409 `OUT_OF_STOCK` | `fieldErrors["items.<variantId>"]` for every item concerned |
| 429 | More than 20 orders an hour from one address, 5 for one customer, or 3 unpaid ones for one guest email |
| 503 | Ordering is switched off, or the shop is too busy: safe to send again with the same key |

## Guest orders

After a guest orders, the browser gets an `HttpOnly` cookie, `veyora_order_<id>`, and can view that order for 24 hours. Later the guest uses the link in the email.

| Endpoint | Request | Answer |
| --- | --- | --- |
| `POST /orders/access` | `{ "token" }` from `order.html#token=...` | The order, and a new 24-hour cookie |
| `POST /orders/access/request` | `{ "orderNumber", "email" }` | 202, always with the same message. A link is emailed only if both match a guest order. |
| `POST /orders/:id/cancel-request` | None; needs the cookie | 202. Emails a cancellation link and changes nothing else. 401 without the cookie, 409 once the order is paid, accepted or cancelled. |
| `POST /orders/cancel-check` | `{ "token" }` from `cancel-order.html#token=...` | `{ orderNumber, createdAt, itemCount, totalKobo, items: [{ name, options, quantity }] }`. Does not use the link up. |
| `POST /orders/cancel-confirm` | `{ "token", "confirm": true }` | `{ orderNumber, "status": "cancelled" }`. Works once. |

- Every link that does not work gives the same 400, whatever the reason: unknown, expired, used, replaced or of another kind.
- A guest sees most of the email address and phone number hidden (`a•••@example.com`, `•••• 567`), except in the reply to placing the order.
- Pages must take the token from the part after `#`, remove it from the address bar, and send it only in the body.
- 429 after 30 links that do not work in 15 minutes, 10 link or 10 cancellation requests an hour, or 10 confirmations in 15 minutes, all per address; and after 3 cancellation requests an hour for one order. More than 3 replacement links an hour for one order are silently not sent.

## Orders for administrators

Built.

Administrators only: 401 for visitors, 403 for customers. Each action answers with the whole order, as `GET /admin/orders/:id` does.

| Endpoint | Request | Purpose |
| --- | --- | --- |
| `GET /admin/orders` | `?search=&status=&paymentStatus=&emailFailed=true&sort=newest\|oldest&page=&pageSize=` | Summaries. `search` looks in number, name and email. |
| `GET /admin/orders/:id` | | The order as customers see it, unmasked, plus `version`, `nextStatuses`, `userId`, `canRecordPayment`, `guestAccess`, `history` and `emails` |
| `POST /admin/orders/:id/status` | `{ status, version }`; to cancel also `reason` and `confirm: true` | Move the order on |
| `.../payment` | `{ amountKobo, note, confirm: true, version }` | Record that a `delivered` pay-on-delivery order was paid in full |
| `.../restock` | `{ items: [{ variantId, quantity }], note, version }` | Add units of a `returned` order to the stock again. Every item must be listed, with 0 or more and at most what was sent. Once for each order: afterwards 409. |
| `.../dispatch-details` | `{ carrierName, trackingNumber, version }`; `null` clears one before dispatch | Enter or correct them |
| `.../address-correction` | `{ street?, landmark?, city?, phone?, requestedByCustomer: true, withinDeliveryArea: true, reason, version }` | D28 |
| `.../contact-email` | `{ email, reason, version }` | Guest orders only. Ends all access and sends a new link. |
| `.../delivery-arrangements` | Below | D22 |
| `.../notes` | `{ note }` | Internal note. Added, never edited. |
| `.../revoke-access` | `{ reason }` | Guest orders only. Ends every link and browser access. |
| `.../emails` | `{ emailId }` | Send a failed email again |

- **`version`** is the one from the order the administrator is looking at. If the order has changed since, the answer is 409 with `fieldErrors.version`: reload and show it again.
- **Offer only `nextStatuses`.** Anything else is 409. Asking for the status the order already has changes nothing. A prepaid order cannot be confirmed by hand.
- **`returned`** is reached with `.../status` from `shipped`, only for pay on delivery that is not paid, with `reason` and `confirm: true`. It is final. The stock does not change until `.../restock`. `canRestock` says whether that is still to be done.
- **Being delivered does not make an order paid.** `.../payment` does, only from `unpaid` to `paid`, only once `delivered`, and only with exactly the order's total: otherwise 409, with `fieldErrors.amountKobo` for a wrong amount. Repeating it changes nothing. Never for a test order. It cannot be undone.
- `shipped` needs both dispatch details: 409 with `fieldErrors.carrierName` or `trackingNumber`.
- Cancelling a paid order makes its refund due (`refund_due`). Making the refund is Phase 6.

**Revised delivery arrangement:**

```json
{ "type": "redirection", "reason": "Customer moved", "version": 7,
  "newAddress": { "street": "5 Example Road", "landmark": "", "city": "Ibadan", "state": "Oyo" },
  "revisedEstimate": { "minDays": 4, "maxDays": 8 },
  "courierConfirmation": "Who confirmed it, and when",
  "customer": { "answer": "agreed", "contactedAt": "2026-12-27T12:00:00Z", "contactedBy": "phone", "summary": "What the customer said" } }
```

| `type` | Order status | `newAddress` | Answer needed for it to apply |
| --- | --- | --- | --- |
| `redirection` | `shipped` | Required, with `courierConfirmation` | `agreed` |
| `new_attempt` | `shipped` | Not allowed | `agreed` or `informed` |
| `outside_area` | `confirmed`, `processing` | Optional | `agreed`; without a new address also `informed` |
| `estimate` | All three | Not allowed | `agreed` or `informed` |

- With the answer `declined` or `no_answer` it is saved with `decision: "not_applied"`: a record only. Nothing changes and no email is sent.
- Estimates count working days after the order was confirmed, like the original one.
- There is no field for a fee. The record states that it is unchanged and that the shop pays any extra cost.

**For customers,** orders now also have `carrierName`, `trackingNumber` and `deliveryArrangements` (type, new address, estimate, date). Reasons, notes and what staff wrote down are never included.

## Planned (prefix `/api/v1`)

| Area | Endpoints | Consumer |
| --- | --- | --- |
| Payments | `POST /orders/:id/payments`; `POST /webhooks/paystack`; refunds and payment reviews under `/admin` (Phase 6) | checkout, provider |
| Admin | `GET /admin/customers` | None yet |

The approved checkout design is in `checkout-design.md`; section 9 there lists the order and payment statuses.

## Contact

| Endpoint | Notes |
| --- | --- |
| `GET /contact` | `{ available }`: whether the shop has set `CONTACT_EMAIL` |
| `POST /contact` | `{ name, email, orderNumber?, message }`. Passed on by email and not stored. 200 only once the mail server has accepted it, otherwise 503. 3 an hour for each sender, 10 for each IP address, 100 for everyone. |
