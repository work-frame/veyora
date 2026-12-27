-- Rules: docs/checkout-design.md, section 4.
-- Up Migration

-- A customer's saved addresses. Orders copy what they need, so editing or deleting one never changes an order.
CREATE TABLE addresses (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  label          text NOT NULL CHECK (length(label) BETWEEN 2 AND 50),
  recipient_name text NOT NULL CHECK (length(recipient_name) BETWEEN 2 AND 120),
  phone          text NOT NULL CHECK (length(phone) BETWEEN 1 AND 30),
  street         text NOT NULL CHECK (length(street) BETWEEN 5 AND 200),
  landmark       text NOT NULL DEFAULT '' CHECK (length(landmark) <= 200),
  city           text NOT NULL CHECK (length(city) BETWEEN 2 AND 100),
  state          text NOT NULL CHECK (length(state) BETWEEN 2 AND 50),
  is_default     boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX addresses_user_id_idx ON addresses (user_id);
CREATE UNIQUE INDEX addresses_one_default ON addresses (user_id) WHERE is_default;
CREATE TRIGGER addresses_set_updated_at BEFORE UPDATE ON addresses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Down Migration

-- Destroys all saved addresses. Only for local and test databases.
DROP TABLE addresses;
