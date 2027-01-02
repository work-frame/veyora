# Delivery Configuration: Design (Phase 5, checkpoint 3)

**Status: revision 4. The configuration (checkpoint 3) was approved and built on 2026-12-27, and migration 0007 is applied to the local development database.** The owner approved D21, D22, D27, D28, D29 and D31 as described in section 14. D24, D25 and D30 are still only recommended. Quotes and orders are built (checkpoint 5). Address corrections and revised arrangements are built (checkpoint 7; migration 0011 is not applied). Section 19 lists the details settled while building. `checkout-design.md` (revision 4) stays in force wherever this document does not change it.

Amounts, areas and delivery days in the examples are placeholders, not proposals.

## 1. Summary

- The customer chooses a state, then a delivery area inside it, then a method. There is one flat fee for each area and method. This **replaces approved decision D5a** (D20, approved).
- No fee entered means no delivery there.
- The browser never sends a fee. The server finds it, and the customer confirms the exact total before ordering.
- The fee of an order never changes. If a different fee is needed, the customer places a new order and confirms its quote.
- An order keeps its own copy of the delivery terms. Later configuration changes never affect it.
- There is no free-delivery threshold in version 1 (D5f, unchanged).
- Whether delivery fees include VAT is unresolved (D15). Nothing in the design assumes an answer.
- **No refund can be made today.** Refunds are Phase 6 work, and refunds after dispatch also need a change to the approved order states (P6-R1). Real orders must stay off until both exist (sections 8 and 18).

## 2. What version 1 includes

| Topic | Version 1 |
| --- | --- |
| Fees | Flat, per order, by area and method |
| Standard delivery | Yes |
| Express | Works as another method. Not offered until a courier agrees; the one on the current page is invented. |
| Free delivery in a chosen area | Possible: a fee of 0, entered deliberately (already approved) |
| Administrator pages | API and page (D17) built |

**Not in version 1, by decision D5f:** free delivery above an order value.

**Not included:** minimum order value, pricing by weight, size or distance, delivery dates and time slots, live courier prices, map lookup, and matching the typed city to an area. None was approved earlier, and no current page needs them. Collection from a shop is question D25. Whether payment methods depend on location belongs to D6.

## 3. Area pricing (D20, approved)

> **Decision (owner, 2026-12-27):** version 1 charges one flat fee per **delivery area** and method.
> **This replaces D5a,** "Version 1 charges one flat fee per state and delivery method", and the statement in `checkout-design.md` section 5 that there is no area rule.

The comparison behind the decision:

| | A. One fee per state (D5a, replaced) | B. One fee per area (D20, approved) |
| --- | --- | --- |
| Customer | Chooses a state | Chooses a state, then an area |
| Fee table | One fee per state and method | One fee per area and method |
| Remote places in a served state | Accepted at the normal fee, or the whole state is closed | Left out, or given their own fee |
| Setting up | Fast: at most 37 rows per method | You must define areas and write down what each covers |
| Upkeep | Few fees to review when courier prices change | More fees to review |
| Customer mistakes | Hard to choose the wrong state | Can choose the wrong area, so staff must check (section 4) |
| Money risk | You pay the difference for expensive places, or overcharge near ones | Fee is closer to the real cost |
| Software | 4 tables | 5 tables, one more public endpoint, two more for administrators |

State alone cannot say whether a place is reachable. You can still start with few areas and divide states further when needed.

Two other options were rejected: official local governments (LGAs), because the list is long and customers often do not know theirs; and map lookup, because it is a paid service that receives customers' addresses.

### How areas work

1. The customer chooses a state. A state without delivery stays in the list and says so.
2. If it has named areas, the customer chooses one. Each shows what it covers, such as "Ikeja and Maryland: Allen, Opebi, Maryland, Ojota".
3. A state may have one **statewide fallback** area (D21, below). Alone, it reads "Anywhere in Oyo" and is chosen automatically. Beside named areas, it reads "Anywhere else in Oyo".
4. Without a fallback, the list ends with "My area is not listed".

An area is always shown, even if a state has only one. Otherwise someone elsewhere in the state would be accepted by mistake.

### Statewide fallback (D21, approved with a condition)

> **Decision (owner, 2026-12-27):** a statewide fallback is allowed **only when the courier confirms coverage of the entire state**.

Recommended way to apply it: coverage can differ between methods and couriers, so the confirmation belongs to each fee of a fallback area.

- A fee there can only be switched on with `courierCoversWholeState: true` and a short note saying who confirmed it and when. Switching it on again later needs a new confirmation.
- The history records the administrator, time and note. Customers never see the note.
- The database refuses an active fee without a note on a fallback area.
- If the courier withdraws coverage, the fee is switched off. Existing orders are unaffected.

The software records the confirmation; it cannot check that it is true.

## 4. Addresses outside coverage (D22, approved)

### Before the order

| Situation | Result |
| --- | --- |
| State without delivery | "We do not deliver to this state yet" (approved text) |
| "My area is not listed" | "We do not deliver to this area yet", with a link to the contact page |
| Area belongs to a different state from the address | Refused: 400 on `state` |
| Typed city does not fit the area | **Not detected.** The server cannot judge free text reliably. |

In the first three cases no order is created, nothing is reserved or charged, and the cart is kept.

To prevent mistakes, the confirmation step shows the chosen area, what it covers and the typed address together.

### After the order

Staff compare the address with the area **before starting to prepare the order**. For pay on delivery this is before accepting it.

**The fee is never changed and nothing is added.** The approved rule is that an order's fee and total cannot change after it is placed. Staff contact the customer, and one of these follows:

| Outcome | What happens |
| --- | --- |
| The customer corrects the address, and it is in the chosen area | The order continues at the same fee (needs D28) |
| The shop agrees to deliver there at the agreed fee | The order continues. The shop bears any extra cost. Recorded as a revised arrangement (below). |
| Another area or method would work, at another fee | This order is cancelled, if its status allows. The customer places a **new order**, sees its quote and confirms it. Staff never place or confirm it for them. |
| No option is acceptable, or the customer declines | The order is cancelled, if its status allows |
| The customer does not answer | Not prepared or sent. How long to wait is D26. |

### What the order's status allows

These are the approved states and transitions (`checkout-design.md`, section 9). This design adds none. "Refund" below means the Phase 6 refund process, which is not built yet.

| Order status | Can it be cancelled? | Result |
| --- | --- | --- |
| `pending`, not paid | Yes: customer, administrator or deadline | Stock released at once. Nothing to refund. If a payment was started, its result is checked first; money that still arrives becomes `refund_due`. |
| `pending`, pay on delivery | Yes, instead of accepting it | The same |
| `confirmed` or `processing`, paid | Yes, by an administrator only | `refund_due`, then a **full** refund including the delivery fee. Stock is released once the refund is confirmed. |
| `confirmed` or `processing`, pay on delivery | Yes, by an administrator only | Stock released at once. Nothing to refund. |
| **`shipped`** | **No. The request is refused.** | See below |
| **`delivered`** | **No** | Only the after-delivery cases in section 8 |
| `cancelled` | Already done | Nothing changes |

