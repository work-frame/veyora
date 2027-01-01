# Handover

State on 1 January 2027. **A client demonstration and handover of the software is ready. A public launch is not:** it waits for accounts and decisions that only the owner can supply.

## What was shown to work on 1 January 2027

On the compiled server, a new database with all 13 migrations, the restricted database role and the real method "Pay on delivery". Driven in Chrome at 1280 and 375 px, with a local mail catcher.

| Area | Checked |
| --- | --- |
| Customers | Browsing, pictures, sizes, cart, guest checkout, email link, tracking, registration with confirmation, password reset, order history, cancelling as customer and as guest |
| Administrators | Sign-in, category, product with sizes and an uploaded picture, delivery area, method and fee, an order from acceptance to recorded payment, stock |
| Protection | Visitors and customers cannot use the administration; the total is the server's; stock is exact after one sale and two cancellations |
| Automated | 294 integration, 25 unit, 19 frontend tests, and `deploy/test-release.sh` |

**Not tested:** hosted Supabase, a real email service, a real server, domain or tunnel, Safari, real phones. Firefox was last tested on 31 December.

## Needed from the owner before real customers

| # | What | Why |
| --- | --- | --- |
| 1 | Supabase project for the real shop, email service, server and domain | Staging exists: `staging.md`. For the rest see `deployment.md`. Without email nobody can register or get an order link. |
| 2 | Delivery areas, methods, fees and days (D5b to D5d) | Without them nobody can order. Entered under "Delivery". |
| 3 | Refused parcels (D32) | **Such an order stays "Shipped" for ever and its stock is not returned.** The status must be built after the decision. |
| 4 | Who is told about new orders (D13) | **Nobody is told today.** Someone must look at the order list. |
| 5 | How the courier collects, highest order value (D33) | Risk of unpaid parcels |
| 6 | Contact details, terms, privacy and returns texts (D24) | Registration still says "draft terms". `node deploy/check-launch.mjs` lists what is missing. |
| 7 | Real products, prices, pictures and stock | The samples are fictional. Some sample photos show other brands or do not match well. |

## Setting it up

- On a computer: `backend/README.md`. Demonstration: `demo.md`.
- Environment variables: `backend/.env.example` for development, `deploy/api.env.example` for the server.
- Staging and the real shop: `deployment.md`, staging first.

Demonstration data never goes to the real shop: the real server refuses a database that ever held it.
