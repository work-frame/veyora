-- Up Migration

-- Give up rather than queue behind a running request and block the whole shop.
SET LOCAL lock_timeout = '5s';
LOCK TABLE product_variants, inventory_movements IN ACCESS EXCLUSIVE MODE;

-- Stock that disagrees with its history must be looked into, not carried over.
DO $$
DECLARE wrong text;
BEGIN
  SELECT string_agg(sku::text, ', ' ORDER BY sku) INTO wrong
  FROM (
    SELECT v.sku FROM product_variants v LEFT JOIN inventory_movements m ON m.variant_id = v.id
    GROUP BY v.id HAVING v.stock_qty <> coalesce(sum(m.delta), 0)
  ) AS mismatched;
  IF wrong IS NOT NULL THEN
    RAISE EXCEPTION 'Stock does not match its history for: %', wrong;
  END IF;
END;
$$;

-- 1. Three quantities. Nothing is reserved yet, so today's stock is what is on hand.

ALTER TABLE product_variants RENAME COLUMN stock_qty TO on_hand_qty;
ALTER TABLE product_variants
  ADD COLUMN reserved_qty  integer NOT NULL DEFAULT 0,
  ADD COLUMN available_qty integer NOT NULL GENERATED ALWAYS AS (on_hand_qty - reserved_qty) STORED,
  ADD CONSTRAINT product_variants_stock_reserved_within_on_hand CHECK (reserved_qty BETWEEN 0 AND on_hand_qty);

-- 2. Orders: only what reservations depend on. Later migrations add the customer,
--    address, delivery, prices and history, before any order can be placed.

