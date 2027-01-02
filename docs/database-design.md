# Veyora Database Design

Status: `0001_baseline` (the `citext` extension and `set_updated_at()`), `0002_auth` (identity), `0003_catalog` (catalogue and stock), `0004_protect_stock_history`, `0005_cart` (carts), `0006_stock_reservations`, `0007_delivery`, `0008_addresses`, `0009_orders`, `0010_order_access_and_emails`, `0011_order_management`, `0012_restricted_api_role` and `0013_catalogue_versions` are implemented and applied to the local development database (0012 and 0013 on 2027-01-01) and to staging. No production database exists. `0014_returned_orders_and_shop_alerts` is implemented, and applied only where its section says. Everything else is a **proposal**.

## Conventions

- Primary keys are `uuid`. Order numbers are separate, human-readable values.
- Money is `bigint` kobo with a `_kobo` suffix. (`integer` overflows at about ₦21.4 million.)
- Times are `timestamptz`. Statuses are `text` with CHECK constraints, which are simpler to change than enums.
- Foreign keys use `RESTRICT` unless stated otherwise.

## Identity

Implemented in `0002_auth`, and `addresses` in `0008_addresses`.

| Table | Key columns | Rules |
| --- | --- | --- |
| `users` | `email citext`, `password_hash`, `full_name`, `phone`, `role`, `disabled_at` | Unique email. `role` is `customer` or `admin`, default `customer`. Every row has a confirmed email, except in the staging shop under review: `staging.md`. |
| `pending_registrations` | `email`, `password_hash`, `full_name`, `phone`, `token_hash`, `expires_at` | Becomes a `users` row when the emailed link is confirmed. Email is deliberately **not** unique. |
| `sessions` | `token_hash`, `user_id`, `expires_at`, `last_seen_at` | Only the SHA-256 hash is stored. The token itself names its account, sealed with a secret outside the database. Cascades with the user. |
| `admin_sign_in_codes` (0015) | `user_id`, `encrypted_key`, `last_step` | An administrator's second factor. The server's role may only read it and move `last_step` forward. |
| `password_reset_tokens` | `token_hash`, `user_id`, `expires_at`, `used_at` | Single use. Cascades with the user. |
| `rate_limits` | `key` (hashed), `count`, `expires_at` | Fixed-window counters. `UNLOGGED`: losing them in a crash is harmless. |
| `addresses` (0008) | `user_id`, `label`, `recipient_name`, `phone`, `street`, `landmark`, `city`, `state`, `is_default` | Partial unique index: at most one default per user. Cascades with the user. The service keeps exactly one default and at most 20 addresses, locking the user's row (`FOR NO KEY UPDATE`) first. |

There is no separate customer-profile table: the only profile fields are name and phone.

**Why pending registrations are separate.** If an unverified account lived in `users`, someone could register a victim's email with a password they know and wait for the victim to click the link. Here each attempt is independent, and confirming one requires both the emailed token and that attempt's password.

## Catalogue and stock

Implemented in `0003_catalog`; `0004_protect_stock_history` adds one trigger.

| Table | Key columns | Rules |
| --- | --- | --- |
| `categories` | `name`, `slug`, `description`, `image_url`, `sort_order`, `is_active` | Unique slug |
| `products` | `category_id`, `name`, `slug`, `short_description`, `description`, `status`, `is_featured`, `is_new`, `image_fit`, `options jsonb`, `specs jsonb` | Unique slug; status is `draft`, `active` or `archived` |
| `product_images` | `product_id`, `url` or `storage_key`, `alt`, `sort_order` | Exactly one of the two locations. The first image is the primary one. |
| `product_variants` | `product_id`, `sku citext`, `options jsonb`, `options_key` (generated), `price_kobo`, `compare_at_price_kobo`, `on_hand_qty`, `reserved_qty`, `available_qty` (generated), `low_stock_threshold`, `image_id`, `is_active`, `sort_order` | See below |
| `inventory_movements` | `variant_id`, `kind`, `delta`, `qty_before`, `qty_after`, `reason`, `actor_user_id` | Append-only |

### Products and variants

Price, SKU and stock exist **only** on variants, so there is one place to look whatever the product.

- `products.options` is the ordered definition: `[{"name": "Size", "values": ["Small", "Medium"]}, {"name": "Colour", "values": ["Black"]}]`.
- `product_variants.options` holds one value for each: `{"Size": "Small", "Colour": "Black"}`.
- A product without options has `[]` and one default variant with `{}`. Deactivated variants from earlier options may also remain.
- A new kind of option (material, capacity) is new data, not a schema change.

