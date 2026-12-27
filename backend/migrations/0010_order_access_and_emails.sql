-- Design: docs/checkout-design.md, sections 11, 13 and 14.
-- Up Migration

SET LOCAL lock_timeout = '5s';

-- 1. How guests reach an order. Three kinds, never interchangeable. Only hashes are kept.

CREATE TABLE order_access (
  -- In order of creation: opening a link ends every older one.
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id      uuid NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  kind          text NOT NULL CHECK (kind IN ('view_link', 'view_cookie', 'cancel_link')),
  token_hash    bytea NOT NULL CONSTRAINT order_access_token_hash_key UNIQUE CHECK (length(token_hash) = 32),
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at    timestamptz NOT NULL,
  first_used_at timestamptz,
  CONSTRAINT order_access_expires_later CHECK (expires_at > created_at)
);
CREATE INDEX order_access_order_idx ON order_access (order_id, kind);
CREATE INDEX order_access_expiry_idx ON order_access (expires_at);

CREATE FUNCTION check_order_access() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  o orders;
BEGIN
  SELECT * INTO o FROM orders WHERE id = NEW.order_id;
  IF o.user_id IS NOT NULL THEN
    RAISE EXCEPTION 'Access tokens are only for guest orders';
  END IF;
  IF NEW.kind = 'cancel_link' AND NOT (o.status = 'pending' AND o.payment_status IN ('unpaid', 'pending', 'failed')) THEN
    RAISE EXCEPTION 'Only an unpaid order can have a cancellation link';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER order_access_check BEFORE INSERT ON order_access
  FOR EACH ROW EXECUTE FUNCTION check_order_access();
CREATE TRIGGER order_access_no_update BEFORE UPDATE OF order_id, kind, token_hash, created_at, expires_at ON order_access
  FOR EACH ROW EXECUTE FUNCTION reject_change();

-- Whatever moves an order on, its cancellation links stop working in the same transaction.
CREATE FUNCTION end_cancel_links() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM order_access WHERE order_id = NEW.id AND kind = 'cancel_link';
  RETURN NULL;
END;
$$;
CREATE TRIGGER orders_end_cancel_links AFTER UPDATE ON orders
  FOR EACH ROW WHEN (NEW.status <> 'pending' OR NEW.payment_status NOT IN ('unpaid', 'pending', 'failed'))
  EXECUTE FUNCTION end_cancel_links();

-- 2. A request to cancel is part of an order's history.

ALTER TABLE order_events
  DROP CONSTRAINT order_events_kind_check,
  DROP CONSTRAINT order_events_values_match_kind,
  ADD CONSTRAINT order_events_kind_check CHECK (kind IN ('placed', 'status', 'payment', 'cancel_requested')),
  ADD CONSTRAINT order_events_values_match_kind CHECK (
    CASE WHEN kind IN ('placed', 'cancel_requested') THEN num_nonnulls(from_value, to_value) = 0
      ELSE num_nonnulls(from_value, to_value) = 2 AND from_value <> to_value END
  ),
  -- Target for the foreign key below.
  ADD CONSTRAINT order_events_id_order_key UNIQUE (id, order_id);

-- 3. Emails that are due, saved together with what they are about. They hold no token
--    and no text: both are made when the email is sent.

CREATE TABLE order_emails (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id        uuid NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  kind            text NOT NULL CHECK (kind IN ('order_received', 'order_cancelled', 'cancel_link', 'order_link')),
  -- What caused it. One event causes at most one email.
  event_id        uuid CONSTRAINT order_emails_event_key UNIQUE,
  status          text NOT NULL DEFAULT 'due' CHECK (status IN ('due', 'sent', 'failed', 'skipped')),
  attempts        integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  -- While an email is being sent, this is when another process may take over.
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- A short code, never the mail server's text, which can contain addresses.
  last_error      text CHECK (length(last_error) <= 50),
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at     timestamptz,
  CONSTRAINT order_emails_event_fkey FOREIGN KEY (event_id, order_id) REFERENCES order_events (id, order_id) ON DELETE RESTRICT,
  -- Only a replacement link is not caused by an event.
  CONSTRAINT order_emails_caused_by_event CHECK ((kind = 'order_link') = (event_id IS NULL)),
  CONSTRAINT order_emails_finished CHECK ((status = 'due') = (finished_at IS NULL)),
  CONSTRAINT order_emails_sent_by_attempt CHECK (status <> 'sent' OR attempts > 0)
);
CREATE INDEX order_emails_due_idx ON order_emails (next_attempt_at) WHERE status = 'due';
CREATE INDEX order_emails_order_idx ON order_emails (order_id, created_at);
CREATE UNIQUE INDEX order_emails_one_link_due_idx ON order_emails (order_id) WHERE kind = 'order_link' AND status = 'due';

-- Down Migration

-- Loses nothing, because it refuses to run once any of this has been used.
SET LOCAL lock_timeout = '5s';
LOCK TABLE orders, order_events, order_access, order_emails IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM order_access) OR EXISTS (SELECT 1 FROM order_emails)
      OR EXISTS (SELECT 1 FROM order_events WHERE kind = 'cancel_requested') THEN
    RAISE EXCEPTION 'Order links or emails exist: undoing this migration would destroy them';
  END IF;
END;
$$;
DROP TABLE order_emails;
DROP TRIGGER orders_end_cancel_links ON orders;
DROP FUNCTION end_cancel_links();
DROP TABLE order_access;
DROP FUNCTION check_order_access();
ALTER TABLE order_events
  DROP CONSTRAINT order_events_id_order_key,
  DROP CONSTRAINT order_events_kind_check,
  DROP CONSTRAINT order_events_values_match_kind,
  ADD CONSTRAINT order_events_kind_check CHECK (kind IN ('placed', 'status', 'payment')),
  ADD CONSTRAINT order_events_values_match_kind CHECK (
    CASE WHEN kind = 'placed' THEN num_nonnulls(from_value, to_value) = 0
      ELSE num_nonnulls(from_value, to_value) = 2 AND from_value <> to_value END
  );
