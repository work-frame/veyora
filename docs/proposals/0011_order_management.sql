-- PROPOSAL: not applied to any shared database. Design: docs/checkout-design.md, section 11, and docs/delivery-design.md, section 4.
-- Up Migration

SET LOCAL lock_timeout = '5s';
LOCK TABLE orders, order_events, order_emails IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM orders WHERE status IN ('shipped', 'delivered')) THEN
    RAISE EXCEPTION 'Dispatched orders without a carrier exist: look into them before applying this migration';
  END IF;
END;
$$;

-- 1. Dispatch details (D5e), and a version, so that nobody acts on an order they have not seen as it is.

ALTER TABLE orders
  ADD COLUMN carrier_name    text CHECK (length(carrier_name) BETWEEN 2 AND 100),
  ADD COLUMN tracking_number text CHECK (length(tracking_number) BETWEEN 2 AND 100),
  ADD COLUMN version         integer NOT NULL DEFAULT 1,
  ADD CONSTRAINT orders_dispatched_with_details CHECK (
    status NOT IN ('shipped', 'delivered') OR (carrier_name IS NOT NULL AND tracking_number IS NOT NULL));

-- For the administrators' list, with and without a status.
CREATE INDEX orders_created_idx ON orders (created_at DESC);
CREATE INDEX orders_status_idx ON orders (status, created_at DESC);

CREATE FUNCTION raise_order_version() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.version := OLD.version + 1;
  RETURN NEW;
END;
$$;
CREATE TRIGGER orders_raise_version BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION raise_order_version();

-- 2. What may change after an order is placed. Prices, fee, delivery terms, name and state never do.

CREATE OR REPLACE FUNCTION keep_order_terms() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  may_change constant text[] := ARRAY['status', 'payment_status', 'cancel_reason', 'updated_at', 'version',
    'carrier_name', 'tracking_number', 'customer_email', 'customer_phone', 'shipping_street', 'shipping_landmark', 'shipping_city'];
BEGIN
  IF to_jsonb(NEW) - may_change <> to_jsonb(OLD) - may_change THEN
    RAISE EXCEPTION 'The terms of an order cannot change after it is placed';
  END IF;
  -- D28: only before dispatch.
  IF (NEW.customer_phone, NEW.shipping_street, NEW.shipping_landmark, NEW.shipping_city)
      <> (OLD.customer_phone, OLD.shipping_street, OLD.shipping_landmark, OLD.shipping_city)
      AND (OLD.status NOT IN ('pending', 'confirmed', 'processing') OR NEW.status <> OLD.status) THEN
    RAISE EXCEPTION 'An address can be corrected only before dispatch';
  END IF;
  -- As text: citext would ignore a change of capitals.
  IF NEW.customer_email::text <> OLD.customer_email::text AND NEW.user_id IS NOT NULL THEN
    RAISE EXCEPTION 'The email address of an account order cannot be corrected';
  END IF;
  IF OLD.status = 'cancelled' AND (NEW.carrier_name, NEW.tracking_number) IS DISTINCT FROM (OLD.carrier_name, OLD.tracking_number) THEN
    RAISE EXCEPTION 'A cancelled order has no dispatch details';
  END IF;
  RETURN NEW;
END;
$$;

-- 3. The history gains what administrators do. Every correction keeps both values.

ALTER TABLE order_events
  ADD COLUMN details jsonb,
  DROP CONSTRAINT order_events_kind_check,
  DROP CONSTRAINT order_events_values_match_kind,
  ADD CONSTRAINT order_events_kind_check CHECK (kind IN ('placed', 'status', 'payment', 'cancel_requested',
    'dispatch_details', 'address_corrected', 'email_corrected', 'arrangement', 'note', 'access_ended', 'email_resent')),
  ADD CONSTRAINT order_events_values_match_kind CHECK (
    CASE WHEN kind IN ('status', 'payment') THEN num_nonnulls(from_value, to_value) = 2 AND from_value <> to_value
      ELSE num_nonnulls(from_value, to_value) = 0 END
  ),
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
  ADD CONSTRAINT order_events_by_administrator CHECK (
    kind IN ('placed', 'status', 'payment', 'cancel_requested') OR actor_kind = 'administrator'),
  ADD CONSTRAINT order_events_explained CHECK (
    kind NOT IN ('address_corrected', 'email_corrected', 'arrangement', 'note', 'access_ended') OR length(note) >= 3);

-- When a transaction is saved, a changed address, email or tracking number must be in the
-- history, with the old and new values. So none can change without a trace.
CREATE FUNCTION check_order_correction_recorded() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  kinds text[];
  olds jsonb[];
  news jsonb[];
