# Checkout and Orders: Design (Phase 5)

**Status: revision 4, approved by the owner on 2026-12-27.** Implemented so far: the lock order (section 22), stock and reservations (sections 8 and 9), saved addresses, quotes and placing orders (sections 6 and 7), cancelling, expiry, guest access (section 14) and order emails (section 13), except those listed in `backend-architecture.md` under Order emails. Order handling for administrators (section 11) is built too. Progress is tracked in `project.md`.

**Changed since by the owner (2026-12-27):** delivery follows `delivery-design.md`. Where the two differ, that document applies: one fee per **area** and method instead of per state (D20 replaces D5a), terms versions in the quote (D27), address corrections and revised arrangements (D22, D28), and delivery rows locked last (D31).

It contains no delivery price, carrier, delivery time or express option, because none has been approved. Section 17 lists what is still open, and section 20 the remaining risks.

## 1. Summary

- Checkout has two steps: a **quote** shows the exact cost, then the customer **places the order** for that quote. If anything has changed in between, the order is refused and the new cost is shown.
- Placing an order **reserves** its stock: available falls, physical stock does not. The reservation ends once: by dispatch, or by release. Stock of a paid order is released only when its refund is confirmed.
- An order, its reservations, its history and its emails are saved in one transaction, or not at all.
- Delivery fees come from a table that administrators edit. It starts without fees, and a state without one cannot be ordered to.
- Guests view their orders through a private link sent by email. Cancelling needs a second, single-use link.
- Pay on delivery is approved and built (owner, 2026-12-31). Online payments stay switched off until they are built (Phase 6).

## 2. Approved decisions

| # | Decision (owner, 2026-12-27) |
| --- | --- |
| D4 | Guests can order without an account |
| D5a | Version 1 charges one flat fee per state and delivery method. **Replaced by D20: per area and method.** |
| D5e | Orders store a carrier name and tracking number, both optional until dispatch |
| D5f | No free-delivery threshold in version 1 |
| D8 | Product prices include VAT. Checkout never adds it. |
| D12 | Customers can cancel their own unpaid orders |
| D14 | Guest order links expire after 30 days. A replacement can be requested through the order's email address. |
| | Physical, reserved and available stock are separate quantities. Counts never release reserved stock. |
| | A guest link shows an order. Cancelling is a separate, confirmed and audited action. |
| | A late payment is verified with the provider and never confirms an order that cannot be fulfilled |
| | A paid order never returns stock by accident, and a refunded one does not keep it. A refunded payment can never reinstate an order. |

## 3. Checkout flows

| Step | Guest | Signed in |
| --- | --- | --- |
| Cart | From the guest cookie | From the account. A waiting guest cart is merged first. |
| Contact | Types name, email and phone | Name and phone filled in and editable. The email is the account's confirmed one and cannot be changed here. |
| Address | Types it | Types it, or fills the form from a saved address |
| Delivery, quote, placing the order | Same for both | Same for both |
| The order | Has no account | Belongs to the account |
| Afterwards | This browser can open it for 24 hours; the emailed link works for 30 days | Appears in order history |

```
cart -> POST /checkout/quote -> customer confirms -> POST /orders -> order page
              ^                                          |
              '------- something changed: new quote -----'
```

- An order is never attached to an account because the email matches. Anyone can type someone else's email.
- If a session expires during checkout, the order is refused rather than quietly placed as a guest.

## 4. Customer details and addresses

The fields are those already on the checkout page.

| Field | Rule |
| --- | --- |
| Full name | 2 to 120 characters |
| Email | Same rule as registration |
| Phone | Nigerian mobile number, same rule as registration |
| Street | 5 to 200 characters |
| Landmark | Optional, up to 200 |
| City, town or LGA | 2 to 100 |
| State | One of the 36 states or FCT, as listed in `js/config.js` |
| Delivery note | Optional, up to 500 |

- The order keeps its **own copy** of the contact details and address. Later edits to a profile or saved address do not change past orders.
- Saved addresses are built in this phase, because checkout uses them. Up to 20 per customer, one default, and each customer can reach only their own.
- The form has one name and phone for both buyer and recipient. Sending gifts to someone else would need two more fields and is not included.

## 5. Delivery

> Superseded in part by `delivery-design.md`, sections 3, 10 and 11.

### Choosing the fee

One flat fee per order, found by **state and delivery method**. The browser sends only those two; the server finds the fee.

- A method is offered only if the state, the method and the fee for that pair are all active.
- If nothing is offered: "We do not deliver to this state yet", and the order cannot be placed.
- There is no weight, size, area or order-value rule in version 1.
- An empty fee is never treated as free. A fee of 0 must be entered deliberately.

### Configuration

| Table | Contents |
| --- | --- |
| `delivery_states` | The 37 names, each active or not. Created with all of them **inactive**. |
| `delivery_methods` | Name, description, order in the list, active or not. Created **empty**. |
| `delivery_rates` | Method, state, fee in kobo, shortest and longest delivery days, active or not. One row per pair. Created **empty**. |
| `delivery_changes` | History of every change to the three tables above |

- Several states can be updated in one request; either all are saved or none.
- If two administrators edit the same row, the second is told it has changed instead of overwriting it.

### Changes can be audited

- Every change is saved together with a `delivery_changes` row: what changed, old and new values, administrator and time.
- History rows cannot be edited, deleted or truncated. Database triggers enforce this, as they do for stock history.
- Only the delivery service writes these tables, and a test compares each current value with its latest history row.

### Existing orders are not affected

- Each order **copies** the method name, state, fee and delivery days at the moment it is placed. Order pages, emails and totals read only that copy.
- The order also keeps a link to the method, for reports only. Methods, states and fees are deactivated, never deleted, and the database refuses deletion of anything an order points to.
- Paying, cancelling, dispatching and delivering an existing order never look at the current configuration. Disabling a state or method affects **new** orders only.
- A database trigger refuses changes to an order's prices, fee, total and delivery copy after it is placed.

The admin page for delivery (D17) was built in Phase 8.

## 6. Quote

`POST /checkout/quote` receives the state and, once chosen, the delivery method. It returns:

- each item with its current price and line total
- subtotal, delivery fee and total
- the delivery options for the state
- `problems`: every item that cannot be bought, and why
- `quoteId`: a fingerprint of the cart's owner, items, quantities, prices, delivery method and fee

A quote changes nothing and **reserves nothing**. It is not stored: the server calculates the fingerprint again when the order is placed and compares. A forged one can only fail to match.

## 7. Placing an order

`POST /orders` receives contact details, address, delivery method, payment method, note and `quoteId`, with an `Idempotency-Key` header. It never accepts prices, fees, names or totals.

Checks before the transaction: request format, limits (section 15), and that the payment method is switched on.

One transaction then does the following:

