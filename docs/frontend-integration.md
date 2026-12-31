# Frontend Integration Plan

**Integrated:** every customer page except the contact form: authentication, catalogue, cart, checkout, orders, guest links, cancelling and saved addresses. The data of all admin pages is still mock. **The contact form has no backend:** its messages stay in the visitor's browser and reach nobody. Only Firefox was tested; Chrome and Safari were not.

**API ready to connect:** admin products, categories and inventory (Phase 3); delivery administration and admin orders (Phase 5). No real order can be placed until a payment method is approved; in development, test orders can (`backend/README.md`). Pages must show `isTestOrder`. **No API yet:** payments, contact, admin customers and dashboard.

The site must now be opened through the backend (`npm run dev`, then http://localhost:4000). Browsing can be previewed without one by setting `authSource` and `shopSource` to `'mock'` in `js/config.js`. Checkout, orders and addresses have no mock any more.

## Current structure

Pages and components call eight service modules. Only those services use the mock store (two exceptions below), so each service can be switched to the API separately.

| Service | State in the mock | Used by |
| --- | --- | --- |
| `auth` (**now API**) | customers, session | header, admin shell, login, register, account, orders, checkout |
| `catalog` (**now API**) | products, categories | header, footer, home, shop, product, about, design-system |
| `cart` (**now API**) | separate `localStorage` cart; products | header, product card, product, cart, checkout |
| `address` (**now API, no mock**) | | account, checkout |
| `checkout` (**now API, no mock**) | | checkout |
| `order` (**now API, no mock**) | | orders, order, cancel-order, account |
| `contact` | contact messages | contact |
| `admin` | everything | all eight admin pages |

Exceptions: `admin/product-form.page.js` and `admin/categories.page.js` import `slugify` from the mock store. Move it to `js/core/` first.

## Method

1. `js/core/api-client.js` (done) is the only place that calls `fetch`. It returns `ServiceResult`, sends cookies, turns network failures into `NETWORK_ERROR`, and reports expired sessions.
2. Give each service its own setting. `authSource` covers accounts, `shopSource` the catalogue and cart together; `dataSource` still covers the rest.
3. Switch one service at a time, keeping its method names. Keep the mock until the real version passes its tests.

Order: auth, catalogue, product detail, cart, checkout, orders, account and addresses (all done), admin products, admin inventory, admin orders.

Mock data is shared between services, so switching only some of them can mix sources: a mock cart cannot find real product IDs, for example. That is why catalogue and cart have one setting.

## Page changes that integration needs

| Where | Problem | Change |
| --- | --- | --- |
| Admin lists | A failed request looks like an empty list | Show the existing error state |
| Admin product delete and status buttons | The result is ignored, so failure shows a success message | Check the result |
| Admin orders, customers, inventory | Load every record | Use the existing pagination component; take inventory counts from the API |
| Admin order | Offers every status and payment status | Offer only permitted next statuses. Payment status is never chosen by hand. |
| Product form | Images are embedded as `data:` URLs | Upload the file to `POST /admin/images`, then save its `storageKey` |
| Product form | Sends stock with every save | Send opening stock only when creating; afterwards use a stock adjustment. The API refuses `stockQty` on edit. |
| Product form, product page | No way to define or choose sizes and colours | Add an option editor in the existing style (the product page has its picker) |
| Admin inventory | One row per product; subtracting too much stops at 0 | One row per variant. Send `expectedQty` with `set`, and show the 409 message. |
| Admin product delete | Always says "deleted" | Read `outcome`: it may have been archived |
| Order page | No payment retry or pending state | Add it in the existing style, with Phase 6 |
| Several pages | Text says "preview", "mock" or "Supabase" | Update once each feature is real |

`resolveAssetUrl()` needs no change: the API returns full image addresses.

Pages must not add VAT; for the wording, see Delivery below.

## Catalogue and cart

- `catalog.api.js` and `cart.api.js` keep the mocks' method names. A cart item is changed by its `id`, which is the variant.
- The guest cart is merged by `getCart()` when `canMergeGuestCart` is true, so on the first shop page after signing in. What could not be kept is shown as a message.
- Adding sends an `Idempotency-Key`, and is tried once more with the same key if no answer arrives.
- Items that cannot be bought stay visible with the reason, and the cart page then blocks checkout.
- The old cart in `localStorage` is deleted.

## Phase 2 changes

- New routes, for 23 in total: `verify-email.html` and `reset-password.html`, using the existing auth styles.
- Registration now ends with "check your email" instead of signing in.
- Admin pages stay hidden until the server confirms an admin. Visitors go to the login page and return afterwards.
- Failed sign-outs and failed session checks are now shown as errors.
- `sanitizeRedirect()` accepted addresses such as `/\evil.example`, which leave the site. Fixed.
- Demo-account notices were removed from the login, register, account and orders pages.

## Delivery

- Say "**Product** prices include VAT", not "Prices include VAT": whether delivery fees include it is open (D15).
- Delivery areas and returns are not decided. The pages no longer promise "Nationwide delivery" or "Easy returns", and must not until they are.

## Checkout and customer orders

- Everything about cost comes from `POST /checkout/quote`. The page asks for state, area and method, and offers only what the API returns. A named area is never chosen for the customer.
- If price, fee or stock changed, the order is refused, the page shows the new quote, and the customer must press the button again.
- The same order keeps its `Idempotency-Key` until it changes, so a lost answer or a second click never places it twice.
- If the session ends during checkout, no order is placed and the page asks to sign in again.
- `order.html` opens an order by `?id=`, or by `#token=` from a guest's email. The token is removed from the address bar and sent only in the body.
- Opening an emailed link ends the access of browsers that opened the order before, by design of the API.
- A customer cancels on the order page. A guest gets an email and confirms on `cancel-order.html`, which changes nothing until the button is pressed.
- The page knows a guest's view by the hidden characters in the email address, because the API has no field for it.
- `orders.html` and `order.html` have the form for a lost guest link.

## Orders for administrators

- `admin/order.html` must stop offering every status and the payment status. Offer only `nextStatuses`, ask for a reason and confirmation to cancel, and send `version`.
- New on that page: dispatch details, address and email correction, revised arrangement, notes as a list, history, emails with "Send again", and "End guest access".
- On 409 with `fieldErrors.version`, reload the order and say that it was changed.
- `admin/orders.html`: `GET /admin/orders` is paged. Add filters for failed emails and refunds due.