Separate option and value tables were considered. They cannot express "no duplicate combination" as a constraint, and options are never queried across products. If the shop later filters by colour, a GIN index on `options` supports it.

| Rule | Enforced by |
| --- | --- |
| SKU unique across the whole shop, ignoring case | Unique constraint on a `citext` column |
| No duplicate combination in a product, ignoring case | Unique constraint on `(product_id, options_key)`; also allows only one variant without options. The service first tidies spaces and accents, so values that look the same are the same. |
| Variant options match the product's definition | Service, while holding a lock on the product |
| Variant image belongs to the same product | Composite foreign key |
| Price above 0; compare-at price above price | CHECK |
| Stock never negative | CHECK, and a row lock in the service |

Both unique constraints are deferrable, so two variants can swap SKUs or options in one save.

### Stock movements

Stock is three quantities: on hand (physical), reserved, and available. Migration 0006 introduced them (see below).

Every stock change goes through one function: it locks the variant, updates the quantity and writes the movement in the same transaction. Triggers refuse UPDATE, DELETE and TRUNCATE on movements, and a CHECK ensures `qty_after = qty_before + delta`. Kinds are `initial`, `addition`, `reduction` and `correction`.

The database refuses a quantity that differs from the total of its movements. One limit: the role that owns the tables can disable triggers. The server therefore uses a role that does not own them (0012).

### Archiving and deletion

| Item | Behaviour |
| --- | --- |
| Product | Deleted only if no variant has stock history; otherwise archived. Anything that has been ordered has stock history, so it is always archived. |
| Variant | Removing it from a product deletes it if it has no stock history; otherwise it is deactivated. |
| Category | Cannot be deleted while any product uses it, including archived ones |
| Image | Only this product's row is deleted, and variants using it go back to no image. The uploaded **file** is kept: other products may use it, and past orders will. |
| User | Never deleted while referenced by a movement; disable instead |

An active product must have at least one active variant.

## Cart

Implemented in `0005_cart`. The rules behind it are in `backend-architecture.md`, under Cart.

| Table | Key columns | Rules |
| --- | --- | --- |
| `carts` | `user_id` or `guest_token_hash`, `expires_at` | CHECK: either an account's cart, which never expires, or a guest's, which always does. One cart per account. Only the SHA-256 hash of a guest token is stored. |
| `cart_items` | `cart_id`, `variant_id`, `quantity`, `price_when_added_kobo` | Primary key `(cart_id, variant_id)`, so a variant cannot appear twice. Quantity is 1 to 999. |
| `cart_add_requests` | `cart_id`, `key`, `variant_id`, `quantity` | Remembers "add" requests for a day, so a retry is not counted twice |

- `price_when_added_kobo` only drives the "price changed" notice. It is never used to calculate anything.
- Names, prices and stock are not copied into the cart. They are read from the catalogue each time.
- Archiving a product or deactivating a variant leaves cart rows in place; they are reported as unavailable. If a variant is ever deleted, its cart rows go with it, so a cart never points at something missing and never blocks an admin.
- Deleting a user deletes their cart.

## Delivery, orders and reservations (Phase 5)

Behaviour is described in `checkout-design.md`. Migrations are split, so that each checkpoint adds only what it can test.

**Migration 0006, stock and reservations.** Applied to the development database on 2026-12-27. It contains the change to `product_variants`, `stock_reservations`, the stock history changes, and only these columns: `orders` (`status`, `payment_status`, `pay_on_delivery`, `cancel_reason`) and `order_items` (`order_id`, `variant_id`, `quantity`). The rest follows in later migrations.

**Migration 0009, orders.** Applied to the development database on 2026-12-27. It adds the customer, address, delivery copy, prices, deadline and request key to `orders`, the product copy to `order_items`, and `order_events`.

**Migration 0010, guest access and emails.** Applied to the development database on 2026-12-27. It adds `order_access` and `order_emails`, and the event `cancel_requested`. Triggers refuse links for account orders and cancellation links for orders that are paid or not pending, refuse changes to a token, and delete cancellation links when an order moves on. Existing orders are not touched. It can be undone only until the first link, order email or request to cancel exists.

**Migration 0011, order management.** Applied to the local development database on 2026-12-31.