1. Lock the cart. Every cart change takes the same lock, so the cart cannot change during checkout.
2. Look for an earlier order with this key from the same customer, even if the cart no longer exists. If there is one, return it and stop.
3. Refuse if the cart is empty.
4. Lock the products (shared), then the variants, always in ID order.
5. Check that every item is on sale and that enough is **available**. If any is not, refuse the whole order and list **all** the problems. Never create part of an order.
6. Read the delivery fee, calculate the totals and compare with `quoteId`. If it differs, refuse.
7. Create the order and its items, copying name, SKU, options, image and price.
8. Reserve the stock (section 8).
9. Record the first history event and the email to be sent.
10. Empty the cart.

Only after it is saved does the server send email and, from Phase 6, contact the payment provider.

**Totals:** `total = subtotal + delivery fee`. The database checks that they add up. There is no VAT line or calculation; pages can say "Product prices include VAT" (whether delivery fees do is open, D15).

**Order numbers** look like `VYR-2612-7K3QF9`: year, month and six random characters without look-alikes. They are easy to read aloud and do not reveal how many orders you receive.

## 8. Stock

### Three quantities, one meaning each

| Quantity | Meaning | Stored as |
| --- | --- | --- |
| **on hand** | Physical units in the shop's possession | `on_hand_qty` |
| **reserved** | On-hand units promised to orders that have not been dispatched | `reserved_qty` |
| **available** | `on hand - reserved`: what can still be sold | `available_qty`, calculated by the database; it cannot be written |

The database guarantees `0 <= reserved <= on hand`, so available can never be negative.

**What `stock_qty` means.** Today nothing is reserved, so it is both the physical and the available quantity. Phase 5 makes it the **physical** one and renames it to `on_hand_qty`. The rename is deliberate: any query that is missed fails at once in the tests, instead of quietly selling reserved units. Existing values are correct as they are, and `reserved_qty` starts at 0.

**One addition to the owner's definition, approved with this revision.** The owner defined reserved as units held for *unpaid* orders. Units that are **paid but not yet dispatched** must be reserved too: they are still on the shelf, but they are sold. If they were left out, paying for an order would put its units back on sale. Reserved is therefore the sum of two parts, which the inventory report shows separately:

- `reservedUnpaid`: held for unpaid orders (the owner's definition)
- `reservedToDispatch`: paid or accepted and waiting to be sent, or waiting for a refund to finish

### Who uses which quantity

| Module | Uses | Change in Phase 5 |
| --- | --- | --- |
| Catalogue: product pages, stock filters | available | Reads `available_qty`. The API field `stockQty` keeps its name and always means **available**, so the storefront contract is unchanged. |
| Cart: limits, item status, merging | available | Reads `available_qty` |
| Orders | available, to decide; reserved, to hold | New |
| Inventory report | all three | `stockQty` (available), `onHandQty`, `reservedUnpaid`, `reservedToDispatch`. Low and out of stock are judged by available. |
| Stock adjustments and opening stock | on hand | See below |

### What each event does

`stock_reservations` has one row for each order item. Its states and rules are in section 9. For every variant, reserved is the sum of its `held` and `committed` reservations.

Example: 10 on hand, and an order for 3.

| Event | Movement kind | On hand | Reserved | Available |
| --- | --- | --- | --- | --- |
| Start | | 10 | 0 | 10 |
| Order placed | `order_reserved` | 10 | **3** | **7** |
| Paid | none: no quantity changes. Recorded in the order's history. | 10 | 3 | 7 |
| Dispatched | `sale` | **7** | **0** | 7 |
| *or instead:* cancelled or expired before payment, or refunded | `order_released` | 10 | **0** | **10** |

### Stock history stays append-only

- `inventory_movements` gains `reserved_delta`, `reserved_before`, `reserved_after` and `reservation_id`. For existing rows these are 0, 0, 0 and empty, which is true: nothing was reserved then.
- The existing columns `delta`, `qty_before` and `qty_after` keep their meaning: **on hand**. No existing row is rewritten, and the triggers that refuse UPDATE, DELETE and TRUNCATE stay in place throughout.
- The present rule `delta <> 0` cannot hold for a reservation, which moves nothing physically. It is replaced by one strict rule for each kind:

| Kind | On hand | Reserved | Reservation | Administrator |
| --- | --- | --- | --- | --- |
| `initial`, `addition`, `reduction`, `correction` | changes | unchanged | none | required |
| `order_reserved` | unchanged | rises | required | optional |
| `order_released` | unchanged | falls | required | optional |
| `sale` | falls | falls by the same amount | required | the administrator who dispatched it |

- Adding up all movements of a variant gives its current on-hand and reserved quantities. The database checks this whenever a transaction is saved, and the tests check it again.

### Counting and adjusting

Every adjustment changes **on hand only**. None can change reserved.

| Adjustment | Effect | Refused when |
| --- | --- | --- |
| `add` | on hand rises | above the maximum |
| `subtract` | on hand falls | more than is available |
| `set` (a physical count) | on hand becomes the number counted | below reserved, or on hand has changed since the administrator looked |

- With 10 on hand and 3 reserved, counting 9 gives 9 on hand, 3 reserved, 6 available. The administrator counts **everything on the shelf**, including units set aside for orders. The server does the subtraction.
- If fewer are counted than are reserved, some orders cannot be fulfilled. The count is refused, because a count must never decide which customer loses. The administrator cancels an unpaid order, or cancels a paid one and completes its refund (Phase 6), and then counts again. Meanwhile they can set on hand to the reserved number, which stops further sales. The message gives the reserved quantity; listing the orders concerned comes with order handling for administrators.
- Parcels that are packed but not marked as shipped still count as on hand.

This replaces the separate `count` mode in revision 2, which is no longer needed.

### No overselling

1. **Locks.** Orders for the same variant queue. Each checks availability only after the one before has finished, so the last unit goes to one customer.
2. **The database** refuses reserved above on hand, even if the code were wrong.

Checking, reserving, recording the movements and creating the order are one transaction: all of it is saved, or none.

### Exactly once

One release function serves every case. It locks the order and changes its reservations, and units become available **only for rows this step actually changed**. The database refuses a second closing entry for a reservation. All transactions follow the lock order in section 22.

### Expiry can run any number of times

A timer looks for overdue orders every minute and at startup. For each, in its own transaction, it:

1. locks the order, skipping any that something else is working on
2. checks **again** that it is pending, unpaid and overdue, by the database's clock
3. releases the stock, cancels the order with reason `expired`, and records the event and email

Running twice, or in two servers at once, has no further effect. One failing order is logged and tried again; it does not stop the others. While the server is down stock stays reserved, which can lose a sale but never oversells.

### Failed and repeated order requests

| Case | Effect on stock |
| --- | --- |
| Refused, or fails before it is saved | None |
| Saved, but the reply was lost | One reservation. A repeat with the same key returns the same order. |
| Saved, and the customer never returns | Reserved until the deadline, then released |
| Repeated after the order expired | Returns the expired order. It never reserves again. |

An expired or cancelled order does not refill the cart.

## 9. Order, payment and reservation states

This section is the only definition of these states. Other sections and documents refer to it. Payments and refunds are built in Phase 6; Phase 5 builds the states and the database rules, and tests them with simulated payments.

### What each state means

| Reservation | Meaning |
| --- | --- |
| `held` | Set aside for an order that is not paid yet |
| `committed` | Set aside for an order that is paid, or accepted for pay on delivery. Also while a refund is outstanding. |
| `fulfilled` | Dispatched. The units have left. Final. |
| `released` | Available to other customers again. Final. |

| Payment status of an order | Meaning |
| --- | --- |
| `unpaid` | Pay on delivery, payment not recorded yet |
| `pending`, `failed` | Waiting for payment; the last attempt failed and can be repeated until the deadline |
| `paid` | Verified with the provider. For a bank transfer or cash, recorded by an administrator (if offered, D6). |
| `refund_due` | We hold the customer's money for an order that will not be sent |
| `refund_pending` | A refund was requested and its result is not known yet |
| `refunded` | The full amount has been returned. Final. |

### Which combinations are allowed

The database checks this when each transaction is saved. Anything else is refused as a whole.

| Order | Payment | Reservations of all its items |
| --- | --- | --- |
| `pending` | `unpaid`, `pending`, `failed` | `held` |
| `confirmed`, `processing` | `paid`, or `unpaid` for pay on delivery | `committed` |
| `shipped`, `delivered` | the same, or `refunded` | `fulfilled` |
| `returned` | `unpaid` | `fulfilled`. Units that come back are a separate entry in the stock history. |
| `cancelled` | `unpaid`, `pending`, `failed`, `refunded` | `released` |
| `cancelled` | `refund_due`, `refund_pending` | `committed` if it was paid before cancelling; `released` if it had already expired |

So a paid order can never have released stock, and a refunded order that was not sent can never keep its stock.

### Order transitions

| From | To | When |
| --- | --- | --- |
| `pending` | `confirmed` | Payment verified, or pay on delivery accepted by an administrator |
| `confirmed` | `processing` | An administrator starts preparing it |
| `processing` | `shipped` | Dispatched. Carrier name and tracking number are required. |
| `shipped` | `delivered` | An administrator marks it |
| `shipped` | `returned` | Pay on delivery, not paid: an administrator closes a parcel that came back. Final. (Migration 0014) |
| `pending` | `cancelled` | By the customer, an administrator or the deadline |
| `confirmed`, `processing` | `cancelled` | By an administrator. If it is paid, a refund becomes due. |
| `cancelled` | `confirmed` | **Only** when an *expired* order is reinstated (section 10) |

Everything else is refused. Every change is recorded with who made it and when.

### Reservation transitions

| # | Transition | Event | Order status | Payment status |
| --- | --- | --- | --- | --- |
| R1 | new → `held` | Order placed | becomes `pending` | `pending` or `unpaid` |
| R2 | `held` → `committed` | Payment verified, or pay on delivery accepted | `pending` → `confirmed` | `pending` or `failed` → `paid`; or stays `unpaid` |
| R3 | `held` → `released` | Cancelled or expired before payment | `pending` → `cancelled` | `unpaid`, `pending` or `failed` |
| R4 | `committed` → `fulfilled` | Dispatched | `processing` → `shipped` | `paid`; or `unpaid` for pay on delivery |
| R5 | `committed` → `released` | Refund confirmed in full | already `cancelled`; or `confirmed` or `processing` → `cancelled` if the refund was made on the provider's website | → `refunded`, from `refund_pending`; from `refund_due` if paid another way; from `paid` if made on the provider's website |
| R6 | `committed` → `released` | Pay-on-delivery order cancelled before dispatch | `confirmed` or `processing` → `cancelled` | `unpaid` |
| R7 | new → `committed` | Expired order reinstated | `cancelled` (expired) → `confirmed` | `pending`, `failed` or `refund_due` → `paid` |

| # | On hand | Reserved | Available | Stock history | Saved together in one transaction | If repeated |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | same | + | − | `order_reserved` | Order, items, reservations, stock, history, email due, cart emptied | The same `Idempotency-Key` returns the same order |
| R2 | same | same | same | none | Payment result, order, reservations, event, email due | No effect: the payment is already recorded |
| R3 | same | − | + | `order_released` | Order, reservations, stock, history, event, email due | No effect: nothing is `held` |
| R4 | − | − | same | `sale` | Order, reservations, stock, history, event, email due | Returns the order as it is |
| R5 | same | − | + | `order_released` | Refund result, payment, order, reservations, stock, history, event, email due | No effect: the refund is already recorded |
| R6 | same | − | + | `order_released` | Same as R3 | No effect |
| R7 | same | + | − | `order_reserved` | Payment, order, **new** reservations, stock, history, event, email due | No effect: the order is no longer cancelled |

- Every operation locks the order first, then acts only on rows still in the expected state. That is why repeating one is safe.
- Asking the provider and sending email always happen **outside** these transactions.
- An order item may get a new reservation after an earlier one was released (R7), but never has two that are not released.
- Each reservation has exactly one `order_reserved` entry in the stock history. It has one closing entry, `order_released` or `sale`, only once it is final. The database checks this, with the quantity and variant, when a transaction is saved.

### The whole life of an order

| Step | Order | Payment | Reservation | Stock |
| --- | --- | --- | --- | --- |
| Order created | `pending` | `pending` | `held` | Available falls |
| Payment succeeds | `confirmed` | `paid` | `committed` | No change |
| Cancelled after payment | `cancelled` | `refund_due` | stays `committed` | **No change** |
| Refund initiated | `cancelled` | `refund_pending` | stays `committed` | No change |
| Refund not finished | `cancelled` | `refund_pending` | stays `committed` | No change |
| Refund fails | `cancelled` | `refund_due` | stays `committed` | No change |
| Refund succeeds | `cancelled` | `refunded` | `released` | Available rises, in the same transaction |
| *or* dispatched | `shipped` | `paid` | `fulfilled` | On hand and reserved fall |
| Delivered | `delivered` | `paid`; for pay on delivery, `unpaid` until the cash is recorded | `fulfilled` | No change |

**Reserved stock is released in only two cases:** the order was cancelled without having been paid, or its refund is confirmed in full.

### Refunds

1. **Start.** An administrator cancels the paid order, giving a reason. It becomes `cancelled` and `refund_due` and can no longer be dispatched. If dispatch happens first, cancelling is refused.
2. **Send.** One transaction saves the refund with its own unique key and sets `refund_pending`. Only then is the provider asked. If the server stops in between, the saved refund is found and its state checked **before** anything is sent again, so the customer is not refunded twice.
3. **Result.** The provider's notification is only a hint; the server asks for the result. Full amount returned: `refunded`, and R5. Definitely failed: back to `refund_due`, and the shop is alerted. No clear answer: stays `refund_pending` and is checked again.

**So that stock is not held forever:**

- Outstanding refunds stay on the administrators' review list, with their age and the units they hold. The shop is alerted when one takes too long.
- A failed refund can be tried again.
- If the provider cannot complete it, for example because a card was closed, the shop pays the customer another way. An administrator then records it with a reference and a note, which sets `refunded` and releases the stock. This is audited, and refused while a provider refund may still succeed.

**A refund made directly on the provider's website** is found by the regular check. An order not yet dispatched is then cancelled and its stock released (from `paid` straight to `refunded`). A dispatched order changes only its payment status. A partial refund found there goes to review.

Version 1 has no partial refunds. Returned goods after dispatch are not covered: returned units would be added back with an ordinary stock adjustment.

## 10. Payments and late payments (rules for Phase 6)

### Every payment

1. **A notification is only a hint.** The provider's message, the customer returning to the site, and the regular check may each say that something was paid. None is believed: the server asks the provider directly, without holding any locks.
2. **What must match:** the provider reports success; the reference is one we created for this order; amount and currency are exact; test and live payments are not mixed.
3. **One function records the result.** It locks the order, then the payment. If this payment has already been handled, it stops.
4. **Whoever locks the order first wins.** If payment is first, the expiry job sees a paid order and skips it. If expiry is first, the payment is late.
5. **Ask before releasing.** If a payment was started, the expiry job asks the provider first, then locks and checks again. Without a clear answer the stock stays reserved, the check is repeated, and an administrator is alerted if it takes too long.
6. **No new payment starts after the deadline,** and stock is released a little later, so that a payment begun just before can finish (D18).

A verified payment is always saved, whatever happens to the order.

### A payment that arrives after the order expired

The stock has already been released, so the order has no claim to it any more. In one transaction the server locks the order, the payment and the variants, saves the payment, and does exactly one of these:

| Situation | Result |
| --- | --- |
| **Enough is available for every item,** and all are still on sale | Reinstated (R7): new reservations, `confirmed`, `paid`, at the original prices and delivery fee. The customer is told. |
| **Any item is short,** even by one | Nothing is reserved. Stays `cancelled`, becomes `refund_due`, and a review opens. |
| An item was withdrawn from sale | The same: the owner may have had a reason to withdraw it |
| A customer or administrator had cancelled the order | `refund_due`. **Never** reinstated: someone decided against this order. |

In every `refund_due` case the customer is told that the payment arrived, that the order could **not** be completed, and that a refund is being arranged. The order never appears as confirmed.

### Afterwards

| Situation | Can the order be reinstated? |
| --- | --- |
| **Stock arrives later**, while the payment is `refund_due` | Only by an administrator, after the customer agrees. Never automatically. Nothing is set aside meanwhile, so another customer may buy it first. All items must be available, checked under the same locks. The administrator may accept an item that was withdrawn from sale. |
| **Refund pending** | No. It may still succeed, and the customer would get both goods and money. |
| **Refund failed** | Yes, as for `refund_due`, but only after the provider confirms that the refund has finally failed **and** that the full amount is still with us |
| **Refund issued** | **Never.** `refunded` is final. That payment cannot be used again, and the order cannot take a new one. The customer places a new order with a new payment. |

Before any reinstatement by an administrator, the server asks the provider again, because someone may have refunded the payment on the provider's website. Starting a refund and reinstating both lock the order, so only one of them can happen.

### Other payments that need a person

| Situation | Result |
| --- | --- |
| Wrong amount or currency | The payment is saved for refund and a review opens. The order is not paid by it, and continues to wait or expires. |
| A second payment for an order already paid | The order is unaffected. The second payment is refunded after review. |

These refunds belong to the payment, not to the order, so they never touch stock.

I recommend that an administrator approves each refund at first, rather than refunding automatically (D19).

### Removed: "the customer has placed no newer order"

Revision 3 refused to reinstate an order if the customer had placed a newer one. **There is no strong technical reason for it, so it is removed:**

- It protects nothing in the data. Stock, payment and order states are correct with two orders. Each has its own payment and reservations.
- It would be unreliable. For guests it means matching email addresses, which we do not trust elsewhere.
- It could do harm: a customer who paid for two different orders would have one refused.

The only reason for it was convenience: someone who reordered may not want both. They are told by email that the first order was confirmed, and an administrator can cancel and refund it before dispatch.

### Why Phase 5 can be built first

Phase 5 stores the reason for every cancellation, has all payment statuses, and enforces section 9 in the database. Phase 6 adds tables and provider calls without changing any of these meanings.

### Pay on delivery

An administrator accepts the order (R2), prepares and dispatches it (R4) and marks it as delivered. It is still `unpaid`: the courier has the money, not the shop. When the shop has received the full amount, an administrator records it (`unpaid` to `paid`, stock unchanged). Such an order has no deadline and does not expire; until it is accepted, the customer or an administrator can cancel it. Its history is the record of the payment. The table `payments` is for online payments.

## 11. Cancelling and dispatch

The permitted status changes are in section 9. Internal notes are never shown to customers.

### Cancelling

| Who | Which orders | How it is confirmed |
| --- | --- | --- |
| Signed-in customer | Their own, while `pending` and unpaid | A confirmation step on the page. The API refuses the request without `confirm: true`. |
| Guest | The same | Through a separate link sent to the order's email (below) |
| Administrator | Any order before dispatch. If it is paid, this starts a refund (Phase 6). | A confirmation step and a reason |
| The deadline | `pending`, unpaid and overdue | Automatic |

**Guests: seeing an order does not allow cancelling it.** Links get forwarded and shared, so cancelling needs fresh proof that the person controls the email address:

1. On the order page the guest chooses to cancel. The server sends a **cancellation link** to the order's email and changes nothing else.
2. The link works once, for 30 minutes, for that order only. It opens a page showing the order.
3. The order is cancelled only when the guest presses the confirm button. Opening the link does nothing, because email scanners open links too.
4. The server locks the order and checks again that it is still pending and unpaid.

A guest who mistyped their email cannot cancel. The order expires at its deadline, or an administrator cancels it.

**Audit.** `order_events` records each request to cancel and each cancellation: time, reason, and whether it was the customer (with account), a guest by emailed confirmation, an administrator, or the deadline. These rows cannot be changed or deleted.

**Repeats.** Cancelling an order that is already cancelled returns the order as it is: no second event, email or stock change. Once an order is paid, confirmed or dispatched, a customer's request is refused with the reason, and they contact the shop. If a payment was started, its result is checked first (Phase 6).

### Dispatch

Carrier name and tracking number can be added at any time and are **required to mark an order as shipped**. Both are plain text; no carrier is built in. Customers see them on the order and in the "shipped" email. They can be corrected later, and each correction is recorded.

Returns after delivery are not covered.

## 12. Price changes

| When the price changes | What happens |
| --- | --- |
| Item is in the cart | The cart shows the current price and points out the change (built in Phase 4) |
| Price or delivery fee, after the quote | The order is refused with "Prices have changed", and the customer confirms a new quote. This applies to **lower** prices too, so the amount always matches what was shown. |
| After the order is placed | Nothing. The order keeps its prices and fee, including while waiting for payment. |

## 13. Emails

| Email | Sent when | Phase |
| --- | --- | --- |
| Order received | The order is placed. States clearly whether payment is still needed, and by when. | 5 |
| Order cancelled | By an administrator, the customer or the deadline | 5 |
| Order shipped | Status becomes `shipped`; includes carrier and tracking number | 5 |
| Order link, cancellation link | A guest asks for one | 5 |
| New order, to the shop | The order is placed, and `ORDER_ALERT_EMAILS` names somebody (D13) | 5 |
| Order not delivered | Status becomes `returned` | 5 |
| Payment received | Payment is verified and the order confirmed | 6 |
| Payment received but the order cannot be completed | Late payment, to customer and shop (section 10) | 6 |
| Refund started, refund completed | Section 9 | 6 |

- **Emails are not lost.** The transaction saves "this email is due" with the order. The server sends it at once, and a timer retries failures with growing delays. After repeated failures it is marked failed and shown to administrators, who can send it again. This is one PostgreSQL table, not a queue service.
- A crash at the wrong moment can send an email twice. That is better than not at all.
- A failed email never cancels an order.
- Emails contain the order number, items and totals, but not the name, address or note. Guests' emails are not verified, so those fields could be used to send messages to strangers. This is the same rule as for registration emails.

## 14. How guests reach their orders

An order number is not enough: it appears on labels and in messages, and the order page shows an address.

1. **Right after ordering,** the browser gets a random token in an `HttpOnly` cookie and can view that order for 24 hours. The time is short in case the device is shared.
2. **Later,** the guest opens the link in the email. Its random 256-bit token follows `#`, so it does not reach server logs. The page exchanges it for the same kind of cookie and removes it from the address bar.
3. **If the link is lost or expired,** the guest enters the order number and email. If they match, a new link goes to **that email**. The answer is the same either way, so nobody can use it to discover orders.

### Three kinds of access, never interchangeable

| Kind | Allows | Lasts | Uses |
| --- | --- | --- | --- |
| View link (email) | Opening the order page | 30 days from sending | Many |
| View cookie (browser) | **Viewing**, and asking for a cancellation link | 24 hours | Many |
| Cancellation link (email) | Cancelling that one order, after pressing confirm | 30 minutes | Once |

Each token is stored as a hash, with its order and its kind. A token of one kind is refused everywhere else.

### Rotation: how old links stop working

- Every order email contains a **new** link with its own 30 days. Tokens are never extended.
- When a newer link is **first opened**, all older links and view cookies for that order stop working. This happens on opening, not on sending, so an email that never arrives, or a stranger requesting replacements, cannot lock the guest out.
- Asking for a new cancellation link ends the previous one at once.

### Invalidation

| Event | What stops working |
| --- | --- |
| Time runs out | That token |
| A newer link is first opened | Older view links and view cookies |
| The order is cancelled, paid or confirmed | Cancellation links |
| An administrator corrects the order's email | Everything. A new link goes to the corrected address, and the correction is recorded. |
| An administrator ends access (for example, a forwarded link) | Everything. The guest can request a new link. |

Expired tokens are ignored at once and deleted by the hourly clean-up.

### Rate limits

They use the existing `rate_limits` table.

| Action | Limit |
| --- | --- |
| Opening a link that does not work | 30 in 15 minutes per address |
| Asking for a replacement link | 3 an hour per order, 10 an hour per address |
| Asking for a cancellation link | 3 an hour per order, 10 an hour per address |
| Confirming a cancellation | 10 in 15 minutes per address |

The limit per order also stops someone from filling a customer's inbox. When it is reached for an order, the public form still gives its usual answer and simply sends nothing. Guessing a 256-bit token is not realistic; the limits protect the server and the inbox.

### Privacy

- Whoever holds a working link can **see** the order. The guest view hides most of the phone number and email.
- Someone else's order and a non-existent one give the same 404.
- Moving a guest order into an account later is not included.

## 15. Security and abuse

| Risk | Protection |
| --- | --- |
| Changed prices, fees or totals | Never accepted; unknown fields are refused |
| Reading or cancelling another customer's order | Every query is limited to the session's user or the order cookie |
| A copied `Idempotency-Key` | Keys count only together with the customer who used them |
| Fake orders that hold stock | Limits: 20 orders an hour per address; 5 an hour and 3 unpaid at a time for each account or guest email |
| Cancelling with a forwarded link | A view link cannot cancel; that needs a separate single-use link |
| Guessing links, or filling an inbox | Rate limits in section 14 |
| Personal data | Kept out of logs. How long to keep it: D16. |

Determined people can still hold stock by using many addresses. Short payment deadlines limit the damage.

## 16. When something fails

| Failure | Result |
| --- | --- |
| Item sold out or withdrawn | Refused, with every problem listed. Cart unchanged. |
| Two customers want the last item | The first gets it. The second is told it is out of stock. |
| Price, fee or cart changed | Refused; the page shows a new quote |
| State or method no longer offered | Refused; the page shows the current options |
| Any error inside the transaction, or the server stops | Everything is undone: no order, reservation or email, and the cart is intact |
| Double click, or two tabs | The cart lock makes them queue. The same key returns the same order; a different one finds an empty cart. |
| Reply lost | The same key returns the same order, and gives a guest access again |
| Same key with different details | Refused |
| Database busy | Gives up after about 5 seconds with "Please try again". Safe to repeat. |
| Customer cancels as the order expires | One of them does it; the other finds it done. Stock returns once. |
| Customer cancels as the payment arrives (Phase 6) | Whichever locks the order first decides. If cancelling was first, the payment goes to review for refund. |
| Deadlock | Tried again once, then "Please try again" |
| Email service down | Order stands; the email is retried |
| Payment provider down (Phase 6) | Order stands and stock stays reserved until the result is known |

## 17. Decisions still open

**None of these blocks building Phase 5.**

| # | Question | Recommendation | Needed |
| --- | --- | --- | --- |
| D5b | Which states do you deliver to? | None: depends on your agreements | Launch |
| D5c | Which delivery methods? Is express real, and where? | None | Launch |
| D5d | The fee and delivery days for each state and method | None | Launch |
| D5g | Which carriers will you use? | None. Not needed by the software: the name is typed per order. | Launch |
| D7 | Which email service? | Any SMTP provider with TLS | Launch |
| D13 | Which address receives new-order emails? | | Launch |
| D15 | Does the delivery fee include VAT, and must receipts show the VAT amount? | Ask your accountant. Until then the fee entered is the full amount charged. | Launch |
| D16 | How long are orders and guest details kept? | Ask your adviser; Nigerian data-protection and tax rules apply | Launch |
| D17 | Add an admin page for delivery, in the existing style? | Yes | Phase 8 |
| D6 | Payment provider and methods | Paystack, test mode first | Phase 6 |
| D11 | How long may an order stay unpaid? | 1 hour online, 24 hours bank transfer. Phase 5 builds the setting and assumes no value. | Phase 6 |
| D18 | How long to wait after the deadline before releasing stock? | Choose it once the provider is known | Phase 6 |
| D19 | Are refunds approved by an administrator, or automatic? And after how long should an unfinished one raise an alert? | By an administrator at first; choose the time once the provider's normal duration is known | Phase 6 |

## 18. What Phase 5 builds

All of it is built. The email to the shop (D13) followed on 2027-01-01, with migration 0014. The migrations became 0006 to 0011, which are applied to the local development database. The later 0012 and 0013 are not part of Phase 5; they are applied there too, since 2027-01-01.

**Migrations,** split by checkpoint with the owner's approval. `0006_stock_reservations` holds the stock changes in section 8, `stock_reservations`, and the parts of `orders` and `order_items` that reservations need. Later ones add the rest: `addresses`, `delivery_states`, `delivery_methods`, `delivery_rates`, `delivery_changes`, the remaining columns of `orders` and `order_items`, `order_events`, `order_access`, `order_emails`. Payment and review tables wait for Phase 6.

| Endpoint | Who |
| --- | --- |
| `GET /delivery-areas`, `GET /delivery-options?areaId=` | Anyone |
| `POST /checkout/quote`, `POST /orders` | Guest or customer |
| `GET /orders` | Signed-in customer |
| `GET /orders/:id` | The order's customer, or a guest with a view cookie |
| `POST /orders/:id/cancel` with `confirm: true` | The order's signed-in customer only |
| `POST /orders/:id/cancel-request` | Guest with a view cookie: sends the cancellation link |
| `POST /orders/cancel-check` | Guest: shows what the link is about, without using it up (added while building) |
| `POST /orders/cancel-confirm` | Guest: cancels, with the token from that link |
| `POST /orders/access`, `POST /orders/access/request` | Guest: open a link; ask for a new one |
| `GET`, `POST /addresses`; `PATCH`, `DELETE /addresses/:id` | Signed-in customer |
| `GET /admin/orders`, `GET /admin/orders/:id` | Admin |
| `POST /admin/orders/:id/status`, `/dispatch-details`, `/address-correction`, `/contact-email`, `/delivery-arrangements`, `/notes`, `/emails`, `/revoke-access` | Admin |
| `GET /admin/delivery`, `PUT /admin/delivery/states`, `PUT /admin/delivery/rates`, `POST /admin/delivery/areas`, `PATCH /admin/delivery/areas/:id`, `POST /admin/delivery/methods`, `PATCH /admin/delivery/methods/:id`, `GET /admin/delivery/changes` | Admin |
| `GET /admin/inventory`, its movements and stock adjustments: the changes in section 8 | Admin |

**Order of work:** the two deadlock fixes and the stock model, until all Phase 1 to 4 tests pass again; delivery; addresses; quote, orders and reservations; cancelling and expiry; guest access; emails; admin order handling. Each part is tested before the next.

**Tests on real PostgreSQL would include:**

- Reservation: many buyers for the last unit; orders for the same items in opposite order; a failure forced at every step, checking that nothing is left behind.
- Exactly once: cancel, expire and cancel again at the same moment; several expiry jobs at once; an expiry job stopped halfway; direct SQL attempts to release twice or to release a paid order.
- Paid orders: payment (simulated) racing with expiry and with cancelling, in both orders.
- Always true, checked after every test file: on hand and reserved equal the sums of their movements; reserved equals the sum of held and committed reservations.
- Counting stock while orders are placed, cancelled and dispatched; counts below reserved.
- The movement history shows system changes.
- Guest links: a view link or cookie cannot cancel; opening a cancellation link changes nothing; used, expired, replaced and wrong-order links; rotation on first opening; each limit.
- Every row of the tables in section 9, and every combination that must be refused.
- Late payments and refunds (simulated): everything available, one item short, withdrawn item, stock arriving later, refund pending, failed and completed, cancelled by customer, repeated notification; a refund and a reinstatement started at the same moment. Provider checks are tested in Phase 6.
- The deadlock cases in section 22, using the real functions.
- Delivery: old orders unchanged after fees change and after states and methods are disabled; every change in the history.
- Quote changes, repeated requests, guests trying each other's orders, expired and guessed links, email failure and retry.

As in earlier phases, each protection would then be broken on purpose to prove that a test notices.

**Not included:** payments, refunds, returns, discounts, free-delivery thresholds, SMS, carrier integrations, and any frontend change.

## 19. Check against the Phase 1 to 4 code

Checked on 2026-12-27 by reading the code and constraints. The stock rules and locks were also tried as plain SQL in a temporary database with the real migrations, which was then deleted. That tested the database rules, **not** any order code, which did not exist at the time. The scripts for the stock and state trials are not kept in the project; Phase 5 turns them into permanent tests. The lock test is in section 22.

### What already fits

| Existing part | Result |
| --- | --- |
| `changeStock()` is the only code that writes stock | Stays so. It gains reserved changes and an optional administrator. |
| Movement times use the clock after locking | History of reservations will be in the right order |
| Products with stock history are archived, never deleted | Anything ordered has history, so an order's product cannot disappear |
| Cart owner comes only from session or cookie | Checkout uses the same rule |
| Replacing variants and deleting a product lock the product, then variants by ID | Same order as checkout. `update()` does not; see below. |
| Carts can be removed by merging or expiry | A repeated order request is recognised by the order itself, so it works even if the cart is gone |

### What Phase 5 must change in existing code

| Part | Change | Why |
| --- | --- | --- |
| Column `stock_qty` | Rename to `on_hand_qty`; add `reserved_qty` and `available_qty` | One meaning each |
| Reads in catalogue, cart and inventory (4 files) | Use `available_qty` | Reserved units must not be offered |
| `changeStock()`, `adjustStock()` | Refuse on hand below reserved; `expectedQty` compares on hand | Counts must not release reserved units |
| `inventory_movements` rules | `delta <> 0`, the list of kinds and the required administrator are replaced by the rules in section 8 | They would refuse every reservation |
| Movement history query | Must keep rows without an administrator; `actor` can be `null` in the API | It would silently **hide** every reservation and release made by the system |
| Cart service | Offer "lock" and "empty" steps that run inside the order's transaction | Today each cart action opens its own |
| Cart merging, and product `update()` | Lock all variants in ID order before changing any | The deadlock in section 22 |
| Six lines in the cart and inventory tests | Use the new column name | They read the column directly. What they check stays the same or becomes stricter. |

Applied migrations are not edited; all of this is in `0006_stock_reservations`.

### What the trial showed

| Tried | Result |
| --- | --- |
| Existing history after adding the new columns and rules | Every row unchanged |
| Reserve, count, release, sell in sequence | Quantities right at each step, and equal to the sum of the movements |
| Count below reserved; reserve more than available | Refused |
| Release twice; release after a sale | Refused |
| An administrator's adjustment without an administrator | Refused |
| Edit, delete or truncate history | Refused |
| The state machine in section 9: 47 steps, 24 allowed and 23 forbidden, including refunds, late payments and repeats | All as designed; stock equal to the sum of the movements at the end |

## 20. Remaining risks

| Risk | What limits it | What remains |
| --- | --- | --- |
| People hold stock with orders they never pay | Order limits and short deadlines | A determined person using many addresses can still do it |
| Late payment without stock | Verified, never confirmed, refunded | The customer waits for a refund, and someone must work through the review list |
| A slow or failed refund holds stock | Review list, alerts, and a refund paid another way can be recorded | Those units cannot be sold until then. This is the price of never releasing paid stock early. |
| A refund recorded by hand is wrong | Reference and note required; audited; administrators only | The software cannot verify it |
| Pay on delivery refused at the door | Nothing yet | Awaits the owner's policy: `delivery-design.md`, P6-R2 |
| Units go missing after they were sold | Counts below reserved are refused and list the orders | A person must decide which order is not fulfilled |
| Packed parcels are missed in a count | Explained on the count form | A counting mistake can still make stock wrong |
| Stolen or forwarded view link | View only, 30 days, can be ended | Whoever holds it sees the name and address until then |
| Someone has access to the guest's email | None | They can view the order and cancel it while unpaid |
| A mistyped guest email | An administrator can correct it | A stranger receives the order email, without name or address |
| Emails sent twice, or late | Retries | Possible after a crash |
| Renaming the stock column touches working code | Missed uses fail in the tests | Phase 3 and 4 tests must all pass again before anything new is added |
| A deadlock the lock order does not cover | Tests and one retry (section 22) | If the retry fails too, one person is asked to try again; no data is damaged |
| The database owner can disable triggers | Separate database role | Not done until Phase 10 |
| Provider behaviour | Rules in sections 9 and 10 | Not checked against a real provider until Phase 6 |

## 21. Effects on the current pages

To be handled in the integration phases, and recorded here so that they are not missed:

- The checkout page always shows "Standard" and "Express" with invented fees. It must show only what the API returns, including nothing.
- The announcement bar and home page promise "Nationwide delivery", and the announcement mentions an "Easy returns policy". Whether these are true depends on D5b and a returns policy. **Review them before launch.**
- The checkout page must show quote problems and ask for confirmation when the cost changes.
- The order page needs to exchange the guest link, show chosen sizes and colours, carrier and tracking number, and offer to cancel an unpaid order. Guests also need the page that confirms a cancellation.
- Guests who open the orders page need the lost-link form.
- The admin inventory page must show on hand, reserved and available, and base its preview and `expectedQty` on **on hand** instead of `stockQty`.
- The admin order page needs carrier and tracking fields, and must offer only permitted status changes.
- The mock lists orders by matching email. The real API must not (section 3).

## 22. Lock order and deadlock test

### Every transaction that locks these tables

This was the state before the fix:

| Transaction | Locks, in order | Followed the rule below? |
| --- | --- | --- |
| Cart: add an item | cart; that one variant (shared, taken by the foreign key) | Yes |
| Cart: change quantity, remove, clear | cart; its lines | Yes |
| Cart: merge | guest cart; account cart; variants **in the order items were added** | **No** |
| Clean-up of expired carts | carts only | Yes |
| Product: create | new rows only | Yes |
| Product: replace variants, delete or archive | product; all its variants by ID | Yes |
| Product: edit (`update()`) | product; then variants **only as they are changed**: the default variant, and any whose image is removed, in no fixed order | **No** |
| Stock adjustment | one variant | Yes |
| Categories | one category; no carts, products' variants or stock | Yes |
| Accounts and sessions | users and sessions only | Yes |

Deleting a variant would also remove cart lines, but only variants without stock history can be deleted, and those can never have been put in a cart.

### The rule

Every transaction takes the locks it needs in this order, and skips those it does not need:

1. carts: guest, then account
2. an existing order, then its payment and refund, then its reservations by ID
3. products by ID
4. **all** variants it will touch, by ID, in one step **before changing any**
5. delivery: state, areas, methods, fees (D31). Orders share these locks.

| Transaction | Locks |
| --- | --- |
| Merge carts | guest cart, account cart, variants (shared) |
| Place an order | cart, products (shared), variants, delivery (shared) |
| Cancel, expire, dispatch, refund result, reinstate | order, payment, reservations, variants |
| Record a payment in time | order, payment, reservations |
| Edit a product, any way | product, all its variants |
| Adjust stock | variant |

### The deadlock between merging and editing

A cart holds item 2, then item 1, and an administrator saves the same product:

| | Merging the cart | Editing the product |
| --- | --- | --- |
| 1 | Adds item 2. The foreign key locks variant 2 (shared). | |
| 2 | | Locks variant 1 |
| 3 | | Wants variant 2: **waits for the merge** |
| 4 | Adds item 1, which needs variant 1: **waits for the edit** | |

Each waits for the other, and PostgreSQL cancels one with error `40P01`. Nothing is damaged, but that person gets a server error.

A weaker lock does not help. In this table every update takes the strongest row lock, which also blocks the foreign-key check. This was tried and still deadlocked.

### The fix: two changes, not one

Implemented in checkpoint 1. All explicit variant locks go through `lockVariants()` in `src/db/locks.ts`; the retry described below is `runTransaction()` in `src/db/transaction.ts`.

1. **Merging** locks all variants of the guest cart by ID (`FOR KEY SHARE`) before adding any.
2. **Product `update()`** locks all variants of the product by ID (`FOR UPDATE`) right after the product, as the other two product operations do.

In the example, the merge must now have variant 1 before it can take variant 2. If the edit has variant 1, the merge waits **while holding no variant**, so the edit can finish. Revision 3 had only the first change, and test case 3 shows that it was not enough.

### What the lock order cannot prevent

It covers rows that already exist. New rows can still collide on a unique value, because there is nothing to lock beforehand. **Known case:** two new products use the same two SKUs in opposite orders. Each saves its first SKU, then waits for the other to finish. This deadlocked in all 25 of 25 attempts on 2026-12-27.

Creating, editing and deleting products, and merging carts, are therefore retried **once**, in a new transaction, if PostgreSQL reports a deadlock (`40P01`). No other error is retried. Order transactions will use the same function.

- In the SKU case the retry finds the other product saved and reports that the SKU is taken. One product is saved whole, the other not at all.
- If the retry deadlocks too, the user gets a 409 asking them to try again. PostgreSQL's own error is logged with the request ID, and is not shown to the user.

### Results, 2026-12-27

**The application tests** are in `test/integration/lock-order.test.ts`. They run the real functions in two sessions and read PostgreSQL's own deadlock count. Four of them fail on the code before the fix; all pass now. They also cover the SKU case, and two real deadlocks in a row through the API.

**Before the fix,** the project's own code was also run in a temporary database. A pause was added there to make the requests overlap:

| At the same time | Result |
| --- | --- |
| `merge()` and `replaceVariants()` | Deadlock. The product edit failed; the cart was correct. |
| `merge()` and `update()` removing images | Deadlock. The product edit failed; the cart was correct. |
| `merge()` and `update()` changing only the name | No deadlock |

**The SQL test below:** 12 of 12 as expected. It uses real migrations and two real sessions, but writes the locks as SQL. It shows why the lock order is needed, including for orders, which do not exist yet.

From `backend/`, with the development database started (about 20 seconds):

```bash
bash <(sed -n '/^```bash lock-test/,/^```$/p' ../docs/checkout-design.md | sed '1d;$d')
```

It creates its own database, `veyora_lock_check`, and deletes it afterwards. Cases 1 to 4 use locks in the wrong order and **must** deadlock; otherwise the test would prove nothing.

```bash lock-test
#!/usr/bin/env bash
# Run from backend/ with the development database started. Uses its own database and deletes it.
set -euo pipefail
DB=veyora_lock_check
pg() { docker compose exec -T postgres "$@"; }
q() { pg psql -U veyora -d $DB -qAt "$@" 2>&1; }
pg createdb -U veyora $DB # Stops here if it already exists.
trap 'pg dropdb -U veyora --force $DB' EXIT
set -a; . ./.env; set +a
DATABASE_URL="${DATABASE_URL%/*}/$DB" node src/db/migrate-cli.ts >/dev/null

I=00000000-0000-4000-8000-0000000000 # The last two digits tell the rows apart.
q -v ON_ERROR_STOP=1 <<SQL
INSERT INTO categories (id, name, slug) VALUES ('${I}c1', 'Category', 'category');
INSERT INTO products (id, category_id, name, slug) VALUES ('${I}a1', '${I}c1', 'Product', 'product');
INSERT INTO product_images (id, product_id, url, alt, sort_order) VALUES
  ('${I}e1', '${I}a1', 'https://example.test/1.jpg', 'One', 0), ('${I}e2', '${I}a1', 'https://example.test/2.jpg', 'Two', 1);
INSERT INTO product_variants (id, product_id, sku, price_kobo, options, image_id) VALUES
  ('${I}b1', '${I}a1', 'S1', 100, '{"Size":"1"}', '${I}e1'), ('${I}b2', '${I}a1', 'S2', 100, '{"Size":"2"}', '${I}e2');
INSERT INTO carts (id, guest_token_hash, expires_at) VALUES ('${I}d1', sha256('x'), now() + interval '1 day');
SQL

add() { echo "INSERT INTO cart_items (cart_id, variant_id, quantity, price_when_added_kobo) VALUES ('${I}d1', '${I}$1', 1, 100);"; }
share() { echo "SELECT id FROM product_variants WHERE id = '${I}$1' FOR KEY SHARE;"; }
lock() { echo "SELECT id FROM product_variants WHERE id = '${I}$1' FOR UPDATE;"; }
drop_image() { echo "DELETE FROM product_images WHERE id = '${I}$1';"; } # Updates the variant that uses it.
PRODUCT="SELECT id FROM products WHERE id = '${I}a1' FOR UPDATE;"
ALL="SELECT id FROM product_variants WHERE product_id = '${I}a1' ORDER BY id FOR UPDATE;"
STOCK="UPDATE product_variants SET on_hand_qty = on_hand_qty + 1;"
WAIT="SELECT pg_sleep(1);"

failed=0
# check <deadlock|ok> <name> <session 1> <session 2>. Session 2 starts while session 1 waits. Both roll back.
check() {
  local one two got=ok
  one=$(mktemp); two=$(mktemp)
  q -c "BEGIN" -c "$3" -c "ROLLBACK" >"$one" & local first=$!
  sleep 0.5
  q -c "BEGIN" -c "$4" -c "ROLLBACK" >"$two" || true
  wait $first || true
  if grep -q 'deadlock detected' "$one" "$two"; then got=deadlock
  elif grep -q ERROR "$one" "$two"; then got="error: $(grep -h ERROR "$one" "$two" | head -1)"; fi
  rm "$one" "$two"
  if [ "$got" = "$1" ]; then echo "PASS  $2: $got"; else echo "FAIL  $2: expected $1, got $got"; failed=1; fi
}

echo "Wrong order (these must deadlock, or the test proves nothing)"
check deadlock "1 merge, variants edited"        "$(add b2) $WAIT $(add b1)" "$PRODUCT $ALL"
check deadlock "2 merge, images removed"         "$(add b2) $WAIT $(add b1)" "$PRODUCT $(drop_image e1) $(drop_image e2)"
check deadlock "3 ID-order merge, images removed" "$(share b1) $WAIT $(share b2)" "$PRODUCT $(drop_image e2) $(drop_image e1)"
check deadlock "4 cancelled order, images removed" "$(lock b1) $WAIT $(lock b2)" "$PRODUCT $(drop_image e2) $(drop_image e1)"
echo "Agreed order"
MERGE="$(share b1) $WAIT $(share b2) $(add b2) $(add b1)"
IMAGES="$PRODUCT $ALL $(drop_image e2) $(drop_image e1)"
ORDER="SELECT id FROM products WHERE id = '${I}a1' FOR SHARE; $(lock b1) $WAIT $(lock b2) $STOCK"
CANCEL="$(lock b1) $WAIT $(lock b2) $STOCK"
ADJUST="$(lock b2) $WAIT UPDATE product_variants SET on_hand_qty = 5 WHERE id = '${I}b2';" # One variant only.
check ok "5 merge, variants edited"   "$MERGE"  "$PRODUCT $ALL"
check ok "6 merge, images removed"    "$MERGE"  "$IMAGES"
check ok "7 cancelled order, images removed" "$CANCEL" "$IMAGES"
check ok "8 new order, images removed" "$ORDER" "$IMAGES"
check ok "9 new order, merge"         "$ORDER"  "$MERGE"
check ok "10 two orders"              "$ORDER"  "$ORDER"
check ok "11 new order, cancelled order" "$ORDER" "$CANCEL"
check ok "12 stock adjustment, new order" "$ADJUST" "$ORDER"
exit $failed
```