**If the mistake is found after dispatch,** the order is not cancelled, its stock is not released and its fee does not change. The parcel is either redirected, as below, or it is a **failed delivery** (section 8).

If someone cancels at the moment another person marks the order as shipped, whichever locks the order first wins. If dispatch was first, the cancellation is refused.

**Two consequences to accept.** The customer may pay for the new order before the first refund arrives, and must be told so. And a paid order holds its stock until its refund is confirmed, so the last unit of an item may not be available for the new order.

### Redirecting a dispatched parcel

A parcel is redirected only if **all** of these are true:

1. The customer asked for it or agreed to it. Without an answer, the parcel is not redirected.
2. The courier confirmed that it can deliver to the new address.
3. **The customer pays nothing more.** If the courier charges extra, the shop pays it or does not redirect. Staff must not collect extra money outside the system either.
4. The customer was told the new estimate before agreeing, or that it stays the same.

**The original terms are never overwritten.** The order keeps its area, address, fee and estimate as they were confirmed. The revised arrangement is added beside them, and the order page shows both.

### The record of a revised arrangement

Used for a redirection, a new delivery attempt, a delivery outside the chosen area at the agreed fee, and any other change of the estimate that the shop knows about. It is one entry in the order's append-only history.

That table, `order_events`, is approved, but only with a type, two values, a note and the administrator. This record needs **one more column, `details` (jsonb)**, with the parts below checked by the server. That is a small addition to the approved table, and part of D22.

| Recorded | Rule |
| --- | --- |
| What changes, and why | Required |
| New address | Required if it changes |
| Original and revised estimate | Required, even if unchanged. Still an estimate. |
| Courier's confirmation | Required for a redirection |
| Who bears an extra cost | Always the shop. The fee charged is shown as unchanged. |
| Customer communication | Required: when, how (phone, email), and what the customer said |
| Customer's answer | `agreed` is required for a new address. For a new attempt at the same address, or a changed estimate only, `informed` is enough. |
| Administrator and time | Added by the server |

- The entry cannot be saved with a required part missing, and cannot be edited. A correction is a new entry.
- Saving it sends the customer an email saying that the arrangement changed, with the revised estimate and "Your delivery fee has not changed". It leaves out the address, as approved for all order emails.
- The software records what staff report. It cannot prove that the conversation took place; the email lets the customer object.
- The new address is personal data in a history that cannot be edited. How it is removed when its retention time ends must be settled with D16.

Built in checkpoint 7, as part of order handling for administrators.

## 5. Pricing rules

| Question | Rule |
| --- | --- |
| Per order or per item? | Per order |
| Depends on | Area and method only. Never on order value, weight or number of items. |
| Order total | `total = subtotal + delivery fee`. Whole numbers only; no percentages or rounding. |
| Storage | `BIGINT`, in kobo. ₦1 = 100 kobo. |
| Missing fee | Not offered. Never treated as 0. |
| Fee of 0 | Saved only with `confirmFree: true` |
| Limits | Section 10 (D29) |

**Manipulation.** No customer request accepts a fee, total, method name or number of days. Unknown fields are refused. A changed `quoteId` can only fail to match.

## 6. Free delivery above an order value (D5f, unchanged)

> **Decision (owner, 2026-12-27):** the approved rule stays. **Version 1 has no free-delivery threshold.**

The proposal in revision 2 was rejected and is removed: there is no threshold column, API field or calculation. The value of an order never affects its delivery fee.

An area with a fee of 0 is a different thing. It is a normal fee, already approved, and applies to every order in that area whatever its value.

## 7. VAT (D15, unresolved)

| Part of the total | VAT |
| --- | --- |
| Product subtotal | Prices include VAT (D8, approved) |
| Delivery fee | **Unknown.** Needs verified accounting guidance. |

```
Subtotal            ₦22,000
Delivery (Standard)  ₦1,234
Total               ₦23,234
```

The fee entered by the administrator is the full amount charged. That is a statement about **what the customer pays**, as already approved. It says nothing about whether VAT is inside it.

Until D15 is answered:

- Pages may say "**Product** prices include VAT". They must not say this about delivery or the total. (`checkout-design.md` and `frontend-integration.md` allow "Prices include VAT"; next to a delivery fee that would claim too much.)
- The administrator page says beside the fee: "The customer pays exactly this amount. VAT treatment not confirmed."
- No VAT amount is calculated, stored or shown.
- **Real orders stay switched off.** Otherwise early orders would have no recorded VAT treatment.

| If the accountant says | Then |
| --- | --- |
| The fee charged includes VAT | Record it. No change to amounts. |
| VAT must be added to the courier's price | You enter the higher, final amount. The customer still sees one fee. |
| No VAT applies | Record it. No change. |
| Receipts must show VAT separately | A small, separate design: a recorded treatment and rate, copied to each order |

I do not propose a VAT setting now. A switch without confirmed rules would suggest that the calculation behind it is correct.

## 8. Refunds of the delivery fee (D24, recommended)

### Two different amounts

- **The fee the customer paid** is part of the order total.
- **The cost the shop incurred** is what the courier charges. It normally arises when the parcel is handed over, so `shipped` is the dividing line.

Before `shipped`, delivery is a **service not provided**. After it, the cost has usually been **incurred**, even if the parcel comes back.

### What the system can do today, and what it cannot

Checked against the code and migration 0006. No real order can be placed, because no payment method is approved, and no refund can be made yet. The question is what will work once the approved Phase 6 refund process is built.

| Refund | Approved states allow it? | Usable at launch? |
| --- | --- | --- |
| Paid order, **before** dispatch | Yes: `refund_due`, `refund_pending`, `refunded` | After Phase 6 builds the approved refund process |
| Order **after** dispatch | **No.** The database refuses `shipped` or `delivered` with `refund_due` or `refund_pending`. | **Only after P6-R1** |

There is one exception, and it is not a process. A dispatched order may go straight from `paid` to `refunded`, to record a refund that has **already** been completed on the provider's website. It cannot record that a refund is owed, was requested or has failed. Using it as the normal way would leave promised refunds where nobody can see them, so this design does not.

**Therefore every full refund after dispatch, in cases 3 to 5 below, is policy only. It must not be offered, promised or published until P6-R1 is built.**

### Smallest safe launch scope (D30, recommended)

| Part | At launch |
| --- | --- |
| Payment | Online prepayment through one provider |
| Pay on delivery | **Off.** This avoids P6-R2 for launch. |
| Delivery | Standard only, in a few areas the courier has confirmed |
| Cancelling before dispatch | Included, with full refunds, as already approved |
| Failed delivery | New attempt, or full refund. **Needs P6-R1.** |
| Wrong, damaged or missing goods | Full refund. **Needs P6-R1.** |
| Change of mind after dispatch | Not offered, subject to Q1 |
| Partial refunds, exchanges, replacement parcels | Not included |

**The gate:** real prepaid orders stay switched off until the Phase 6 refund process **and** P6-R1 are built and tested. The gate is on accepting orders, not only on dispatching them: once a customer has paid, the shop should be able to complete every outcome. VAT on delivery (D15) must be settled before real orders too (section 7).

**Why not launch without P6-R1 and allow only new attempts?** A lost parcel cannot be delivered again. The shop would owe money that the system cannot record.

