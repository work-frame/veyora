-- Design: docs/checkout-design.md, sections 4 to 11.
-- Up Migration

SET LOCAL lock_timeout = '5s';
LOCK TABLE orders, order_items IN ACCESS EXCLUSIVE MODE;

-- No endpoint has ever created an order. If one exists, its customer and prices are unknown.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM orders) THEN
    RAISE EXCEPTION 'Orders exist without a customer or prices: look into them before applying this migration';
  END IF;
END;
$$;

-- 1. What an order keeps: its own copy of everything the customer agreed to.

ALTER TABLE orders
  -- Year, month and six characters without look-alikes. Does not reveal how many orders there are.
  ADD COLUMN order_number text NOT NULL CONSTRAINT orders_order_number_key UNIQUE
    CHECK (order_number ~ '^VYR-[0-9]{4}-[2-9A-HJKMNP-Z]{6}$'),
  -- Who ordered: an account, or the browser that held the guest cart.
  ADD COLUMN user_id uuid REFERENCES users (id) ON DELETE RESTRICT,
  ADD COLUMN guest_token_hash bytea CHECK (length(guest_token_hash) = 32),
  ADD CONSTRAINT orders_one_owner CHECK (num_nonnulls(user_id, guest_token_hash) = 1),
  -- Repeating a request returns the same order. A key counts only together with its owner.
  ADD COLUMN request_key text NOT NULL CHECK (length(request_key) BETWEEN 1 AND 100),
  ADD COLUMN request_hash bytea NOT NULL CHECK (length(request_hash) = 32),
  ADD CONSTRAINT orders_user_request_key UNIQUE (user_id, request_key),
  ADD CONSTRAINT orders_guest_request_key UNIQUE (guest_token_hash, request_key),

  ADD COLUMN customer_name text NOT NULL CHECK (length(customer_name) BETWEEN 2 AND 120),
  ADD COLUMN customer_email citext NOT NULL CHECK (length(customer_email) BETWEEN 3 AND 254),
  ADD COLUMN customer_phone text NOT NULL CHECK (length(customer_phone) BETWEEN 1 AND 30),
  ADD COLUMN shipping_street text NOT NULL CHECK (length(shipping_street) BETWEEN 5 AND 200),
  ADD COLUMN shipping_landmark text NOT NULL CHECK (length(shipping_landmark) <= 200),
  ADD COLUMN shipping_city text NOT NULL CHECK (length(shipping_city) BETWEEN 2 AND 100),
  ADD COLUMN customer_note text NOT NULL CHECK (length(customer_note) <= 500),

  -- The address's state is delivery_state, stored once, so the two cannot differ.
  ADD COLUMN delivery_state text NOT NULL,
  ADD COLUMN delivery_area_id uuid NOT NULL REFERENCES delivery_areas (id) ON DELETE RESTRICT,
  ADD COLUMN delivery_area_name text NOT NULL,
  ADD COLUMN delivery_area_covers text NOT NULL,
  ADD COLUMN delivery_area_terms integer NOT NULL,
  ADD COLUMN delivery_method_id uuid NOT NULL REFERENCES delivery_methods (id) ON DELETE RESTRICT,
  ADD COLUMN delivery_method_name text NOT NULL,
  ADD COLUMN delivery_method_description text NOT NULL,
  ADD COLUMN delivery_method_terms integer NOT NULL,
  ADD COLUMN delivery_rate_terms integer NOT NULL,
  ADD COLUMN delivery_min_days integer NOT NULL,
  ADD COLUMN delivery_max_days integer NOT NULL,
  ADD CONSTRAINT orders_delivery_days_valid CHECK (1 <= delivery_min_days AND delivery_min_days <= delivery_max_days),

  ADD COLUMN payment_method text NOT NULL CHECK (length(payment_method) BETWEEN 1 AND 40),
  ADD COLUMN payment_method_name text NOT NULL CHECK (length(payment_method_name) BETWEEN 1 AND 100),
  -- Unpaid after this, the order is cancelled and its stock released.
  ADD COLUMN expires_at timestamptz,
  ADD CONSTRAINT orders_prepaid_expires CHECK (pay_on_delivery OR expires_at IS NOT NULL),

  -- Whole kobo. Product prices include VAT; nothing is added here.
  ADD COLUMN subtotal_kobo bigint NOT NULL CHECK (subtotal_kobo > 0),
  ADD COLUMN delivery_fee_kobo bigint NOT NULL CHECK (delivery_fee_kobo >= 0),
  ADD COLUMN total_kobo bigint NOT NULL,
  ADD CONSTRAINT orders_total_adds_up CHECK (total_kobo = subtotal_kobo + delivery_fee_kobo);