BEGIN
  kinds := ARRAY['address_corrected', 'email_corrected', 'dispatch_details'];
  olds := ARRAY[
    jsonb_build_object('street', OLD.shipping_street, 'landmark', OLD.shipping_landmark, 'city', OLD.shipping_city, 'phone', OLD.customer_phone),
    jsonb_build_object('email', OLD.customer_email::text),
    jsonb_build_object('carrierName', OLD.carrier_name, 'trackingNumber', OLD.tracking_number)];
  news := ARRAY[
    jsonb_build_object('street', NEW.shipping_street, 'landmark', NEW.shipping_landmark, 'city', NEW.shipping_city, 'phone', NEW.customer_phone),
    jsonb_build_object('email', NEW.customer_email::text),
    jsonb_build_object('carrierName', NEW.carrier_name, 'trackingNumber', NEW.tracking_number)];
  FOR i IN 1..3 LOOP
    IF olds[i] <> news[i] AND NOT EXISTS (
      SELECT 1 FROM order_events e
      WHERE e.order_id = NEW.id AND e.kind = kinds[i] AND e.details -> 'from' = olds[i] AND e.details -> 'to' = news[i] AND e.created_at >= now()
    ) THEN
      RAISE EXCEPTION 'A change of an order is missing from its history: %', kinds[i];
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER orders_correction_recorded AFTER UPDATE ON orders
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_order_correction_recorded();

-- 4. Two more emails, and sending a failed one again.

ALTER TABLE order_emails
  -- Attempts made before an administrator last sent it again. Attempts are never counted
  -- back, because the number also tells a delayed worker that it is no longer in charge.
  ADD COLUMN attempts_before integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT order_emails_attempts_before_valid CHECK (attempts_before BETWEEN 0 AND attempts),
  DROP CONSTRAINT order_emails_kind_check,
  ADD CONSTRAINT order_emails_kind_check CHECK (kind IN ('order_received', 'order_cancelled', 'cancel_link', 'order_link', 'order_shipped', 'delivery_changed'));
CREATE INDEX order_emails_failed_idx ON order_emails (order_id) WHERE status = 'failed';

-- Down Migration

-- Loses nothing but the version numbers, because it refuses to run once any of this has been used.
SET LOCAL lock_timeout = '5s';
LOCK TABLE orders, order_events, order_emails IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM orders WHERE carrier_name IS NOT NULL OR tracking_number IS NOT NULL)
      OR EXISTS (SELECT 1 FROM order_events WHERE kind NOT IN ('placed', 'status', 'payment', 'cancel_requested'))
      OR EXISTS (SELECT 1 FROM order_emails WHERE kind IN ('order_shipped', 'delivery_changed') OR attempts_before > 0) THEN
    RAISE EXCEPTION 'Orders have been managed: undoing this migration would destroy their history';
  END IF;
END;
$$;
DROP INDEX order_emails_failed_idx;
ALTER TABLE order_emails
  DROP CONSTRAINT order_emails_attempts_before_valid,
  DROP COLUMN attempts_before,
  DROP CONSTRAINT order_emails_kind_check,
  ADD CONSTRAINT order_emails_kind_check CHECK (kind IN ('order_received', 'order_cancelled', 'cancel_link', 'order_link'));
DROP TRIGGER orders_correction_recorded ON orders;
DROP FUNCTION check_order_correction_recorded();
ALTER TABLE order_events
  DROP CONSTRAINT order_events_explained,
  DROP CONSTRAINT order_events_by_administrator,
  DROP CONSTRAINT order_events_details_match_kind,
  DROP COLUMN details,
  DROP CONSTRAINT order_events_kind_check,
  DROP CONSTRAINT order_events_values_match_kind,
  ADD CONSTRAINT order_events_kind_check CHECK (kind IN ('placed', 'status', 'payment', 'cancel_requested')),
  ADD CONSTRAINT order_events_values_match_kind CHECK (
    CASE WHEN kind IN ('placed', 'cancel_requested') THEN num_nonnulls(from_value, to_value) = 0
      ELSE num_nonnulls(from_value, to_value) = 2 AND from_value <> to_value END
  );
CREATE OR REPLACE FUNCTION keep_order_terms() RETURNS trigger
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
DROP TRIGGER orders_raise_version ON orders;
DROP FUNCTION raise_order_version();
DROP INDEX orders_status_idx;
DROP INDEX orders_created_idx;
ALTER TABLE orders
  DROP CONSTRAINT orders_dispatched_with_details,
  DROP COLUMN version, DROP COLUMN tracking_number, DROP COLUMN carrier_name;