P6-R1 can be small (section 18), so this gate should not add much to Phase 6.

### Limits of version 1

These are approved and stay as they are:

- **A refund is always the full amount of the order,** including the delivery fee. There are no partial refunds, so the shop cannot keep the fee, or refund one item of several.
- A shipped or delivered order cannot be cancelled. Its order status stays as it is, whatever happens to its payment.
- Returned goods are not handled by the system. Units that come back are added with an ordinary stock adjustment.

### Proposed policy

**If the shop refunds an order, it refunds everything.** The cases differ in who decides, what happens to the order, and who bears the cost.

**1. Shop-caused cancellation, before dispatch.** The shop cannot supply or deliver.

| | |
| --- | --- |
| Delivery | Not provided; normally no courier cost |
| Order | An administrator cancels it and notes the reason |
| Refund | Paid: full, through the Phase 6 process. Not paid: nothing to refund. |
| Stock | Paid: released when the refund is confirmed. Not paid: at once. |

**2. Customer cancellation, before dispatch.** The reason does not matter, so a change of mind at this stage belongs here.

| | |
| --- | --- |
| Delivery | Not provided; normally no courier cost |
| Order, not paid | The customer cancels it (D12) |
| Order, paid or accepted for pay on delivery | The customer asks, and an administrator cancels it. The customer cannot cancel it directly. |
| Refund | Paid: full, through the Phase 6 process. Not paid: nothing to refund. |
| Stock | As in case 1 |

**3. Failed delivery, after dispatch.** The parcel does not reach the customer.

| | |
| --- | --- |
| Delivery | Attempted; cost usually incurred |
| Order | **Not cancelled.** It stays `shipped`. |
| Shop or courier at fault (lost, not attempted) | A new attempt at no charge to the customer, or a full refund **(needs P6-R1)** |
| Customer at fault (wrong address, not reachable) | Staff contact the customer. A new attempt if the shop agrees to pay for it. Otherwise a full refund once the parcel is back **(needs P6-R1)**. |
| New attempt | Recorded as a revised arrangement (section 4) |
| Extra charge | Never. The system cannot add one. |
| Stock | Unchanged by the refund. Units that come back are added by a stock adjustment. |
| Pay on delivery, nothing paid | Nothing to refund. **The order has no final state: P6-R2.** |

**4. Change of mind, after dispatch.** The goods are as ordered.

| | |
| --- | --- |
| Delivery | Provided, or under way; cost incurred |
| Order | Not cancelled. It stays `shipped` or `delivered`. |
| Refund | The website offers none and promises none. A request goes to you. If you accept it, the refund is full, after the goods are back **(needs P6-R1)**. |
| Before publishing a rule | Answers to Q1 and Q2 |

**5. Wrong, damaged or missing goods,** found after dispatch. This is the shop's fault but not a cancellation. The order stays `shipped` or `delivered`, and the shop refunds it in full **(needs P6-R1)**. If only one item of several is affected, version 1 can still only refund the whole order.

**Trade-off.** This is simple, treats everyone the same and fits the approved rules. The shop loses the courier's cost in cases 3 to 5. Recording the reason for each refund will show how much that is.

### Questions for a Nigerian lawyer or accountant

This document makes no claim about what the law requires.

| # | Question | For |
| --- | --- | --- |
| Q1 | Must customers be able to return goods because they changed their mind? Within what time, and who pays for the return? | Lawyer |
| Q2 | May the shop keep the delivery fee, or charge for cancelling, in any of the cases above? | Lawyer |
| Q3 | What must be refunded, and how fast, when goods are faulty or do not arrive? | Lawyer |
| Q4 | What must the customer be shown before ordering, about delivery, estimates and refunds? | Lawyer |
| Q5 | Is an estimate legally binding in any way? | Lawyer |
| Q6 | Does VAT apply to delivery fees, and does it matter who delivers? (D15) | Accountant |
| Q7 | How are a refunded delivery fee and its VAT recorded? | Accountant |

## 9. Delivery estimates (D23, approved)

> **Decision (owner, 2026-12-27):** Monday to Friday, excluding Nigerian national public holidays. Day 1 is the next working day after the order is confirmed. An estimate is not a guarantee.

**Working days** use Nigerian time (`Africa/Lagos`). National public holidays are those declared by the Federal Government for the whole country. Saturdays do not count, even if a courier delivers then. State holidays do not count as holidays.

**The estimate covers** preparing the parcel and delivering it. Enter days that include both.

**It starts when the order becomes `confirmed`.** The next working day is day 1.

| Payment | The order is confirmed when |
| --- | --- |
| Online | The payment is verified with the provider |
| Bank transfer, if offered | An administrator records the payment |
| Pay on delivery, if offered | An administrator **accepts** the order, not when the customer places it |
| Late payment that reinstates an order | The order is reinstated |

**Example:** 2 to 5 working days, confirmed on Friday 8 January 2027, no public holidays. Day 1 is Monday 11 January, so the estimate is Tuesday 12 to Friday 15 January.

**An estimate is not a promise.**

- Pages say "Estimated 2 to 5 working days after your order is confirmed". They never say "guaranteed" or "arrives by".
- Version 1 shows the number of days, **not calendar dates**. Dates would need a maintained holiday list, and look like a commitment.
- A missed estimate changes nothing automatically: no refund, cancellation or compensation. The customer contacts the shop.
- Guaranteed delivery is not offered. It would need a courier's commitment and an agreed remedy.

The shortest estimate is 1 day. Same-day delivery would need a daily cut-off time, and is not included.

## 10. Database proposal

In one migration, `backend/migrations/0007_delivery.sql`. All tables except the history have `created_at` and `updated_at`.

```
delivery_states 1---n delivery_areas 1---n delivery_rates n---1 delivery_methods
delivery_changes records every change to all four
```

### `delivery_states`: where delivery is switched on

| Column | Type | Rule |
| --- | --- | --- |
| `state` | text | **Primary key.** The 37 names in `js/config.js`, added by the migration |
| `is_active` | boolean | Starts `false` |
| `version`, `updated_by` | integer, uuid | Every change raises `version`. `updated_by` is a **foreign key** to `users`, empty only until the first edit. |

### `delivery_areas`: places within a state

| Column | Type | Rule |
| --- | --- | --- |
| `id` | uuid | **Primary key** |
| `state` | text | **Foreign key** to `delivery_states`. Cannot change. |
| `name` | citext | 2 to 80 characters. Empty for a statewide fallback, which is named from its state. |
| `covers` | text | Up to 300 characters. Required for named areas (at least 2); otherwise empty text. |
| `is_statewide` | boolean | Cannot change |
| `terms_version` | integer | Starts at 1. Rises by one with every material change (section 11). |
| `change_note` | text | Reason given with the last wording-only edit, or with the correction of an earlier answer. Up to 300 characters. Copied to the history. |
| `is_active` | boolean | Starts `false` |
| `version`, `updated_by` | integer, uuid | As above, but `updated_by` is always required |

**Unique:** `(state, name)`, ignoring capitals; one statewide fallback per state (partial unique index). **CHECK:** a named area has `name` and `covers`; a fallback has no `name`.