| Added | Why |
| --- | --- |
| `orders.carrier_name`, `tracking_number`, and a CHECK that dispatched orders have both | D5e |
| `orders.version`, raised by trigger | Nobody acts on an order that has changed since they looked |
| Indexes on `created_at` and on `(status, created_at)` | The administrators' list |
| `keep_order_terms()` replaced | Permits only the approved corrections: address and phone before dispatch, and a guest's email. Prices, fee, delivery terms, name and state stay fixed. |
| `order_events.details` and seven kinds of event, each with its CHECKs | Old and new values, reasons, and the parts of a revised arrangement (D22, D28) |
| Trigger `orders_correction_recorded`, checked when a transaction is saved | An address, email or dispatch detail cannot change without its history entry |
| `order_emails.attempts_before`, two kinds, and an index on failed emails | Sending again with new attempts; the "shipped" and "delivery changed" emails |

Existing orders are not touched. It refuses to run if a dispatched order without a carrier exists. It can be undone only until an administrator has managed an order.

| Table | Key columns | Rules |
| --- | --- | --- |
| `delivery_states` (0007) | `state`, `is_active` | The 37 names, all inactive at first |
| `delivery_areas` (0007) | `state`, `name`, `covers`, `is_statewide`, `terms_version`, `change_note`, `is_active` | Unique name per state; at most one statewide area per state. Starts empty. |
| `delivery_methods` (0007) | `name`, `description`, `sort_order`, `terms_version`, `change_note`, `is_active` | Unique name. Starts empty. |
| `delivery_rates` (0007) | `area_id`, `method_id`, `fee_kobo`, `min_days`, `max_days`, `terms_version`, `coverage_note`, `is_active` | One per area and method; fee 0 to 100,000,000,000 kobo; 1 to 365 days. Starts empty. |
| `delivery_changes` (0007) | `entity`, `state`, `area_id`, `method_id`, `version`, `change_type`, `change_note`, `old_value`, `new_value`, `actor_user_id` | Written by trigger. Append-only. |
| `product_variants` (change) | `stock_qty` renamed `on_hand_qty`; new `reserved_qty`; `available_qty` generated | CHECK: `0 <= reserved_qty <= on_hand_qty` |
| `orders` (0006, 0009, 0011) | `order_number`; `user_id` or `guest_token_hash`; `request_key`, `request_hash`; `customer_*`; `shipping_street`, `shipping_landmark`, `shipping_city`; `delivery_*` (state, area, method, days, terms versions, fee); `payment_method`, `expires_at`; `subtotal_kobo`, `total_kobo`; `status`, `payment_status`, `cancel_reason` | Exactly one owner. Unique order number, and unique request key per owner. CHECK: the total adds up; a prepaid order has a deadline. Triggers: the subtotal equals the items; after placing, only the three state columns change, and only as permitted; 0011 adds dispatch details and the approved corrections. The address's state is `delivery_state`, stored once. `carrier_name`, `tracking_number`, `version`. |
| `order_items` (0006, 0009) | `order_id`, `variant_id`, `quantity`, copies of `product_name`, `sku`, `options`, image and `unit_price_kobo`; `line_total_kobo` generated | Cannot be changed |
| `stock_reservations` (0006) | `order_item_id`, `variant_id`, `quantity`, `status` | At most one not released per order item. Trigger: only permitted changes. |
| `order_events` (0009 to 0011) | `order_id`, `kind`, `from_value`, `to_value`, `note`, `details`, `actor_kind`, `actor_user_id` | Append-only. Placed once. Customers and administrators are named; guests and the system are not. |
| `order_access` (0010) | `order_id`, `token_hash`, `kind`, `expires_at`, `first_used_at` | View link 30 days, view cookie 24 hours, cancellation link 30 minutes and once. Hashes only. |
| `order_emails` (0010) | `order_id`, `kind`, `event_id`, `status` (due, sent, failed, skipped), `attempts`, `next_attempt_at`, `last_error` | Saved in the transaction of the event that causes it; at most one per event. Holds no token, text or address. |

The first four delivery tables also have `version`, which the database raises with every change, and `updated_by`. Triggers refuse deletion, write the history, raise the terms versions of fees, and renew a statewide area's terms when a named area beside it is switched on or off or materially changed. Columns, rules and reasons: `delivery-design.md`, sections 10, 11 and 19.

`inventory_movements` gains `reserved_delta`, `reserved_before`, `reserved_after`, `reservation_id` and the kinds `order_reserved`, `order_released` and `sale`. Existing columns keep meaning on hand, and existing rows are not rewritten. A CHECK for each kind replaces `delta <> 0`, and the administrator becomes optional for the first two new kinds only. Partial unique indexes allow each reservation one opening movement and one closing movement (`order_released` or `sale`), so stock cannot be returned twice.

