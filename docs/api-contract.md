# Veyora API Contract

Health, authentication, profile, catalogue, inventory and cart endpoints are implemented. The rest is the planned contract, derived from what the frontend services actually call.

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
| `GET /health/live` | Process is running |
| `GET /health/ready` | Database is reachable (503 otherwise) |

Under `/api/v1`:

| Endpoint | Access | Result |
| --- | --- | --- |
| `POST /auth/register` | Public | 202, same answer whether or not the email is taken |
| `POST /auth/register/confirm` | Emailed token + password | 201, signed in |
| `POST /auth/login` | Public | 200, signed in |
| `POST /auth/logout` | Public | 200, always |
| `GET /auth/session` | Public | 200, `{ user }` or `{ user: null }` |
| `POST /auth/password-reset` | Public | 202, same answer for any email |
| `POST /auth/password-reset/confirm` | Emailed token | 200, all sessions ended |
| `GET /me`, `PATCH /me` | Signed in | Own profile; name and phone can be changed |
| `GET /admin/session` | Admin | 401 for visitors, 403 for customers |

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
| `PATCH /admin/products/:id` | Change only the fields sent. `stockQty` is refused. SKU and price are accepted only for a product without options, and change its default variant. |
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

**Stock history.** `delta`, `qtyBefore` and `qtyAfter` still mean on hand. New: `reservedDelta`, `reservedBefore`, `reservedAfter`, and the kinds `order_reserved`, `order_released` and `sale`. `actor` is `null` when no administrator was involved, such as an order that expired.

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

## Planned (prefix `/api/v1`)

| Area | Endpoints | Consumer |
| --- | --- | --- |
| Addresses | `GET` and `POST /addresses`; `PATCH` and `DELETE /addresses/:id` | `addressService` |
| Checkout | `GET /delivery-options?state=`; `POST /checkout/quote`; `POST /orders` (requires `Idempotency-Key`) | `checkoutService` |
| Orders | `GET /orders`, `/orders/:id`; `POST /orders/:id/cancel`; guest access under `/orders/access`, guest cancelling through a separate emailed link | `orderService` |
| Payments | `POST /orders/:id/payments`; `POST /webhooks/paystack`; refunds and payment reviews under `/admin` (Phase 6) | checkout, provider |
| Contact | `POST /contact-messages` | `contactService` |
| Admin | `GET /admin/summary`, `/admin/customers`; orders under `/admin/orders`; delivery under `/admin/delivery` | `adminService` |

`POST /orders` accepts contact details, address, delivery option, payment method and note. It does not accept prices, fees or totals. Guests can use it without an account, and no VAT is added to product prices. The approved design is in `checkout-design.md`; section 9 there lists the order and payment statuses.