### `delivery_methods`: how it is sent

| Column | Type | Rule |
| --- | --- | --- |
| `id` | uuid | **Primary key** |
| `name` | citext | 2 to 60 characters, **unique** |
| `description` | text | Up to 200 characters |
| `sort_order` | integer | Order on the page |
| `terms_version`, `change_note` | integer, text | As for areas |
| `is_active` | boolean | Starts `false` |
| `version`, `updated_by` | integer, uuid | As for areas |

Starts empty.

### `delivery_rates`: the fee

| Column | Type | Rule |
| --- | --- | --- |
| `area_id`, `method_id` | uuid | **Primary key** together; each a **foreign key** |
| `fee_kobo` | bigint | Required. CHECK: 0 to the technical limit below |
| `min_days`, `max_days` | integer | CHECK: `1 <= min_days <= max_days`, up to the technical limit below |
| `terms_version` | integer | Starts at 1. A trigger raises it whenever fee or days change. |
| `coverage_note` | text | Up to 300 characters. Required while active, on a statewide fallback (trigger). |
| `is_active` | boolean | |
| `version`, `updated_by` | integer, uuid | As for areas |

Starts empty. Extra index on `method_id`.

**A method is offered only if the state, area, method and fee are all active.**

### `delivery_changes`: history

| Column | Type | Rule |
| --- | --- | --- |
| `id` | uuid | **Primary key** |
| `entity` | text | `state`, `area`, `method` or `rate` |
| `state`, `area_id`, `method_id` | text, uuid, uuid | **Foreign keys.** A CHECK requires exactly those that identify the entity; a rate has both area and method. |
| `version` | integer | **Unique** for each entity |
| `change_type` | text | `created`, `material`, `wording` or `settings` (switched on or off, order in the list, courier note). Set by the trigger from what really changed. |
| `change_note` | text | Required for `wording`, and when an earlier answer is corrected |
| `old_value`, `new_value` | jsonb | The complete row before and after, with texts and `terms_version`. `old_value` is empty when something is created. |
| `actor_user_id` | uuid | **Foreign key** to `users`, required |
| `created_at` | timestamptz | Real time, not the transaction's start |

A database trigger writes the history row in the same transaction as the change, so no code can change a fee without a record. Other triggers refuse editing, deleting or emptying the history.

### Limits (D29)

> **Decision (owner, 2026-12-27):** the figures proposed in revision 2 are not business requirements.

**What the existing code does** (checked in the source, and read-only in the development database):

| Question | Finding |
| --- | --- |
| Unit | **Kobo.** Columns are named `..._kobo`; the API field is `priceKobo`, validated as "whole kobo"; the frontend divides by 100 to show naira. |
| Database type | `bigint`. The database requires a price above 0 but has **no maximum**. |
| Maximum | `MAX_PRICE_KOBO = 100_000_000_000` in `catalog.schemas.ts`. Enforced by request validation only. |

**Conversion.** ₦1 = 100 kobo, so 100,000,000,000 kobo / 100 = **₦1,000,000,000** (one billion naira).

**Technical limits** only protect the software. They are fixed:

| Value | Limit | Reason |
| --- | --- | --- |
| Fee | 0 to 100,000,000,000 kobo = **₦1,000,000,000** | Keeps totals exact, see below. Its own constant, not shared with product prices, and also a database CHECK. |
| Days | 1 to 365 | Refuses obvious nonsense |
| Texts | As in the tables above | Page layout and storage |
| Number of areas and methods | None | |

**Totals stay exact.** JavaScript represents whole numbers exactly up to 9,007,199,254,740,991. The largest possible cart is 50 lines x 999 units x 100,000,000,000 = 4,995,000,000,000,000 kobo. With the largest fee it is 4,995,100,000,000,000 kobo, still below that.

This limit is **not** a sensible business maximum, and it will not catch a realistic typing mistake. That is the purpose of the setting below.

**API safety limit: 50 fees in one request.** This says nothing about how many areas or fees the shop may have; the administrator page sends more in several requests. Revision 3 proposed 200, copied from product variants. That was wrong. The server accepts 100 KB per request (102,400 bytes), and measured with every field at its longest:

| Fees in one request | Plain letters | Letters of 3 bytes |
| --- | --- | --- |
| 200 | 111,211 bytes: **too large** | 231,211: too large |
| 100 | 55,611 | 115,611: **too large** |
| **50** | 27,811 | 57,811: **fits** |

Each request is saved completely or not at all; several requests are separate. States need no limit of their own, because there are only 37 and none may appear twice.

**Operational limit,** which you set or leave out:

| Setting | Meaning | If not set |
| --- | --- | --- |
| `DELIVERY_MAX_FEE_KOBO` | Highest fee an administrator may save, against typing mistakes | No operational limit |

It is a server setting, like the existing ones, checked at startup. It only applies when a fee is saved: lowering it does not change saved fees or orders. I set no value, because that would be a business figure.

### Deleting

Nothing is deleted, only deactivated. There is no delete endpoint, and foreign keys refuse deletion of anything with fees, history or orders.

### What each order copies

Added to `orders` in the orders checkpoint, **not** in 0007.

| Column | Contents |
| --- | --- |
| `delivery_area_id`, `delivery_method_id` | Links, for reports only |
| `delivery_state`, `delivery_area_name`, `delivery_area_covers` | Where. A fallback is saved as text, such as "Anywhere else in Oyo". |
| `delivery_method_name`, `delivery_method_description` | How |
| `delivery_min_days`, `delivery_max_days` | The estimate |
| `delivery_area_terms`, `delivery_method_terms`, `delivery_rate_terms` | The three terms versions the customer confirmed, so that the order can be matched with the history |
| `delivery_fee_kobo` | The fee charged. The order API returns it as `deliveryFeeKobo`, which the order pages already read. |

- **CHECK (approved):** the total equals subtotal plus delivery fee.
- **Trigger (approved):** none of these columns can change after the order is placed. A redirection is recorded beside them (section 4).

## 11. Checkout integration

```
state -> area -> method -> quote -> customer confirms -> place order
                             ^                               |
                             '------- terms changed --------'
```

**Quote.** Receives `areaId` and, once chosen, `methodId`. It changes nothing, reserves nothing and is not stored, as approved.

### When terms change (D27)

**The rule (approved).** A material change makes existing quotes out of date. An ordinary wording edit does not. The mechanism below is my recommendation for applying it.

Areas, methods and fees each have a **terms version** that rises by one with every material change:

| Change | Type | Terms version |
| --- | --- | --- |
| Fee, shortest or longest days | Always material | The fee's version rises, by database trigger |
| Name or `covers` of an area; name or description of a method | The administrator must decide | Rises if material |
| In a state with a statewide fallback: a named area is switched on (also when created switched on), switched off, or materially changed while on | Always material **for the fallback** | The fallback's version rises too, because "anywhere else" now means something different |
| State, area, method or fee switched on or off | Availability | Its own version does not rise. While it is off, orders are refused. |
| Position in the list, courier note | Internal | Does not rise |

**Three guarantees**