CREATE TABLE orders (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status          text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled')),
  payment_status  text NOT NULL
    CHECK (payment_status IN ('unpaid', 'pending', 'failed', 'paid', 'refund_due', 'refund_pending', 'refunded')),
  pay_on_delivery boolean NOT NULL DEFAULT false,
  cancel_reason   text CHECK (cancel_reason IN ('customer', 'administrator', 'expired', 'provider_refund')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT orders_unpaid_on_delivery_only CHECK (payment_status <> 'unpaid' OR pay_on_delivery),
  CONSTRAINT orders_cancelled_with_reason CHECK ((status = 'cancelled') = (cancel_reason IS NOT NULL))
);
CREATE TRIGGER orders_set_updated_at BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE order_items (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id   uuid NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  variant_id uuid NOT NULL REFERENCES product_variants (id) ON DELETE RESTRICT,
  quantity   integer NOT NULL CHECK (quantity BETWEEN 1 AND 999),
  UNIQUE (order_id, variant_id),
  -- Target for the reservation foreign key below.
  UNIQUE (id, variant_id, quantity)
);
CREATE INDEX order_items_variant_id_idx ON order_items (variant_id);

-- 3. Reservations.

CREATE TABLE stock_reservations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id uuid NOT NULL,
  variant_id    uuid NOT NULL,
  quantity      integer NOT NULL,
  status        text NOT NULL CHECK (status IN ('held', 'committed', 'fulfilled', 'released')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  -- Always the same variant and quantity as the item.
  CONSTRAINT stock_reservations_item_fkey FOREIGN KEY (order_item_id, variant_id, quantity)
    REFERENCES order_items (id, variant_id, quantity) ON DELETE RESTRICT,
  -- Target for the movement foreign key below.
  UNIQUE (id, variant_id)
);
-- A reinstated order gets a new reservation, but never two that count.
CREATE UNIQUE INDEX stock_reservations_one_current_idx ON stock_reservations (order_item_id) WHERE status <> 'released';
CREATE INDEX stock_reservations_item_idx ON stock_reservations (order_item_id);
CREATE INDEX stock_reservations_reserved_idx ON stock_reservations (variant_id) WHERE status IN ('held', 'committed');
CREATE TRIGGER stock_reservations_set_updated_at BEFORE UPDATE ON stock_reservations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 4. Stock history. No existing row is changed: delta, qty_before and qty_after
--    keep meaning "on hand", and nothing was reserved when those rows were written.

ALTER TABLE inventory_movements
  ADD COLUMN reserved_delta  integer NOT NULL DEFAULT 0,
  ADD COLUMN reserved_before integer NOT NULL DEFAULT 0,
  ADD COLUMN reserved_after  integer NOT NULL DEFAULT 0,
  ADD COLUMN reservation_id  uuid,
  ALTER COLUMN actor_user_id DROP NOT NULL,
  DROP CONSTRAINT inventory_movements_kind_check,
  DROP CONSTRAINT inventory_movements_delta_check;
-- From now on every new row must state them.
ALTER TABLE inventory_movements
  ALTER COLUMN reserved_delta DROP DEFAULT,
  ALTER COLUMN reserved_before DROP DEFAULT,
  ALTER COLUMN reserved_after DROP DEFAULT,
  ADD CONSTRAINT inventory_movements_reserved_balance CHECK (reserved_after = reserved_before + reserved_delta),
  ADD CONSTRAINT inventory_movements_reserved_before_valid CHECK (reserved_before BETWEEN 0 AND qty_before),
  ADD CONSTRAINT inventory_movements_reserved_after_valid CHECK (reserved_after BETWEEN 0 AND qty_after),
  ADD CONSTRAINT inventory_movements_kind_rules CHECK (
    CASE
      WHEN kind IN ('initial', 'addition', 'reduction', 'correction')
        THEN delta <> 0 AND reserved_delta = 0 AND reservation_id IS NULL AND actor_user_id IS NOT NULL
      WHEN kind = 'order_reserved' THEN delta = 0 AND reserved_delta > 0 AND reservation_id IS NOT NULL
      WHEN kind = 'order_released' THEN delta = 0 AND reserved_delta < 0 AND reservation_id IS NOT NULL
      WHEN kind = 'sale'
        THEN delta < 0 AND reserved_delta = delta AND reservation_id IS NOT NULL AND actor_user_id IS NOT NULL
      ELSE false
    END
  ),
  ADD CONSTRAINT inventory_movements_reservation_fkey FOREIGN KEY (reservation_id, variant_id)
    REFERENCES stock_reservations (id, variant_id) ON DELETE RESTRICT;
-- For the check in part 8, which would otherwise read the whole history.
CREATE INDEX inventory_movements_reservation_idx ON inventory_movements (reservation_id) WHERE reservation_id IS NOT NULL;
-- Each reservation is opened once and closed once, so stock cannot be returned twice.
CREATE UNIQUE INDEX inventory_movements_opened_once_idx ON inventory_movements (reservation_id) WHERE kind = 'order_reserved';
CREATE UNIQUE INDEX inventory_movements_closed_once_idx ON inventory_movements (reservation_id) WHERE kind IN ('order_released', 'sale');

-- 5. Records that are never edited or removed.

CREATE TRIGGER order_items_append_only BEFORE UPDATE OR DELETE ON order_items
  FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE TRIGGER order_items_no_truncate BEFORE TRUNCATE ON order_items
  FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER stock_reservations_no_delete BEFORE DELETE ON stock_reservations
  FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE TRIGGER stock_reservations_no_truncate BEFORE TRUNCATE ON stock_reservations
  FOR EACH STATEMENT EXECUTE FUNCTION reject_change();

-- 6. When a transaction is saved, a variant's quantities must equal the total of
--    its history, so neither can change without the other.

CREATE FUNCTION check_stock_matches_history() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE wrong text;
BEGIN
  SELECT v.sku INTO wrong
  FROM product_variants v,
    LATERAL (
      SELECT coalesce(sum(m.delta), 0) AS on_hand, coalesce(sum(m.reserved_delta), 0) AS reserved
      FROM inventory_movements m WHERE m.variant_id = v.id
    ) AS history
  WHERE v.id = (to_jsonb(NEW) ->> CASE TG_TABLE_NAME WHEN 'product_variants' THEN 'id' ELSE 'variant_id' END)::uuid
    AND (v.on_hand_qty, v.reserved_qty) <> (history.on_hand, history.reserved);
  IF FOUND THEN
    RAISE EXCEPTION 'Stock of % does not match its history', wrong;
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER product_variants_new_matches_history AFTER INSERT ON product_variants
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.on_hand_qty <> 0 OR NEW.reserved_qty <> 0)
  EXECUTE FUNCTION check_stock_matches_history();