CREATE INDEX orders_user_idx ON orders (user_id, created_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX orders_guest_email_idx ON orders (customer_email, created_at DESC) WHERE user_id IS NULL;
CREATE INDEX orders_expiry_idx ON orders (expires_at) WHERE status = 'pending';
CREATE INDEX orders_delivery_area_idx ON orders (delivery_area_id);
CREATE INDEX orders_delivery_method_idx ON orders (delivery_method_id);

ALTER TABLE order_items
  ADD COLUMN product_name text NOT NULL,
  ADD COLUMN sku text NOT NULL,
  ADD COLUMN options jsonb NOT NULL,
  -- As in product_images: a web address, an uploaded file, or no image at all.
  ADD COLUMN image_url text,
  ADD COLUMN image_storage_key text,
  ADD CONSTRAINT order_items_one_image CHECK (num_nonnulls(image_url, image_storage_key) <= 1),
  ADD COLUMN unit_price_kobo bigint NOT NULL CHECK (unit_price_kobo > 0),
  ADD COLUMN line_total_kobo bigint NOT NULL GENERATED ALWAYS AS (unit_price_kobo * quantity) STORED;

-- 2. After it is placed, only the state of an order changes. Columns added later are
--    protected too, until a migration permits changing them.

CREATE FUNCTION keep_order_terms() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  may_change constant text[] := ARRAY['status', 'payment_status', 'cancel_reason', 'updated_at'];
BEGIN
  IF to_jsonb(NEW) - may_change <> to_jsonb(OLD) - may_change THEN
    RAISE EXCEPTION 'The terms of an order cannot change after it is placed';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER orders_keep_terms BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION keep_order_terms();

-- When the transaction is saved, the subtotal must be the sum of the items.
CREATE FUNCTION check_order_subtotal() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  wrong text;
BEGIN
  SELECT o.order_number INTO wrong FROM orders o
  WHERE o.id = (to_jsonb(NEW) ->> CASE TG_TABLE_NAME WHEN 'orders' THEN 'id' ELSE 'order_id' END)::uuid
    AND o.subtotal_kobo IS DISTINCT FROM (SELECT sum(i.line_total_kobo) FROM order_items i WHERE i.order_id = o.id);
  IF FOUND THEN
    RAISE EXCEPTION 'The subtotal of % is not the sum of its items', wrong;
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER orders_subtotal AFTER INSERT ON orders
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_order_subtotal();
CREATE CONSTRAINT TRIGGER order_items_subtotal AFTER INSERT ON order_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_order_subtotal();

-- 3. What happened to each order, when, and by whom.

CREATE TABLE order_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id      uuid NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  kind          text NOT NULL CHECK (kind IN ('placed', 'status', 'payment')),
  from_value    text,
  to_value      text,
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  actor_kind    text NOT NULL CHECK (actor_kind IN ('customer', 'guest', 'administrator', 'system')),
  actor_user_id uuid REFERENCES users (id) ON DELETE RESTRICT,
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT order_events_values_match_kind CHECK (
    CASE WHEN kind = 'placed' THEN num_nonnulls(from_value, to_value) = 0
      ELSE num_nonnulls(from_value, to_value) = 2 AND from_value <> to_value END
  ),
  CONSTRAINT order_events_names_its_actor CHECK ((actor_kind IN ('customer', 'administrator')) = (actor_user_id IS NOT NULL))
);
CREATE INDEX order_events_order_idx ON order_events (order_id, created_at);
CREATE UNIQUE INDEX order_events_placed_once_idx ON order_events (order_id) WHERE kind = 'placed';
CREATE TRIGGER order_events_append_only BEFORE UPDATE OR DELETE ON order_events
  FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE TRIGGER order_events_no_truncate BEFORE TRUNCATE ON order_events
  FOR EACH STATEMENT EXECUTE FUNCTION reject_change();

-- Down Migration

-- Loses nothing, because it refuses to run once an order exists.
SET LOCAL lock_timeout = '5s';
LOCK TABLE orders, order_items IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM orders) THEN
    RAISE EXCEPTION 'Orders exist: undoing this migration would destroy their customers and prices';
  END IF;
END;
$$;
DROP TABLE order_events;
DROP TRIGGER order_items_subtotal ON order_items;
DROP TRIGGER orders_subtotal ON orders;
DROP TRIGGER orders_keep_terms ON orders;
DROP FUNCTION check_order_subtotal();
DROP FUNCTION keep_order_terms();
ALTER TABLE order_items
  DROP CONSTRAINT order_items_one_image,
  DROP COLUMN product_name, DROP COLUMN sku, DROP COLUMN options, DROP COLUMN image_url, DROP COLUMN image_storage_key,
  DROP COLUMN line_total_kobo, DROP COLUMN unit_price_kobo;
ALTER TABLE orders
  DROP CONSTRAINT orders_one_owner, DROP CONSTRAINT orders_total_adds_up,
  DROP CONSTRAINT orders_prepaid_expires, DROP CONSTRAINT orders_delivery_days_valid,
  DROP COLUMN order_number, DROP COLUMN user_id, DROP COLUMN guest_token_hash, DROP COLUMN request_key, DROP COLUMN request_hash,
  DROP COLUMN customer_name, DROP COLUMN customer_email, DROP COLUMN customer_phone,
  DROP COLUMN shipping_street, DROP COLUMN shipping_landmark, DROP COLUMN shipping_city, DROP COLUMN customer_note,
  DROP COLUMN delivery_state, DROP COLUMN delivery_area_id, DROP COLUMN delivery_area_name, DROP COLUMN delivery_area_covers,
  DROP COLUMN delivery_area_terms, DROP COLUMN delivery_method_id, DROP COLUMN delivery_method_name,
  DROP COLUMN delivery_method_description, DROP COLUMN delivery_method_terms, DROP COLUMN delivery_rate_terms,
  DROP COLUMN delivery_min_days, DROP COLUMN delivery_max_days,
  DROP COLUMN payment_method, DROP COLUMN payment_method_name, DROP COLUMN expires_at,
  DROP COLUMN subtotal_kobo, DROP COLUMN delivery_fee_kobo, DROP COLUMN total_kobo;