1. **Existing orders keep their terms.** Everything is copied when the order is placed, with the three terms versions. The copy cannot change, and nothing reads the current configuration afterwards.
2. **An out-of-date quote cannot place an order.** The quote ID covers what is already approved (cart owner, items, quantities, prices, method, fee) plus the area, the delivery days and the three terms versions. The server compares it while the delivery rows are locked, so no change can slip in between. If it differs: 409 on `quoteId`, no order, no reservation, cart unchanged.
3. **Every edit can be audited,** wording or material: the complete old and new texts, the type, the administrator, the time, and the note for wording edits.

If a fee is changed and then changed back, older quotes stay out of date. This is strict, but simple and safe.

### How `changesTerms` is validated and recorded

Correcting "Opbei" to "Opebi" is wording. Removing "Ojota" from what an area covers is material. **Software cannot tell these apart, so it cannot check that the answer is right.** It makes sure that the answer is given knowingly and can be found later:

| Step | Rule |
| --- | --- |
| Asking | The page shows the old and new text side by side and asks: "Does this change what customers agree to?" Nothing is selected in advance. |
| Missing | 400 on `changesTerms`. No default is assumed. |
| Sent without a real text change | 400, except to correct an earlier answer (below). Texts are compared after removing outer spaces. |
| `true` | The terms version rises by one |
| `false` | `changeNote` is required, 3 to 300 characters: why this is only wording. This is the answer that lets customers order without seeing the change. |
| Based on an old text | 409: `version` must be the one the administrator was looking at, so nobody judges a text they have not seen |
| In the database | A trigger refuses a terms version that falls or rises by more than one, and a text change with neither a higher version nor a note |
| Recorded | The trigger writes the history row, with `change_type`, in the same transaction. It cannot be edited or deleted. |

**If the answer was wrong,** the administrator saves the text again with `changesTerms: true`. This is the only case accepted without a text change, and it must carry a `changeNote`. Older quotes then stop working. Orders already placed are not changed; the history shows which orders were placed in between.

The order copies the texts as they are when it is placed, so a wording correction made after the quote appears on the order.

### Placing the order

**No expiry time.** A quote holds nothing, so there is nothing to expire. It works as long as all of it is still true.

The ten approved steps stay. Only step 6 changes:

1. Lock the state, area, method and fee, in that order, shared with other orders. Read them.
2. Refuse if any of them is not active, or if the area's state differs from the address's.
3. Calculate the subtotal and total.
4. Recalculate the quote ID and compare. Refuse if it differs.

A refusal undoes everything: no order, no reservation, and the cart is intact. Repeated requests are recognised in step 2 of the approved list, before delivery is read, so a repeat returns the first order even if the fee has changed.

**Locks (D31, approved).** The approved order stays, with one step added **at the end**: carts, orders, products, variants, then **delivery** (state, areas, methods, fees; several rows of one kind in ID order).

- Orders share these locks, so they never wait for each other here.
- An administrator's change waits for orders that are just being saved, and the other way round. Both are normally very short.
- The order is therefore complete before the change, or sees the change and refuses the old quote. Revision 3 read delivery without locks, which left a moment in which a quote could become outdated while the order was being saved.
- Delivery changes take their locks in the same order and never lock carts, orders, products or variants. No circle of waiting is possible.
- The existing time limit and single retry apply: "Please try again", with nothing saved.

Tested with real parallel transactions in `delivery-concurrency.test.ts`: material changes while an order holds these locks, the other way round, several administrators at once, and orders, cancellations and changes together. Orders placed through the API are tested against unsaved price, product and delivery changes in `orders.test.ts`.

**After the order is placed,** payment, late payment, dispatch, cancellation and refund read only the order's copy.

**Emails** may show the method, amount and estimate. They leave out the address, as approved, and the area too, because it reveals roughly where someone lives.

**Guests and customers** are treated the same. Saved addresses do not remember an area; the customer chooses it at checkout.

## 12. API proposal

All under `/api/v1`, with the existing response format and error codes. IDs are shortened.

### Public

No sign-in. Only what can be ordered now is shown.

**`GET /delivery-areas`** (new): every served area.

```json
{ "ok": true, "error": null, "data": { "states": [
  { "state": "Lagos", "areas": [
    { "id": "a1…", "name": "Ikeja and Maryland", "covers": "Allen, Opebi, Maryland, Ojota", "isStatewide": false } ] },
  { "state": "Oyo", "areas": [
    { "id": "b2…", "name": "Anywhere in Oyo", "covers": "", "isStatewide": true } ] }
] } }
```

An empty list is a valid answer: delivery is not set up yet.

**`GET /delivery-options?areaId=a1…`** (the approved endpoint takes `state`):

```json
{ "ok": true, "error": null, "data": { "areaId": "a1…", "options": [
  { "methodId": "m1…", "name": "Standard", "description": "Delivered by courier", "feeKobo": 123400, "minDays": 2, "maxDays": 5 } ] } }
```

| Error | When |
| --- | --- |
| 400 `VALIDATION_ERROR` | `areaId` is missing or malformed |
| 404 `NOT_FOUND` | The area does not exist, is not active, or offers no method. The same answer for all three. |

### Checkout quote (built in checkpoint 5)

The exact requests and responses are in `api-contract.md`; the ones below are shortened.

**`POST /checkout/quote`**: guest or customer, for their own cart. Without `methodId` it returns the options and no total.

```json
{ "areaId": "a1…", "methodId": "m1…" }
```

```json
{ "ok": true, "error": null, "data": {
  "items": [ { "variantId": "v1…", "quantity": 1, "unitPriceKobo": 1100000, "lineTotalKobo": 1100000 } ],
  "subtotalKobo": 1100000,
  "delivery": { "areaId": "a1…", "areaName": "Ikeja and Maryland", "state": "Lagos", "methodId": "m1…", "name": "Standard",
                "feeKobo": 123400, "minDays": 2, "maxDays": 5 },
  "totalKobo": 1223400, "problems": [], "quoteId": "9f…" } }
```

If the area or method is no longer offered, `delivery`, `totalKobo` and `quoteId` are `null` and `problems` says why. Errors: 400 for unknown or malformed fields.

`POST /orders` then sends `areaId`, `methodId` and `quoteId`. A mismatch between area and address is 400 on `state`. The rest are 409 `CONFLICT`, where `fieldErrors` tells the page what to do:

| Key | Meaning | Page |
| --- | --- | --- |
| `areaId` or `methodId` | No longer offered | Shows the current choices |
| `quoteId` | Price, fee or terms changed | Shows the new quote to confirm |

### Administrators

401 for visitors, 403 for customers. Changes also need the correct `Origin`, as everywhere.

| Endpoint | Purpose |
| --- | --- |
| `GET /admin/delivery` | Everything, including inactive, with versions and warnings |
| `PUT /admin/delivery/states` | Switch states on or off |
| `POST /admin/delivery/areas`, `PATCH /admin/delivery/areas/:id` (new) | Create or edit an area |
| `POST /admin/delivery/methods`, `PATCH /admin/delivery/methods/:id` | Create or edit a method |
| `PUT /admin/delivery/rates` | Create or change up to 50 fees; all are saved, or none |
| `GET /admin/delivery/changes` | History, newest first, in pages. Filter by `state`, `areaId` or `methodId`. |