CREATE CONSTRAINT TRIGGER product_variants_matches_history AFTER UPDATE ON product_variants
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN ((NEW.on_hand_qty, NEW.reserved_qty) IS DISTINCT FROM (OLD.on_hand_qty, OLD.reserved_qty))
  EXECUTE FUNCTION check_stock_matches_history();
CREATE CONSTRAINT TRIGGER inventory_movements_matches_stock AFTER INSERT ON inventory_movements
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_stock_matches_history();

-- 7. Permitted changes, as listed in docs/checkout-design.md, section 9.

CREATE FUNCTION check_order_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' OR NEW.payment_status <> (CASE WHEN NEW.pay_on_delivery THEN 'unpaid' ELSE 'pending' END) THEN
      RAISE EXCEPTION 'A new order must be pending and not paid';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.pay_on_delivery <> OLD.pay_on_delivery THEN
    RAISE EXCEPTION 'How an order is paid cannot change';
  END IF;

  IF NEW.status = OLD.status THEN
    IF NEW.cancel_reason IS DISTINCT FROM OLD.cancel_reason THEN
      RAISE EXCEPTION 'A cancellation reason cannot change';
    END IF;
  ELSIF NOT (
    (OLD.status, NEW.status) IN (('pending', 'confirmed'), ('confirmed', 'processing'), ('processing', 'shipped'), ('shipped', 'delivered'))
    OR (OLD.status = 'pending' AND NEW.status = 'cancelled' AND NEW.cancel_reason IN ('customer', 'administrator', 'expired'))
    OR (OLD.status IN ('confirmed', 'processing') AND NEW.status = 'cancelled' AND (
          (NEW.cancel_reason = 'administrator' AND NEW.payment_status <> 'refunded')
          OR (NEW.cancel_reason = 'provider_refund' AND NEW.payment_status = 'refunded')))
    -- Reinstated by a late payment.
    OR (OLD.status = 'cancelled' AND NEW.status = 'confirmed' AND OLD.cancel_reason = 'expired'
        AND OLD.payment_status IN ('pending', 'failed', 'refund_due') AND NEW.payment_status = 'paid')
  ) THEN
    RAISE EXCEPTION 'An order cannot go from % to %', OLD.status, NEW.status;
  END IF;

  IF NEW.payment_status <> OLD.payment_status AND NOT (
    (OLD.payment_status, NEW.payment_status) IN (
      ('pending', 'failed'), ('failed', 'pending'),
      ('pending', 'paid'), ('failed', 'paid'), ('unpaid', 'paid'),
      ('pending', 'refund_due'), ('failed', 'refund_due'), ('paid', 'refund_due'),
      ('refund_due', 'refund_pending'), ('refund_pending', 'refund_due'),
      ('refund_pending', 'refunded'), ('refund_due', 'refunded'), ('paid', 'refunded'))
    OR (OLD.payment_status = 'refund_due' AND NEW.payment_status = 'paid' AND OLD.status = 'cancelled' AND NEW.status = 'confirmed')
  ) THEN
    RAISE EXCEPTION 'A payment cannot go from % to %', OLD.payment_status, NEW.payment_status;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER orders_check_change BEFORE INSERT OR UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION check_order_change();

