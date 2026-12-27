-- Up Migration

CREATE TABLE carts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  guest_token_hash bytea UNIQUE CHECK (octet_length(guest_token_hash) = 32),
  expires_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  -- An account's cart, which never expires, or a guest's, which always does.
  CONSTRAINT carts_one_owner CHECK (
    (user_id IS NOT NULL AND guest_token_hash IS NULL AND expires_at IS NULL)
    OR (user_id IS NULL AND guest_token_hash IS NOT NULL AND expires_at IS NOT NULL)
  )
);
CREATE INDEX carts_expires_at_idx ON carts (expires_at) WHERE expires_at IS NOT NULL;
CREATE TRIGGER carts_set_updated_at BEFORE UPDATE ON carts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE cart_items (
  cart_id               uuid NOT NULL REFERENCES carts (id) ON DELETE CASCADE,
  variant_id            uuid NOT NULL REFERENCES product_variants (id) ON DELETE CASCADE,
  quantity              integer NOT NULL CHECK (quantity BETWEEN 1 AND 999),
  -- Only for telling the customer that a price has changed. Never charged.
  price_when_added_kobo bigint NOT NULL CHECK (price_when_added_kobo > 0),
  created_at            timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (cart_id, variant_id)
);
CREATE INDEX cart_items_variant_id_idx ON cart_items (variant_id);

-- Lets a repeated "add to cart" request be recognised.
CREATE TABLE cart_add_requests (
  cart_id    uuid NOT NULL REFERENCES carts (id) ON DELETE CASCADE,
  key        text NOT NULL CHECK (length(key) BETWEEN 1 AND 100),
  variant_id uuid NOT NULL,
  quantity   integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cart_id, key)
);
CREATE INDEX cart_add_requests_created_at_idx ON cart_add_requests (created_at);

-- Down Migration

-- Destroys all carts. Only for local and test databases.
DROP TABLE cart_add_requests;
DROP TABLE cart_items;
DROP TABLE carts;
