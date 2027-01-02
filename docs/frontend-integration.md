# Frontend Integration

**Every page that needs data uses the API.**

| Area | State |
| --- | --- |
| Accounts, catalogue, cart, checkout, orders, guest links, cancelling, saved addresses | Connected |
| Admin: overview, products, categories, inventory, orders, delivery | Connected |
| Contact | Connected. The form appears only if the server has an address for messages (`CONTACT_EMAIL`), and reports success only once the mail server has accepted the message. |
| Admin: customers | **No API.** The mock page was removed from the site; it is in the Git history. |
| Payments, sales figures | Not built (Phase 6) |

Firefox and Chrome were tested; Safari was not. Orders are paid on delivery; a development server can offer test orders instead (`backend/README.md`).

The site must be opened through the backend (`npm run dev`, then http://localhost:4000). Browsing can be previewed without one by setting `authSource` and `shopSource` to `'mock'` in `js/config.js`. Checkout, orders, addresses and the admin pages have no mock. `js/mock/products.mock.js` and `categories.mock.js` are also the sample catalogue of `npm run db:seed`.

## Structure

- `js/core/api-client.js` is the only place that calls `fetch`. It returns `ServiceResult`, sends cookies, turns network failures into `NETWORK_ERROR`, and reports ended sessions with `auth:changed`.
- Pages call the services in `js/services/`, never the API client.
- A failed request is shown as a failure, never as an empty list.

## Still to do

| Where | What |
| --- | --- |
| Contact | Real contact details in `js/config.js`. Then link to the page from the order and product pages. |
| Admin customers | `GET /admin/customers`, then the page |
| Order page | Payment retry and pending state, with Phase 6 |
| Product form | Choosing a picture for one version (`imageId`). The API and product page support it. |

Pages must not add VAT; for the wording, see Delivery below.

## Catalogue and cart

- `catalog.api.js` and `cart.api.js` keep the mocks' method names. A cart item is changed by its `id`, which is the variant.
- The guest cart is merged by `getCart()` when `canMergeGuestCart` is true, so on the first shop page after signing in. What could not be kept is shown as a message.
- Adding sends an `Idempotency-Key`, and is tried once more with the same key if no answer arrives.
- Items that cannot be bought stay visible with the reason, and the cart page then blocks checkout.
- The old cart in `localStorage` is deleted.

## Phase 2 changes

- New routes: `verify-email.html` and `reset-password.html`, using the existing auth styles.
- Registration now ends with "check your email" instead of signing in. In the staging shop under review the API answers `accountReady`, and the page says that registration is complete, with a link to sign in.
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

## Admin pages

- `components/admin-form.js` has the form dialog and list loader that every admin page uses: API errors appear at their fields, a double click sends once, and only the newest answer is shown.
- **Outdated pages.** Orders and delivery send the `version` on the screen. After a 409 on `version`, nothing is saved, and the page shows the current values with an explanation. Stock sends `expectedQty`; after a conflict the dialog shows the current numbers and keeps what was typed.
- **Ended sessions** show a banner with a link to sign in in another tab. The page is not left, so a half-filled form is kept.
- **Orders:** only `nextStatuses` are offered. The payment status is shown and never sent.
- **Products:** options are applied to a table with one row for each combination. A version that is taken out is listed, and its stock mentioned, before saving. An existing product is saved in two requests, details first; if the second fails, the page says so. Products and categories send the `version` on the screen too (migration 0013): the second of two administrators is refused and told to reload.
- **Delivery** follows `delivery-design.md`, section 12.
- The overview is made from the lists of the other pages. It shows no sales, because there are no payments.