CREATE FUNCTION check_reservation_change() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  o orders;
  from_status text := CASE WHEN TG_OP = 'INSERT' THEN 'new' ELSE OLD.status END;
  owed_nothing boolean; -- Paid, or to be paid on delivery.
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.id, NEW.order_item_id, NEW.variant_id, NEW.quantity)
      IS DISTINCT FROM (OLD.id, OLD.order_item_id, OLD.variant_id, OLD.quantity) THEN
    RAISE EXCEPTION 'Only the status of a reservation can change';
  END IF;
  IF from_status = NEW.status THEN
    RETURN NEW;
  END IF;

  SELECT ord.* INTO o FROM orders ord JOIN order_items i ON i.order_id = ord.id
  WHERE i.id = NEW.order_item_id FOR UPDATE OF ord;
  owed_nothing := o.payment_status = 'paid' OR (o.pay_on_delivery AND o.payment_status = 'unpaid');

  IF NOT (CASE from_status || ' to ' || NEW.status
    WHEN 'new to held'            THEN o.status = 'pending'
    WHEN 'new to committed'       THEN o.status = 'confirmed' AND o.payment_status = 'paid'
    WHEN 'held to committed'      THEN o.status = 'confirmed' AND owed_nothing
    WHEN 'held to released'       THEN o.status = 'cancelled' AND o.payment_status IN ('unpaid', 'pending', 'failed')
    WHEN 'committed to fulfilled' THEN o.status = 'shipped' AND owed_nothing
    WHEN 'committed to released'  THEN o.status = 'cancelled' AND o.payment_status IN ('unpaid', 'refunded')
    ELSE false
  END) THEN
    RAISE EXCEPTION 'A reservation cannot go from % to % while the order is % and its payment %',
      from_status, NEW.status, o.status, o.payment_status;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER stock_reservations_check_change BEFORE INSERT OR UPDATE ON stock_reservations
  FOR EACH ROW EXECUTE FUNCTION check_reservation_change();

-- 8. When a transaction is saved, the order, its payment, its reservations and
--    the stock history must agree. Halfway through, they may not.

CREATE FUNCTION check_order_agrees() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  o orders;
  allowed text[];
  found text[];
