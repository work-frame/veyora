-- Design: docs/delivery-design.md, P6-R2, and docs/checkout-design.md, section 13.
-- Up Migration

SET LOCAL lock_timeout = '5s';
LOCK TABLE orders, order_events, order_emails, inventory_movements IN ACCESS EXCLUSIVE MODE;

-- 1. A pay-on-delivery parcel that was refused or could not be delivered ends as "returned".
--    Nothing was paid. Its stock left with the parcel and does not come back by itself.

ALTER TABLE orders
  DROP CONSTRAINT orders_status_check,
  ADD CONSTRAINT orders_status_check CHECK (status IN ('pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'returned')),
  DROP CONSTRAINT orders_dispatched_with_details,
  ADD CONSTRAINT orders_dispatched_with_details CHECK (
    status NOT IN ('shipped', 'delivered', 'returned') OR (carrier_name IS NOT NULL AND tracking_number IS NOT NULL));

CREATE OR REPLACE FUNCTION check_order_change() RETURNS trigger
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
    -- A parcel that came back, unpaid.
    OR (OLD.status = 'shipped' AND NEW.status = 'returned' AND NEW.pay_on_delivery AND NEW.payment_status = 'unpaid')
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

-- 2. Units that are back and fit to sell are added once, by a person who has checked them.

ALTER TABLE inventory_movements
  DROP CONSTRAINT inventory_movements_kind_rules,
  ADD CONSTRAINT inventory_movements_kind_rules CHECK (
    CASE
      WHEN kind IN ('initial', 'addition', 'reduction', 'correction')
        THEN delta <> 0 AND reserved_delta = 0 AND reservation_id IS NULL AND actor_user_id IS NOT NULL
      WHEN kind = 'order_reserved' THEN delta = 0 AND reserved_delta > 0 AND reservation_id IS NOT NULL
      WHEN kind = 'order_released' THEN delta = 0 AND reserved_delta < 0 AND reservation_id IS NOT NULL
      WHEN kind = 'sale'
        THEN delta < 0 AND reserved_delta = delta AND reservation_id IS NOT NULL AND actor_user_id IS NOT NULL
      WHEN kind = 'order_returned'
        THEN delta > 0 AND reserved_delta = 0 AND reservation_id IS NOT NULL AND actor_user_id IS NOT NULL
      ELSE false
    END
  );
CREATE UNIQUE INDEX inventory_movements_returned_once_idx ON inventory_movements (reservation_id) WHERE kind = 'order_returned';

ALTER TABLE order_events
  DROP CONSTRAINT order_events_kind_check,
  ADD CONSTRAINT order_events_kind_check CHECK (kind IN ('placed', 'status', 'payment', 'cancel_requested',
    'dispatch_details', 'address_corrected', 'email_corrected', 'arrangement', 'note', 'access_ended', 'email_resent', 'restocked')),
  DROP CONSTRAINT order_events_details_match_kind,
  ADD CONSTRAINT order_events_details_match_kind CHECK (
    CASE
      WHEN kind IN ('dispatch_details', 'address_corrected', 'email_corrected')
        THEN details IS NOT NULL AND details ?& ARRAY['from', 'to'] AND details -> 'from' <> details -> 'to'
      WHEN kind = 'arrangement'
        THEN details IS NOT NULL AND details ?& ARRAY['type', 'decision', 'answer', 'communication', 'originalEstimate', 'revisedEstimate', 'deliveryFeeKobo', 'extraCostPaidBy']
      WHEN kind = 'email_resent' THEN details IS NOT NULL
      WHEN kind = 'restocked' THEN details IS NOT NULL AND details ?& ARRAY['units', 'items'] AND (details ->> 'units')::integer > 0
      ELSE details IS NULL
    END
  );
CREATE UNIQUE INDEX order_events_restocked_once_idx ON order_events (order_id) WHERE kind = 'restocked';

CREATE OR REPLACE FUNCTION check_order_agrees() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  o orders;
  allowed text[];
  found text[];
  came_back bigint;
  too_many boolean;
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
    WHEN o.status = 'returned' AND o.payment_status = 'unpaid' THEN ARRAY['fulfilled']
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
    HAVING coalesce(array_agg(m.kind || ' ' || m.reserved_delta ORDER BY m.reserved_delta DESC) FILTER (WHERE m.kind <> 'order_returned'), '{}')
      <> CASE r.status
        WHEN 'released' THEN ARRAY['order_reserved ' || r.quantity, 'order_released ' || -r.quantity]
        WHEN 'fulfilled' THEN ARRAY['order_reserved ' || r.quantity, 'sale ' || -r.quantity]
        ELSE ARRAY['order_reserved ' || r.quantity]
      END
  ) THEN
    RAISE EXCEPTION 'A reservation does not match the stock history';
  END IF;

  -- What came back: only for a returned order, never more than was sent, and exactly
  -- what its one entry in the order's history says.
  SELECT coalesce(sum(m.delta), 0), coalesce(bool_or(m.delta > r.quantity), false) INTO came_back, too_many
  FROM inventory_movements m JOIN stock_reservations r ON r.id = m.reservation_id JOIN order_items i ON i.id = r.order_item_id
  WHERE i.order_id = o.id AND m.kind = 'order_returned';
  IF too_many OR (came_back > 0 AND o.status <> 'returned')
      OR came_back <> coalesce((SELECT (details ->> 'units')::integer FROM order_events WHERE order_id = o.id AND kind = 'restocked'), 0) THEN
    RAISE EXCEPTION 'Returned stock does not match the order';
  END IF;
  RETURN NULL;
END;
$$;

-- 3. Two more emails: to the customer of a returned order, and to the shop about a new one.
--    One event still causes at most one email to each of them.

ALTER TABLE order_emails
  DROP CONSTRAINT order_emails_kind_check,
  ADD CONSTRAINT order_emails_kind_check CHECK (kind IN ('order_received', 'order_cancelled', 'cancel_link', 'order_link', 'order_shipped', 'delivery_changed',
    'order_returned', 'shop_new_order')),
  DROP CONSTRAINT order_emails_event_key;
CREATE UNIQUE INDEX order_emails_event_key ON order_emails (event_id, (kind = 'shop_new_order'));

-- Down Migration

-- Loses nothing, because it refuses to run once any of this has been used.
SET LOCAL lock_timeout = '5s';
LOCK TABLE orders, order_events, order_emails, inventory_movements IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM orders WHERE status = 'returned')
      OR EXISTS (SELECT 1 FROM order_emails WHERE kind IN ('order_returned', 'shop_new_order')) THEN
    RAISE EXCEPTION 'Returned orders or alerts to the shop exist: undoing this migration would destroy their history';
  END IF;
