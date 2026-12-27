# Veyora Database Design

Status: `0001_baseline` (the `citext` extension and `set_updated_at()`), `0002_auth` (identity), `0003_catalog` (catalogue and stock), `0004_protect_stock_history` and `0005_cart` (carts) are implemented. Everything else is a **proposal**.

## Conventions

- Primary keys are `uuid`. Order numbers are separate, human-readable values.
- Money is `bigint` kobo with a `_kobo` suffix. (`integer` overflows at about ₦21.4 million.)
- Times are `timestamptz`. Statuses are `text` with CHECK constraints, which are simpler to change than enums.
- Foreign keys use `RESTRICT` unless stated otherwise.

## Identity

Implemented in `0002_auth`, except `addresses`.

| Table | Key columns | Rules |
| --- | --- | --- |
| `users` | `email citext`, `password_hash`, `full_name`, `phone`, `role`, `disabled_at` | Unique email. `role` is `customer` or `admin`, default `customer`. Every row has a confirmed email. |
| `pending_registrations` | `email`, `password_hash`, `full_name`, `phone`, `token_hash`, `expires_at` | Becomes a `users` row when the emailed link is confirmed. Email is deliberately **not** unique. |
| `sessions` | `token_hash`, `user_id`, `expires_at`, `last_seen_at` | Only the SHA-256 hash is stored. Cascades with the user. |
| `password_reset_tokens` | `token_hash`, `user_id`, `expires_at`, `used_at` | Single use. Cascades with the user. |
| `rate_limits` | `key` (hashed), `count`, `expires_at` | Fixed-window counters. `UNLOGGED`: losing them in a crash is harmless. |
| `addresses` (proposed, Phase 5) | `user_id`, `label`, `recipient_name`, `phone`, `street`, `landmark`, `city`, `state`, `is_default` | Partial unique index: one default per user |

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

The database refuses a quantity that differs from the total of its movements. One limit: the role that owns the tables can disable triggers. Phase 10 therefore runs the API with a role that does not own them.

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

## Delivery, orders and reservations (proposed, Phase 5)

Behaviour is described in `checkout-design.md`. Migrations are split, so that each checkpoint adds only what it can test.

**Migration 0006, stock and reservations.** Applied to the development database on 2026-12-27. It contains the change to `product_variants`, `stock_reservations`, the stock history changes, and only these columns: `orders` (`status`, `payment_status`, `pay_on_delivery`, `cancel_reason`) and `order_items` (`order_id`, `variant_id`, `quantity`). The rest of this table follows in later migrations, before anyone can place an order.

| Table | Key columns | Rules |
| --- | --- | --- |
| `delivery_states` | `state`, `is_active` | The 37 names, all inactive at first |
| `delivery_methods` | `name`, `description`, `sort_order`, `is_active` | Deactivated, never deleted. Starts empty. |
| `delivery_rates` | `method_id`, `state`, `fee_kobo`, `min_days`, `max_days`, `is_active` | Unique per method and state; fee 0 or more. Starts empty. |
| `delivery_changes` | `entity`, `old_value`, `new_value`, `actor_user_id` | Append-only, by trigger |
| `product_variants` (change) | `stock_qty` renamed `on_hand_qty`; new `reserved_qty`; `available_qty` generated | CHECK: `0 <= reserved_qty <= on_hand_qty` |
| `orders` | `order_number`, `user_id` (null for guests), contact fields, `shipping_address jsonb`, `status`, `payment_status`, `payment_method`, `delivery_method_id`, copies of delivery name, fee and days, `carrier_name`, `tracking_number`, `subtotal_kobo`, `total_kobo`, notes, `request_key_hash`, `expires_at`, `cancel_reason` | Unique order number and request key. CHECK: total adds up; `shipped` and `delivered` need carrier and tracking number. Triggers: amounts and delivery copy cannot change; only permitted status changes. |
| `order_items` | `order_id`, `variant_id`, copies of SKU, name, options, image and unit price, `quantity`, `line_total_kobo` | CHECK: line total = price x quantity. Cannot be changed. |
| `stock_reservations` | `order_item_id`, `variant_id`, `quantity`, `status` | At most one not released per order item. Trigger: only permitted changes. |
| `order_events` | `order_id`, `kind`, `from_value`, `to_value`, `note`, `actor_user_id` | Append-only |
| `order_access` | `order_id`, `token_hash`, `kind`, `expires_at`, `first_used_at` | View link 30 days, view cookie 24 hours, cancellation link 30 minutes and once. Hashes only. |
| `order_emails` | `order_id`, `kind`, `status`, `attempts`, `next_attempt_at` | Saved with the order; holds no token |

`inventory_movements` gains `reserved_delta`, `reserved_before`, `reserved_after`, `reservation_id` and the kinds `order_reserved`, `order_released` and `sale`. Existing columns keep meaning on hand, and existing rows are not rewritten. A CHECK for each kind replaces `delta <> 0`, and the administrator becomes optional for the first two new kinds only. Partial unique indexes allow each reservation one opening movement and one closing movement (`order_released` or `sale`), so stock cannot be returned twice.

Two checks run when each transaction is saved, and refuse all of it if they fail. One compares a variant's `on_hand_qty` and `reserved_qty` with the totals of its history, so neither can change without the other. The other checks that order, payment, reservations and stock history agree. The states and allowed combinations are in `checkout-design.md`, section 9.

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

Proposed: `orders (user_id, created_at desc)`, `orders (status, created_at desc)`, `orders (expires_at)` for pending orders, `stock_reservations (variant_id)` for those not released. Search starts with `ILIKE`; add a trigram index when the catalogue is large enough to need it.
