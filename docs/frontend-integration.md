# Frontend Integration Plan

**Integrated:** authentication (Phase 2). Every other page still uses mock data.

**API ready to connect:** catalogue, admin products, categories and inventory (Phase 3); cart (Phase 4); delivery areas and options, delivery administration, saved addresses, quotes, orders, guest order links and admin orders (Phase 5). No order can be placed until a payment method is approved, and opening or changing an order needs migration 0011, which is not applied yet. **No API yet:** payments, contact, admin customers and dashboard.

The site must now be opened through the backend (`npm run dev`, then http://localhost:4000). To preview it without one, set `authSource: 'mock'` in `js/config.js`.

## Current structure

Pages and components call eight service modules. Only those services use the mock store (one exception below), so each service can be switched to the API separately.

| Service | Mock state | Used by |
| --- | --- | --- |
| `auth` (**now API**) | customers, session | header, admin shell, login, register, account, orders, checkout |
| `catalog` | products, categories | header, footer, home, shop, product, about, design-system |
| `cart` | separate `localStorage` cart; products | header, product card, product, cart, checkout |
| `address` | addresses | account, checkout |
| `checkout` | orders, stock, cart | checkout |
| `order` | orders | orders, order, account |
| `contact` | contact messages | contact |
| `admin` | everything | all eight admin pages |

Exception: `admin/product-form.page.js` and `admin/categories.page.js` import `slugify` from the mock store. Move it to `js/core/` first.

## Method

1. `js/core/api-client.js` (done) is the only place that calls `fetch`. It returns `ServiceResult`, sends cookies, turns network failures into `NETWORK_ERROR`, and reports expired sessions.
2. Give each service its own setting. `authSource` is the first; `dataSource` still covers the rest.
3. Switch one service at a time, keeping its method names. Keep the mock until the real version passes its tests.

**Temporary bridge:** `js/services/auth.api.js` copies the signed-in user's profile (no credential) into the mock session, so the mock address book and orders still work. Remove it when addresses, checkout and orders use the API.

Order: auth (done), catalogue, product detail, cart, checkout, orders, account and addresses, admin products, admin inventory, admin orders.

Mock data is shared between services, so switching only some of them can mix sources: a mock cart cannot find real product IDs, for example. Switch catalogue and cart together in any environment people use, and do the same for checkout and orders.

## Page changes that integration needs

| Where | Problem | Change |
| --- | --- | --- |
| Most list pages, cart, checkout (account and orders sign-in check done) | A failed request looks like "no orders" or "your cart is empty" | Show the existing error state |
| Admin product delete and status buttons | The result is ignored, so failure shows a success message | Check the result |
| Admin orders, customers, inventory | Load every record | Use the existing pagination component; take inventory counts from the API |
| Admin order | Offers every status and payment status | Offer only permitted next statuses. Payment status is never chosen by hand. |
| Product form | Images are embedded as `data:` URLs | Upload the file to `POST /admin/images`, then save its `storageKey` |
| Shop filters | The API refuses empty numeric filters | Leave out filters that are not set |
| Product form | Sends stock with every save | Send opening stock only when creating; afterwards use a stock adjustment. The API refuses `stockQty` on edit. |
| Product form, product page | No way to define or choose sizes and colours | Add an option editor and an option picker in the existing style |
| Product cards, product page | One price per product | Show "From" when `priceVaries`. "Add to cart" on a card must open the product when it has `options`. |
| Cart service | Stores product IDs in `localStorage` | Call the cart API with variant IDs. `addItem(productId)` becomes `addItem(variantId)`; for a product without options that is `variants[0].id`. Discard the old local cart: its IDs do not exist in the database. |
| Cart service | `updateQuantity` with 0 removes the item | The API refuses 0; call remove |
| Cart service | `syncGuestCartOnLogin()` does nothing and is not called | Call `POST /cart/merge` after login and registration, and when `canMergeGuestCart` is true. Show `adjustments`. |
| Cart, mini-cart, checkout | Discontinued items vanish silently | Show items whose `status` is `unavailable` with only a remove button; their prices are `null` |
| Cart, mini-cart, checkout | Do not show the chosen size or colour | Show `options` under the name |
| Cart remove and clear buttons | The result is ignored, so failure shows a success message | Check the result |
| Add to cart buttons | Can be clicked twice | Disable while sending, and send an `Idempotency-Key` |
| Admin inventory | One row per product; subtracting too much stops at 0 | One row per variant. Send `expectedQty` with `set`, and show the 409 message. |
| Admin product delete | Always says "deleted" | Read `outcome`: it may have been archived |
| Order page | No payment retry or pending state | Add it in the existing style, with Phase 6 |
| Several pages | Text says "preview", "mock" or "Supabase" | Update once each feature is real |

`resolveAssetUrl()` needs no change: the API returns full image addresses.

Checkout and order pages have their own list in `checkout-design.md`, section 21. Pages must not add VAT; for the wording, see Delivery below.

## Phase 2 changes

- New routes, for 23 in total: `verify-email.html` and `reset-password.html`, using the existing auth styles.
- Registration now ends with "check your email" instead of signing in.
- Admin pages stay hidden until the server confirms an admin. Visitors go to the login page and return afterwards.
- Failed sign-outs and failed session checks are now shown as errors.
- `sanitizeRedirect()` accepted addresses such as `/\evil.example`, which leave the site. Fixed.
- Demo-account notices were removed from the login, register, account and orders pages.

## Delivery

- The checkout page must ask for a state, then an area, then a method, and show only what `GET /delivery-areas` and `GET /delivery-options` return, including nothing. Its present methods and fees are invented.
- Say "**Product** prices include VAT", not "Prices include VAT": whether delivery fees include it is open (D15).
- "Nationwide delivery" and "Easy returns policy" must match what is really offered, or be changed.

## Guest orders

- `order.html#token=...`: send the token to `POST /orders/access`, remove it from the address bar, then show the order. The page now knows only `?id=`.
- **New page, `cancel-order.html#token=...`**: show the result of `POST /orders/cancel-check`, and cancel only when the guest presses a button. Order emails already link to it, so it must exist before real orders.
- A form for a lost link: order number and email.
- Show "Cancel" only if `canCancel` is true. For a guest it calls `cancel-request` and says that an email is on its way.

## Orders for administrators

- `admin/order.html` must stop offering every status and the payment status. Offer only `nextStatuses`, ask for a reason and confirmation to cancel, and send `version`.
- New on that page: dispatch details, address and email correction, revised arrangement, notes as a list, history, emails with "Send again", and "End guest access".
- On 409 with `fieldErrors.version`, reload the order and say that it was changed.
- `admin/orders.html`: `GET /admin/orders` is paged. Add filters for failed emails and refunds due.
- Customer order page: show carrier, tracking number and `deliveryArrangements` beside the original terms.