END;
$$;
DROP INDEX order_emails_event_key;
ALTER TABLE order_emails
  ADD CONSTRAINT order_emails_event_key UNIQUE (event_id),
  DROP CONSTRAINT order_emails_kind_check,
  ADD CONSTRAINT order_emails_kind_check CHECK (kind IN ('order_received', 'order_cancelled', 'cancel_link', 'order_link', 'order_shipped', 'delivery_changed'));
CREATE OR REPLACE FUNCTION check_order_agrees() RETURNS trigger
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
DROP INDEX order_events_restocked_once_idx;
ALTER TABLE order_events
  DROP CONSTRAINT order_events_details_match_kind,
  ADD CONSTRAINT order_events_details_match_kind CHECK (
    CASE
      WHEN kind IN ('dispatch_details', 'address_corrected', 'email_corrected')
        THEN details IS NOT NULL AND details ?& ARRAY['from', 'to'] AND details -> 'from' <> details -> 'to'
      WHEN kind = 'arrangement'
        THEN details IS NOT NULL AND details ?& ARRAY['type', 'decision', 'answer', 'communication', 'originalEstimate', 'revisedEstimate', 'deliveryFeeKobo', 'extraCostPaidBy']
      WHEN kind = 'email_resent' THEN details IS NOT NULL
      ELSE details IS NULL
    END
  ),
  DROP CONSTRAINT order_events_kind_check,
  ADD CONSTRAINT order_events_kind_check CHECK (kind IN ('placed', 'status', 'payment', 'cancel_requested',
    'dispatch_details', 'address_corrected', 'email_corrected', 'arrangement', 'note', 'access_ended', 'email_resent'));
DROP INDEX inventory_movements_returned_once_idx;
ALTER TABLE inventory_movements
  DROP CONSTRAINT inventory_movements_kind_rules,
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
  );
CREATE OR REPLACE FUNCTION check_order_change() RETURNS trigger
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
ALTER TABLE orders
  DROP CONSTRAINT orders_dispatched_with_details,
  ADD CONSTRAINT orders_dispatched_with_details CHECK (
    status NOT IN ('shipped', 'delivered') OR (carrier_name IS NOT NULL AND tracking_number IS NOT NULL)),
  DROP CONSTRAINT orders_status_check,
  ADD CONSTRAINT orders_status_check CHECK (status IN ('pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'));