`GET /admin/delivery` response:

```json
{ "ok": true, "error": null, "data": {
  "states": [ { "state": "Lagos", "isActive": true, "version": 2 } ],
  "areas": [ { "id": "a1…", "state": "Lagos", "name": "Ikeja and Maryland", "covers": "Allen, Opebi, Maryland, Ojota", "isStatewide": false, "isActive": true, "termsVersion": 1, "version": 1 } ],
  "methods": [ { "id": "m1…", "name": "Standard", "description": "Delivered by courier", "sortOrder": 1, "isActive": true, "termsVersion": 1, "version": 1 } ],
  "rates": [ { "areaId": "a1…", "methodId": "m1…", "feeKobo": 123400, "minDays": 2, "maxDays": 5, "isActive": true, "coverageNote": null, "termsVersion": 2, "version": 3 } ],
  "warnings": [ { "state": "Oyo", "message": "Oyo is switched on, but nothing can be ordered there." } ] } }
```

Requests:

```json
PUT   /admin/delivery/states        { "states": [ { "state": "Lagos", "isActive": true, "version": 1 } ] }
POST  /admin/delivery/areas         { "state": "Lagos", "name": "Ikeja and Maryland", "covers": "Allen, Opebi, Maryland, Ojota", "isActive": true }
POST  /admin/delivery/areas         { "state": "Oyo", "isStatewide": true, "isActive": true }
PATCH /admin/delivery/areas/a1…     { "covers": "Allen, Opebi, Maryland", "changesTerms": true, "version": 1 }
PATCH /admin/delivery/areas/a1…     { "covers": "Allen, Opebi, Maryland and Ojota", "changesTerms": false, "changeNote": "Added \"and\"; same places", "version": 1 }
POST  /admin/delivery/methods       { "name": "Standard", "description": "Delivered by courier", "isActive": true }
PATCH /admin/delivery/methods/m1…   { "isActive": false, "version": 1 }
PUT   /admin/delivery/rates         { "rates": [ { "areaId": "a1…", "methodId": "m1…", "feeKobo": 123400, "minDays": 2, "maxDays": 5, "isActive": true, "version": null } ] }
PUT   /admin/delivery/rates         { "rates": [ { "areaId": "b2…", "methodId": "m1…", "feeKobo": 123400, "minDays": 2, "maxDays": 5, "isActive": true, "courierCoversWholeState": true, "coverageNote": "Confirmed by (courier) on (date)", "version": null } ] }
```

Each returns the saved items with their new versions: 201 when `POST` creates something, otherwise 200. `version` is `null` for a fee that does not exist yet.

`GET /admin/delivery/changes` response:

```json
{ "ok": true, "error": null, "data": { "total": 1, "page": 1, "pageSize": 20, "totalPages": 1, "items": [
  { "id": "c1…", "entity": "rate", "state": "Lagos", "areaId": "a1…", "areaName": "Ikeja and Maryland", "methodId": "m1…", "methodName": "Standard",
    "changeType": "material", "changeNote": null,
    "oldValue": { "feeKobo": 100000, "minDays": 2, "maxDays": 5, "isActive": true, "termsVersion": 1 },
    "newValue": { "feeKobo": 123400, "minDays": 2, "maxDays": 5, "isActive": true, "termsVersion": 2 },
    "actor": { "id": "u1…", "fullName": "Admin" }, "createdAt": "2026-12-27T12:00:00.000Z" } ] } }
```

| Error | When |
| --- | --- |
| 400 `VALIDATION_ERROR` | A rule in section 10 is broken; a fee of 0 without `confirmFree`; a fee above the operational limit; a fee on a statewide fallback switched on without the courier's confirmation; a `changesTerms` or `changeNote` rule in section 11 is broken; more than 50 fees; the same item twice in a list; an unknown field, including attempts to change an area's `state` or `isStatewide` |
| 404 `NOT_FOUND` | The state, area or method does not exist |
| 409 `CONFLICT` | `version` is out of date; the name is taken; the state already has a statewide fallback |

### Revised arrangements (built in checkpoint 7)

`POST /admin/orders/:id/delivery-arrangements` (new, part of D22) saves the record described in section 4. Administrators only. A missing part is 400. An order that is not `confirmed`, `processing` or `shipped` is 409. No field for a fee exists. The exact request is in `api-contract.md`.

### Administrator page (Phase 8)

Built on 2026-12-31: `admin/delivery.html`.

One new page, "Delivery", in the existing style, listing each state with its areas and a fee for each method.

- A state that is on is called "Not ready", not "On", while nothing can be ordered there. It lists what is missing and has a button for the next step: method, then area, then fee.
- Until a method exists, "Add Method" is the main button of the page.
- Adding an area starts with "Named area" or "Whole state". The second says at once that a fee there needs the courier's confirmation.
- Amounts are typed in naira and converted to kobo as whole numbers. The amount is repeated before saving.
- An empty fee reads "not offered". Entering 0 asks "Offer free delivery here?"
- Saving shows what changes, and says "Existing orders keep their fee."
- Editing a text shows old and new side by side and asks "Does this change what customers agree to?" "No" needs a short reason.
- Switching on a statewide fee asks for the courier's confirmation.
- Switching something off says how many options customers lose.
- If another administrator saved first, nothing is overwritten. The page shows their value and asks again.

## 13. Situations

| Situation | What happens |
| --- | --- |
| Customer changes the address during checkout | A new area means new options and a new quote. The old one no longer matches. |
| Zone disabled after the quote | Refused. Current choices are shown; cart and stock unchanged. |
| Fee or delivery days change before the order, up or down | Refused until the customer confirms the new quote |
| Administrator corrects a spelling mistake after the quote | The quote stays valid. The edit and its reason are in the history. |
| A named area is switched on in a state with a fallback | Quotes for the fallback are out of date |
| A fee changes while an order is being saved | One waits for the other. The order is complete before the change, or is refused. |
| Administrator removes a place from an area after the quote | Marked as changing the terms: the customer confirms again |
| Courier stops covering a whole state | The statewide fee is switched off. New orders are refused there; existing ones are unaffected. |
| Express becomes unavailable | Refused if chosen. **Never** switched to another method. |
| Customer sends a fee or total | 400: unknown field |
| Customer chooses a cheaper area on purpose | Accepted, then found by the staff check (section 4) |
| Administrator edits or disables a zone | New orders only. Existing orders show their copy. |
| Administrator tries to delete a zone | Not possible in the API; refused by the database |
| Two administrators edit the same item | The second gets 409 and sees the first one's value |
| One fee in a list of 50 is wrong | None is saved |
| Order request repeated after a change | Returns the first order at its original fee |
| Same key, different area | Refused, as approved for any changed details |
| Payment succeeds after a change | The order keeps its fee and terms |
| Late payment reinstates an expired order | At the original fee, even if the area is now closed. If it cannot be delivered, an administrator cancels it before dispatch, with a full refund. |
| Order cancelled before dispatch | Sections 4 and 8 |
| Someone tries to cancel a dispatched order | Refused (section 4) |
| Refund after dispatch | **Not possible until P6-R1.** The order stays `shipped` or `delivered`. |
| Customer asks for another address after dispatch | Redirected only with agreement, at no extra charge, and recorded (section 4) |
| Address outside coverage | Section 4 |
| Nothing is configured | Nothing can be ordered. This is the starting state. |