Two checks run when each transaction is saved, and refuse all of it if they fail. One compares a variant's `on_hand_qty` and `reserved_qty` with the totals of its history, so neither can change without the other. The other checks that order, payment, reservations and stock history agree. The states and allowed combinations are in `checkout-design.md`, section 9.

## Access rights (0012)

`0012_restricted_api_role` creates the role `veyora_api`, gives it only the rights the server uses, and turns on Row Level Security for every table. What it protects is in `security.md`, under Database access. **A migration that adds a table must also grant rights on it, turn on Row Level Security and add the policy;** a test fails otherwise. It can be undone at any time; the role itself stays.

## Catalogue versions (0013)

`0013_catalogue_versions` adds `version` to `products` and `categories`, raised by trigger with every change, so that an administrator with an outdated page is told instead of overwriting someone else's work. It can be undone at any time.

## Sign-in codes and the check of returned stock (0015)

`0015_sign_in_codes_and_restock_check`, built on 2027-01-01. **Applied only to test databases;** the client demonstration gets it at its next start. Hosted databases need the owner's approval.

- `admin_sign_in_codes`: see `security.md`, "Administrators".
- 0014 compared what an order says came back with the stock history only when stock moved. So an entry `restocked` without any movement was accepted. A deferred trigger on `order_events` now checks the entry itself: the order is returned, and the units sent and returned agree for each item. The migration refuses to run if such a false entry exists.

## Returned orders and alerts to the shop (0014)

`0014_returned_orders_and_shop_alerts`, built on 2027-01-01. **Applied only to the client demonstration and to test databases:** not to the development database, staging or a real shop. It adds no table and no rights.

| Added | Why |
| --- | --- |
| Order status `returned`, only from `shipped`, pay on delivery and unpaid | P6-R2 in `delivery-design.md` |
| Movement `order_returned`, and the event `restocked` | Units that are back and fit to sell. Unique indexes allow one for each reservation and one for each order, and `check_order_agrees()` refuses more than was sent, or anything that differs from the event. So stock cannot be added twice, even by wrong code. |
| Emails `order_returned` and `shop_new_order` | One event may now cause one email to the customer and one to the shop |

It can be undone until an order is returned or an alert exists.

## Payments (outline, Phase 6)

Refunds follow section 9 of `checkout-design.md`, and late payments section 10.

| Table | Key columns | Rules |
| --- | --- | --- |
| `payments` | `order_id`, `provider`, `reference`, `amount_kobo`, `status`, `provider_transaction_id`, `verified_at` | Unique reference. No card data. |
| `payment_events` | `provider`, `event_key`, `payload jsonb`, `processed_at` | Unique event key makes webhook handling idempotent |
| `payment_reviews` | `payment_id`, `reason`, `status`, `outcome`, `note`, `closed_by` | One open review per payment. Closed by a confirmed refund or by reinstating the order. |
| `refunds` | `payment_id`, `request_key`, `amount_kobo`, `status`, `method`, `provider_reference`, `reason`, `recorded_by` | Full amount only in version 1. Unique request key. At most one per payment that has not failed. |

## Other proposed tables

| Table | Purpose |
| --- | --- |
| `contact_messages` | Contact form submissions |
| `audit_logs` | Admin changes to products, prices and payments. Delivery changes, stock and orders have their own history. |

## Considered and left out

- **Discounts and promotions:** no page uses them. The design spec recommends keeping them out of v1. Compare-at price covers sale display.
- **Tax:** product prices include VAT (D8), so nothing calculates or adds it.
- **A separate shipments table:** each order has one carrier name and tracking number (D5e), so they are columns on `orders`.
- **Free-delivery thresholds:** not in version 1 (D5f).
- **Notifications and permission tables:** nothing reads them, and two roles do not need a permission matrix.

## Main indexes

In place: `products (category_id)`, `products (status, created_at desc)`, `inventory_movements (variant_id, created_at desc)`, `(created_at desc)` and `(actor_user_id)`, `sessions (user_id)`, `carts (expires_at)` for guests, `cart_items (variant_id)`. A product's variants are found through the unique constraint on `(product_id, options_key)`.

In 0009: `orders (user_id, created_at desc)`, `orders (customer_email, created_at desc)` for guests, `orders (expires_at)` for pending orders, and the delivery links. In 0011: `orders (created_at desc)`, `orders (status, created_at desc)` and failed `order_emails`. Search starts with `ILIKE`; add a trigram index when the catalogue is large enough to need it.
