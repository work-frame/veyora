-- Design: docs/security.md, "Administrators", and docs/delivery-design.md, P6-R2.
-- Up Migration

SET LOCAL lock_timeout = '5s';

-- 1. The second factor of administrators. The server's role can use the keys, but only
--    the owner can add, replace or remove one. The keys are encrypted with a secret
--    that is not in the database.

CREATE TABLE admin_sign_in_codes (
  user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  encrypted_key bytea NOT NULL CHECK (octet_length(encrypted_key) = 48),
  -- The newest 30-second step whose code was used. Each code works once.
  last_step bigint NOT NULL CHECK (last_step >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION refuse_earlier_step() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.encrypted_key = OLD.encrypted_key AND NEW.last_step < OLD.last_step THEN
    RAISE EXCEPTION 'A used sign-in code cannot be made valid again';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER admin_sign_in_codes_only_forward BEFORE UPDATE ON admin_sign_in_codes
  FOR EACH ROW EXECUTE FUNCTION refuse_earlier_step();

GRANT SELECT, UPDATE (last_step) ON admin_sign_in_codes TO veyora_api;
ALTER TABLE admin_sign_in_codes ENABLE ROW LEVEL SECURITY;
CREATE POLICY veyora_api_all ON admin_sign_in_codes TO veyora_api USING (true) WITH CHECK (true);

DO $$
DECLARE name text;
BEGIN
  -- Supabase only.
  FOR name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
    EXECUTE format('REVOKE ALL ON admin_sign_in_codes FROM %I', name);
  END LOOP;
END $$;

-- 2. Migration 0014 compared stock and history only when stock moved. So an order could
--    say that units came back although the stock never changed. Now the entry itself is
--    checked too, for each item.

LOCK TABLE order_events, inventory_movements IN SHARE ROW EXCLUSIVE MODE;

CREATE FUNCTION restock_matches(event order_events) RETURNS boolean
LANGUAGE sql STABLE AS $$
  WITH moved AS (
    SELECT i.sku, r.quantity::bigint AS sent, coalesce(sum(m.delta), 0)::bigint AS returned
    FROM order_items i
    JOIN stock_reservations r ON r.order_item_id = i.id AND r.status = 'fulfilled'
    LEFT JOIN inventory_movements m ON m.reservation_id = r.id AND m.kind = 'order_returned'
    WHERE i.order_id = event.order_id
    GROUP BY i.sku, r.id
  ), said AS (
    SELECT sku, sent, returned FROM jsonb_to_recordset(event.details -> 'items') AS x(sku text, sent bigint, returned bigint)
  )
  SELECT coalesce((SELECT status = 'returned' FROM orders WHERE id = event.order_id), false)
    AND coalesce((SELECT sum(returned) FROM moved) = (event.details ->> 'units')::bigint, false)
    AND NOT EXISTS (SELECT * FROM moved EXCEPT ALL SELECT * FROM said)
    AND NOT EXISTS (SELECT * FROM said EXCEPT ALL SELECT * FROM moved);
$$;

CREATE FUNCTION check_restock_event() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT restock_matches(NEW) THEN
    RAISE EXCEPTION 'Returned stock does not match the order';
  END IF;
  RETURN NULL;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM order_events e WHERE e.kind = 'restocked' AND NOT restock_matches(e)) THEN
    RAISE EXCEPTION 'An order says that units came back, but the stock history does not. Correct it first.';
  END IF;
END $$;

CREATE CONSTRAINT TRIGGER order_events_restock_agrees AFTER INSERT ON order_events
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind = 'restocked') EXECUTE FUNCTION check_restock_event();

-- Down Migration

SET LOCAL lock_timeout = '5s';
LOCK TABLE admin_sign_in_codes IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM admin_sign_in_codes) THEN
    RAISE EXCEPTION 'Administrators use sign-in codes. Undoing this would remove their second factor.';
  END IF;
END $$;

DROP TRIGGER order_events_restock_agrees ON order_events;
DROP FUNCTION check_restock_event();
DROP FUNCTION restock_matches(order_events);
DROP TABLE admin_sign_in_codes;
DROP FUNCTION refuse_earlier_step();