## 14. Decisions

### A. Approved by the owner

Recorded on 2026-12-27, also in `project.md`.

| # | Decision | Effect on earlier rules |
| --- | --- | --- |
| **D20** | One flat fee per delivery **area** and method | **Replaces D5a** |
| **D5f** | No free-delivery threshold in version 1 | Unchanged |
| **D21** | A statewide fallback only when the courier confirms coverage of the entire state | New |
| **D23** | Monday to Friday, excluding Nigerian national public holidays. Day 1 is the next working day after confirmation. Estimates are not guarantees. | New |
| **D27** | Material changes need a new confirmation and raise the terms version. Wording edits do not invalidate a quote. Both can be audited. Existing orders keep their terms. | Extends the approved quote |
| **D29** | Proposed figures are not business requirements. Technical limits are fixed; operational limits can be set. | New |
| | Full refunds only; dispatched orders cannot be cancelled; the fee of an order never changes | Unchanged |

### B. Recommendations

**For checkpoint 3: approved by the owner on 2026-12-27, and built**

| # | Recommendation | Section |
| --- | --- | --- |
| **D21**, details | The courier's confirmation is recorded for each method, with a note | 3 |
| **D27**, details | `changesTerms` without a default, a reason for wording-only edits, and automatic versions for fees and fallbacks | 11 |
| **D29**, details | Fee limit ₦1,000,000,000 (technical); 50 fees per request (API safety); optional `DELIVERY_MAX_FEE_KOBO`, no value set | 10 |

**For orders: approved by the owner on 2026-12-27.** All built.

| # | Recommendation | Section |
| --- | --- | --- |
| **D22** | Wrong address: the fee never changes, the order's status decides what is possible, and every revised arrangement is recorded with the customer's answer | 4 |
| **D28** | Administrators may correct the street, landmark, city or phone of an order: before dispatch, at the customer's request, within the same area, recorded. Only correcting the email is approved so far. | 4 |
| **D31** | Delivery rows are locked last. This adds a step to the approved lock order. | 11 |

**Before launch: not approved**

| # | Recommendation | Section |
| --- | --- | --- |
| **D24** | Refund policy for the five cases. Publish it only after P6-R1 and answers to Q1 to Q5. | 8 |
| **D30** | Smallest launch: online prepayment only, standard delivery, pay on delivery off, and no real orders before the refund process and P6-R1 work | 8 |
| **D25** | No collection from a shop | 2 |

### C. Required work in later phases

These are not optional, and not built in checkpoint 3.

| Work | When | Must be done before |
| --- | --- | --- |
| Quote, order copy, lock tests | **Built** (checkpoint 5) | Orders |
| Revised arrangements: record and email | **Built** (checkpoint 7) | Launch |
| Delivery page for administrators (D17) | **Built** (Phase 8) | Launch |
| Refund process for orders before dispatch (already approved) | Phase 6 | Real prepaid orders |
| **P6-R1:** refund after dispatch | Phase 6 | Real prepaid orders |
| **P6-R2:** pay-on-delivery parcel refused | Phase 6 | Offering pay on delivery |

### D. Answers only you or an adviser can give

| # | Question | Needed |
| --- | --- | --- |
| **D26** | How long to wait for a customer who does not answer about their address. No value is assumed and nothing is cancelled automatically; 5 working days is a suggestion. | Before orders are handled |
| **D5b, D5c, D5d** | States and areas; methods; fees and days | Launch |
| **D15** | VAT on delivery (accountant: Q6, Q7) | Launch |
| Q1 to Q5 | Lawyer | Before a refund policy is published |
| | A value for `DELIVERY_MAX_FEE_KOBO`, if you want one | Any time |

None of these blocks checkpoint 3.

"Nationwide Delivery" (home page), "Nationwide delivery across Nigeria" and "Easy returns policy" (announcement bar) must match what you really offer, or be changed.

## 15. Check against the approved design

Every approved decision and every section of `checkout-design.md` that touches delivery:

| Approved | This design | Result |
| --- | --- | --- |
| D1, D2: one store, two roles | Only administrators change delivery | Same |
| D4: guests can order | Areas and fees are public | Same |
| **D5a: one fee per state and method** | One fee per area and method | **Replaced by D20, by the owner** |
| D5e: carrier and tracking number | Not touched | Same |
| D5f: no threshold in version 1 | None | Same |
| D8: product prices include VAT | Subtotal used as shown; nothing added | Same |
| D12: customers cancel own unpaid orders | Paid orders are cancelled by an administrator | Same |
| D14: guest links | Not touched | Same |
| Stock is reserved, released once | Delivery never touches stock | Same |
| Late payments keep the original fee | Section 13 | Same |
| Section 4: address fields | The area is added beside them | Added with D20 |
| Section 5: nothing deleted, all starts inactive or empty, all-or-none lists, conflict for the second administrator | Section 10, section 12 | Same |
| Section 5: only the delivery service writes these tables, and a test compares values with history | The service changes them; a trigger writes the history. The test stays. | Stricter |
| Section 5: order copies name, state, fee and days | Also area, description and terms versions | Added |
| Section 6: quote receives the state; contents of the quote ID | Receives the area; also covers area, days and terms versions | **Changed by D20 and D27** |
| Section 7: ten steps, `total = subtotal + delivery fee` | Step 6 is more detailed and locks the delivery rows | Same steps; **lock is D31** |
| Section 9: states, transitions, full refunds only | No new state. Dispatched orders are never cancelled. Refunds after dispatch are not offered until P6-R1. | Same; **P6-R1 and P6-R2 will need a change** |
| Section 12: lower prices also need confirmation | Also for delivery days and material text changes | Extended by D27 |
| `order_events` in `database-design.md`: type, two values, note, administrator | One more column, `details`, for revised arrangements | **Added with D22** |
| Section 13: list of emails; no address in them | Area left out too. One new email for a revised arrangement. | **Added with D22** |
| Section 14: administrators can correct the email | Address correction would be new | **Added with D28** |
| Section 17, D15: the fee entered is the full amount charged | Same, without any claim about VAT | Same |
| Section 18: endpoints | `?state=` becomes `?areaId=`; areas added; one endpoint for revised arrangements | **Changed by D20; added with D22** |
| Section 22: lock order | One step added at the end | **Extended: D31.** Tested; see section 11. |

**Changed since revision 3**

- Refunds after dispatch were described as available, although the approved states cannot hold them. They now depend on P6-R1, with one gate: no real prepaid orders before it.
- The fee limit is confirmed as kobo and converted. The limit of 200 fees per request was too large for the server and is now 50.
- Fees and statewide fallbacks have terms versions too, and wording edits need a reason.
- Delivery rows are now locked while an order is saved. Reading them without a lock left a small gap.
- Redirecting a parcel has conditions and a record. The record needs one new column, one endpoint and one email.

### Documents to update after approval

