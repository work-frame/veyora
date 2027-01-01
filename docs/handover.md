# Veyora: handover to the client

State on 1 January 2027. **The shop works and can be demonstrated. It is not open to the public yet.** That needs accounts, texts and decisions that only you can supply.

## What you have

| For customers | For you |
| --- | --- |
| Products by category, search, sorting, sizes and colours with their own price and stock | Products, pictures, categories, and what is shown or hidden |
| Cart and checkout, with or without an account | Stock, with a history of every change and its reason |
| Pay on delivery. The full price, with delivery, is shown before ordering. | Orders from acceptance to recorded payment, with a history of who did what |
| Emails about the order, with a link to follow it | Parcels that come back, and putting their goods back in stock |
| Cancelling until you accept the order | Delivery areas, methods, fees and days |
| Account with saved addresses and past orders; password reset | An email for each new order, and messages from the contact page |

Not included: online payment, sales reports, a customer list, discounts.

## Seeing it

`demo.md` has the commands and a 15-minute tour. Everything in it is invented.

## Daily work in the administration

| Task | How |
| --- | --- |
| A new order arrives | **Orders**, open it. Check the address, then *Accept Order*. From then on the customer can no longer cancel. |
| Send it | *Start Preparing*. Under *Dispatch Details* enter the carrier and tracking number, then *Mark as Shipped*. The customer gets an email. |
| It has arrived | *Mark as Delivered*. When the money has reached you, *Record Payment*. The two are separate, so unpaid deliveries stay visible. |
| Refused, or nobody there | To try again: *Revised Arrangement*. To give up: *Parcel Came Back*. When someone has checked the goods, *Add Returned Units to Stock*, once. |
| The customer gave a wrong address | *Correct Address*, before dispatch and within the same area |
| Goods arrive, or are counted | **Inventory**, *Adjust*. Do not change stock any other way. |
| A new product | **Products**, *Add Product*. It is hidden until its status is *Active*. |
| Delivery changes | **Delivery**. Orders already placed keep their fee. |

If two people change the same thing at once, the second is told and nothing is overwritten.

## What we need from you

| # | What | Needed for |
| --- | --- | --- |
| 1 | Delivery areas, and for each the methods, fee and days. Who delivers? | Nobody can order without them |
| 2 | Products: names, descriptions, prices with VAT, stock, and pictures you may use | Opening |
| 3 | Shop's email address, phone number, address and hours | Opening |
| 4 | The email address or addresses for new orders, and the one for contact messages | Otherwise nobody is told, and there is no contact form |
| 5 | Terms of use, privacy policy, and returns and refund policy, checked by a lawyer | Opening. Registration still says "draft terms". |
| 6 | If a parcel is refused: how many attempts, and who bears the cost? The software records what happens and charges nobody. | Opening |
| 7 | How the courier collects (cash, transfer, card), and a highest order value, if you want one | Opening. A limit is not built. |
| 8 | Domain name; accounts for email sending, Vercel, Render and Supabase, in your name. The shop can start without a domain, but emails may then land in spam. | Opening |
| 9 | Does the delivery fee include VAT? How long are orders and customers' details kept? | Your accountant and adviser |

## Before the public opening

1. Your answers above.
2. The separate database for the real shop, and the paid plans on Vercel and Render: `deployment.md`.
3. A full test at the real address, also on real phones and in Safari, and with the real email service.
4. Daily backups of the database and the pictures, and one rehearsed restore.
5. A decision about the risks in `security.md`, "Accepted risk". They were accepted for tests only.

## For the technical team

Setup: `../backend/README.md`. Environment variables: `../backend/.env.example` and `../deploy/render.env.example`, `../deploy/vercel.env.example`. Hosted test database: `staging.md`. What is tested and what is open: `../project.md`.