BEGIN
  SELECT * INTO o FROM orders WHERE id = (
    CASE TG_TABLE_NAME
      WHEN 'orders' THEN (to_jsonb(NEW) ->> 'id')::uuid
      WHEN 'order_items' THEN (to_jsonb(NEW) ->> 'order_id')::uuid
      WHEN 'stock_reservations' THEN (SELECT order_id FROM order_items WHERE id = (to_jsonb(NEW) ->> 'order_item_id')::uuid)
      ELSE (SELECT i.order_id FROM stock_reservations r JOIN order_items i ON i.id = r.order_item_id
            WHERE r.id = (to_jsonb(NEW) ->> 'reservation_id')::uuid)
    END);

  allowed := CASE
    WHEN o.status = 'pending' AND o.payment_status IN ('unpaid', 'pending', 'failed') THEN ARRAY['held']
    WHEN o.status IN ('confirmed', 'processing') AND o.payment_status IN ('paid', 'unpaid') THEN ARRAY['committed']
    WHEN o.status IN ('shipped', 'delivered') AND o.payment_status IN ('paid', 'unpaid', 'refunded') THEN ARRAY['fulfilled']
    WHEN o.status = 'cancelled' AND o.payment_status IN ('unpaid', 'pending', 'failed', 'refunded') THEN ARRAY['released']
    WHEN o.status = 'cancelled' AND o.payment_status IN ('refund_due', 'refund_pending') THEN ARRAY['committed', 'released']
  END;
  IF allowed IS NULL THEN
    RAISE EXCEPTION 'An order cannot be % while its payment is %', o.status, o.payment_status;
  END IF;

  -- For each item: its current reservation, or "released" if only old ones remain.
  SELECT array_agg(DISTINCT state) INTO found FROM (
    SELECT coalesce(min(r.status) FILTER (WHERE r.status <> 'released'), min(r.status), 'none') AS state
    FROM order_items i LEFT JOIN stock_reservations r ON r.order_item_id = i.id
    WHERE i.order_id = o.id GROUP BY i.id
  ) AS items;
  IF found IS NULL THEN
    RAISE EXCEPTION 'An order needs at least one item';
  END IF;
  IF cardinality(found) > 1 OR NOT found <@ allowed THEN
    RAISE EXCEPTION 'Order is %, payment %, but its reservations are %', o.status, o.payment_status, array_to_string(found, ', ');
  END IF;

  IF EXISTS (
    SELECT 1 FROM stock_reservations r JOIN order_items i ON i.id = r.order_item_id
    LEFT JOIN inventory_movements m ON m.reservation_id = r.id
    WHERE i.order_id = o.id
    GROUP BY r.id
    HAVING coalesce(array_agg(m.kind || ' ' || m.reserved_delta ORDER BY m.reserved_delta DESC) FILTER (WHERE m.id IS NOT NULL), '{}')
      <> CASE r.status
        WHEN 'released' THEN ARRAY['order_reserved ' || r.quantity, 'order_released ' || -r.quantity]
        WHEN 'fulfilled' THEN ARRAY['order_reserved ' || r.quantity, 'sale ' || -r.quantity]
        ELSE ARRAY['order_reserved ' || r.quantity]
      END
  ) THEN
    RAISE EXCEPTION 'A reservation does not match the stock history';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER orders_agree AFTER INSERT OR UPDATE ON orders
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_order_agrees();
CREATE CONSTRAINT TRIGGER order_items_agree AFTER INSERT ON order_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_order_agrees();
CREATE CONSTRAINT TRIGGER stock_reservations_agree AFTER INSERT OR UPDATE ON stock_reservations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_order_agrees();
CREATE CONSTRAINT TRIGGER inventory_movements_agree AFTER INSERT ON inventory_movements
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.reservation_id IS NOT NULL) EXECUTE FUNCTION check_order_agrees();

-- Down Migration

-- Loses nothing, because it refuses to run once an order exists: the old schema
-- cannot describe reservations or sales. After that, use a new migration or a backup.
SET LOCAL lock_timeout = '5s';
LOCK TABLE product_variants, inventory_movements, orders IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM orders) THEN
    RAISE EXCEPTION 'Orders exist: undoing this migration would destroy stock history';
  END IF;
END;
$$;

DROP TRIGGER inventory_movements_agree ON inventory_movements;
DROP TRIGGER inventory_movements_matches_stock ON inventory_movements;
DROP TRIGGER product_variants_matches_history ON product_variants;
DROP TRIGGER product_variants_new_matches_history ON product_variants;
DROP FUNCTION check_stock_matches_history();
ALTER TABLE inventory_movements
  DROP COLUMN reservation_id, -- Also drops the rules, indexes and foreign key that use it.
  DROP COLUMN reserved_delta,
  DROP COLUMN reserved_before,
  DROP COLUMN reserved_after;
ALTER TABLE inventory_movements
  ALTER COLUMN actor_user_id SET NOT NULL,
  ADD CONSTRAINT inventory_movements_kind_check CHECK (kind IN ('initial', 'addition', 'reduction', 'correction')),
  ADD CONSTRAINT inventory_movements_delta_check CHECK (delta <> 0);
DROP TABLE stock_reservations;
DROP TABLE order_items;
DROP TABLE orders;
DROP FUNCTION check_order_agrees();
DROP FUNCTION check_reservation_change();
DROP FUNCTION check_order_change();
ALTER TABLE product_variants
  DROP CONSTRAINT product_variants_stock_reserved_within_on_hand,
  DROP COLUMN available_qty,
  DROP COLUMN reserved_qty;
ALTER TABLE product_variants RENAME COLUMN on_hand_qty TO stock_qty;