- `checkout-design.md`: D5a (replaced by D20), and sections 4, 5, 6, 7, 11, 13, 16, 17, 18 and 22
- `database-design.md`: delivery tables, the order's copy, and `order_events.details`
- `api-contract.md`: the endpoints
- `frontend-integration.md`: the area list, "Product prices include VAT", and the invented fees and claims on current pages

## 16. Implementation sequence

Steps 1 to 4 are done, and 0007 is applied to the local development database.

1. **Migration 0007**, tested on temporary databases first. Applied to the local development database on 2026-12-27.
2. **Delivery service and administrator endpoints,** with tests for permissions, validation, competing edits, all-or-none lists and history.
3. **Public endpoints,** with tests that nothing inactive is shown.
4. **Review:** each protection broken on purpose, full test suites, documentation. Applying 0007 to the development database needs your separate approval.

The later checkpoints are built too: addresses; quote and orders, including the delivery copy, quote rules and lock test; guest access and emails; and order handling for administrators. The administrator page is built too (Phase 8).

## 17. Risks

| Risk | What limits it | What remains |
| --- | --- | --- |
| Customers choose the wrong area | Clear names, confirmation step, staff check | Staff must do the check every time |
| Too many areas or fees to maintain | Start with few | Regular review as courier prices change |
| A wrong fee is saved | Amount repeated before saving, optional limit, history | Orders placed meanwhile keep it |
| A real change is marked as wording only | No default; a reason is required; the history shows it; it can be corrected | A customer may order without seeing the change |
| The courier does not really cover a whole state | Confirmation and note required | The software cannot check it |
| Staff promise a refund or a new address that is not recorded | P6-R1 before launch; required record and email | Agreements made only by phone |
| Refunding every delivery fee | Reasons recorded | The shop bears the cost |
| Estimates read as promises | Wording in section 9 | Q5 |

## 18. Tracked Phase 6 requirements

The approved states in `checkout-design.md`, section 9, cannot describe these two cases. They are **required work, not solved here**. Each needs its own design, your approval, and a new migration, because migration 0006 enforces the present states. They are also listed in `project.md`.

### P6-R1: a refund promised after dispatch

**Gap.** A `shipped` or `delivered` order can be `paid` or `refunded`, with nothing between. A refund that is owed, requested or failed cannot be recorded. The check `check_order_agrees()` in migration 0006 refuses it.

**Depends on this:** refunds in cases 3, 4 and 5 of section 8.

**Must be possible:**

- Record that a full refund is owed, with reason, administrator and time
- Tell apart owed, requested, failed and completed, without ever refunding twice
- Keep unfinished refunds on the administrators' review list
- Leave the order `shipped` or `delivered`, and its stock unchanged
- Add units that come back once, through a stock adjustment

**Smallest likely solution,** to be designed and approved in Phase 6: allow `refund_due` and `refund_pending` for `shipped` and `delivered` orders, with their reservations staying `fulfilled`. The names, the changes between payment states and the rule against refunding twice already exist, so no new state is needed. It must also be decided how a refund recorded by mistake is withdrawn.

**Must be done before** real prepaid orders are **accepted**. (Revision 3 said "dispatched", which was too late.)

### P6-R2: a pay-on-delivery parcel refused at the door

**Gap.** The order stays `shipped` and `unpaid` for ever. It cannot be cancelled, was not delivered, and there is nothing to refund.

**Must be possible:**

- Record a refused or failed delivery, with reason, administrator and time
- Reach a final state that is neither `delivered` nor paid
- Record a new attempt, if the shop allows one
- Return units to stock once, and only when they are physically back and fit to sell
- Show how often this happens, because the shop bears the cost

**Must be done before** pay on delivery is offered (D6).

**Update, 2027-01-01: built** as a status `returned` and a separate, single return of stock (migration 0014). It fits options A and B below and charges nobody. Which of them applies, and how many attempts are made, is still the owner's decision (D32).

**Update, 2026-12-31.** The owner approved pay on delivery for the launch. Everything but this part is built. Until it is, a refused parcel stays `shipped` and `unpaid`; an administrator can add notes and record a new attempt. The policy below **awaits the owner's decision (D32)**.

| Option | What it means | Consequences |
| --- | --- | --- |
| A. The shop bears it | No charge. The order is closed as not delivered. | The shop loses the courier's cost both ways. Simple, and nothing to dispute. |
| B. A, after one new attempt | The customer is contacted; one more attempt if they agree. Then A. | Saves some sales. Up to one more courier fee for each failure. |
| C. The customer owes the return cost | A charge after refusing | Hard to collect: the shop holds no money and no card. The website cannot charge it. Must be stated before ordering, and needs a lawyer's view. |
| D. The delivery fee is paid in advance | Only the goods are paid at the door | Covers part of the loss, but needs online payment or bank transfer first. Not possible for the launch. |

**Recommended: B now, D later.** To limit the loss at launch, the owner can also set a highest order value for pay on delivery, and offer it only where the courier confirms it collects payments.

**What would be built for A or B:** a final order status `returned`, reached only from `shipped` and `unpaid`, with a reason, the administrator and an email without blame; no payment; stock added back separately, once, after someone has checked the goods. It needs a migration, because the database refuses unknown states.

## 19. Details settled while building checkpoint 3

None changes an approved rule.

| Detail | Choice |
| --- | --- |
| Versions | The database sets them, whatever a statement says |
| "Anywhere in" or "Anywhere else in" | "Else" while a named area is **switched on** in the state, even if it offers no method. The words therefore change exactly when the fallback's terms version rises. |
| The fallback's version rises by itself | A database trigger does it. The history says which area caused it, for example: Automatic: the area "Ibadan" was switched on. An administrator with the fallback open must reload it (409). |
| A statewide fee switched off | Its note is cleared, so the database itself demands a new confirmation next time. The history keeps the old note. |
| Fee edits while a statewide fee stays on | No new confirmation; the note is kept |
| Correcting an earlier answer | Only if the newest text edit was called wording. If the terms have risen since, older quotes have already stopped working. |
| `changesTerms: true` with a new text | `changeNote` is optional, and is recorded if sent |
| A request that changes nothing | Succeeds without a new version or history row |
| `name` of a statewide area for administrators | `null`; the page names it from its state |
| The first history entry of a state | Its first change (version 2). The migration added the states, not an administrator. |
| `DELIVERY_MAX_FEE_KOBO` | Applies only to a fee that differs from the saved one, so an old, higher fee can still be switched off |
| Undoing 0007 | Refused once anything has been configured, because it would destroy the history |
| Migration order | 0007, then 0008. The migration tool refuses 0007 if 0008 was applied first; a test proves it. |

## 20. Details settled while building revised arrangements and corrections

None changes an approved rule.

| Detail | Choice |
| --- | --- |
| Customer declines or does not answer | Recorded as `not_applied`. The order, its emails and its status stay as they are. Nothing is cancelled automatically, because D26 is open. |
| Four types | Redirection, new attempt, delivery outside the area, changed estimate: the uses named in section 4 |
| Revised estimate | Counts from the order's confirmation, like the original (D23) |
| "Within the same area", "at the customer's request" | The administrator must confirm both each time. There is no default. |
| State of the address | Cannot be corrected: another state is always another area |
| Email after an address correction | None. Section 4 approves one only for revised arrangements. |
