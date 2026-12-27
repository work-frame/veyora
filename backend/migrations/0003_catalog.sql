-- Up Migration

CREATE TABLE categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  slug        text NOT NULL CONSTRAINT categories_slug_key UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description text NOT NULL DEFAULT '',
  image_url   text,
  sort_order  integer NOT NULL DEFAULT 1,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER categories_set_updated_at BEFORE UPDATE ON categories
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE products (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id       uuid NOT NULL REFERENCES categories (id) ON DELETE RESTRICT,
  name              text NOT NULL CHECK (length(name) BETWEEN 2 AND 200),
  slug              text NOT NULL CONSTRAINT products_slug_key UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  short_description text NOT NULL DEFAULT '',
  description       text NOT NULL DEFAULT '',
  status            text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  is_featured       boolean NOT NULL DEFAULT false,
  is_new            boolean NOT NULL DEFAULT false,
  image_fit         text NOT NULL DEFAULT 'cover' CHECK (image_fit IN ('cover', 'contain')),
  -- Ordered definition: [{"name": "Size", "values": ["Small", "Medium"]}]
  options           jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(options) = 'array'),
  specs             jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(specs) = 'array'),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX products_category_id_idx ON products (category_id);
CREATE INDEX products_status_created_at_idx ON products (status, created_at DESC);
CREATE TRIGGER products_set_updated_at BEFORE UPDATE ON products
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE product_images (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id  uuid NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  url         text,
  storage_key text,
  alt         text NOT NULL DEFAULT '',
  sort_order  integer NOT NULL,
  CONSTRAINT product_images_one_location CHECK (num_nonnulls(url, storage_key) = 1),
  -- Target for the variant foreign key below.
  UNIQUE (product_id, id)
);

CREATE TABLE product_variants (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id            uuid NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  sku                   citext NOT NULL CHECK (length(sku) BETWEEN 1 AND 64),
  -- One value per product option: {"Size": "Small"}. {} for a default variant.
  options               jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(options) = 'object'),
  options_key           text NOT NULL GENERATED ALWAYS AS (lower(options::text)) STORED,
  price_kobo            bigint NOT NULL CHECK (price_kobo > 0),
  compare_at_price_kobo bigint,
  stock_qty             integer NOT NULL DEFAULT 0 CONSTRAINT product_variants_stock_not_negative CHECK (stock_qty >= 0),
  low_stock_threshold   integer NOT NULL DEFAULT 5 CHECK (low_stock_threshold >= 0),
  image_id              uuid,
  is_active             boolean NOT NULL DEFAULT true,
  sort_order            integer NOT NULL DEFAULT 0,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT product_variants_compare_at_above_price CHECK (compare_at_price_kobo > price_kobo),
  -- Deferrable so one save can swap SKUs or options between variants.
  CONSTRAINT product_variants_sku_key UNIQUE (sku) DEFERRABLE,
  CONSTRAINT product_variants_options_key UNIQUE (product_id, options_key) DEFERRABLE,
  CONSTRAINT product_variants_image_fkey FOREIGN KEY (product_id, image_id)
    REFERENCES product_images (product_id, id) ON DELETE SET NULL (image_id)
);
CREATE INDEX product_variants_image_id_idx ON product_variants (image_id) WHERE image_id IS NOT NULL;
CREATE TRIGGER product_variants_set_updated_at BEFORE UPDATE ON product_variants
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE inventory_movements (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  variant_id    uuid NOT NULL REFERENCES product_variants (id) ON DELETE RESTRICT,
  kind          text NOT NULL CHECK (kind IN ('initial', 'addition', 'reduction', 'correction')),
  delta         integer NOT NULL CHECK (delta <> 0),
  qty_before    integer NOT NULL CHECK (qty_before >= 0),
  qty_after     integer NOT NULL CHECK (qty_after >= 0),
  reason        text NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  actor_user_id uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  -- Not now(): that is the transaction's start, which precedes waiting for the
  -- variant's lock and could put movements out of order.
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT inventory_movements_balance CHECK (qty_after = qty_before + delta)
);
CREATE INDEX inventory_movements_variant_idx ON inventory_movements (variant_id, created_at DESC);
CREATE INDEX inventory_movements_created_at_idx ON inventory_movements (created_at DESC);
CREATE INDEX inventory_movements_actor_idx ON inventory_movements (actor_user_id);

CREATE FUNCTION reject_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$;
CREATE TRIGGER inventory_movements_append_only BEFORE UPDATE OR DELETE ON inventory_movements
  FOR EACH ROW EXECUTE FUNCTION reject_change();

-- Down Migration

-- Destroys the catalogue and stock history. Only for local and test databases.
DROP TABLE inventory_movements;
DROP FUNCTION reject_change();
DROP TABLE product_variants;
DROP TABLE product_images;
DROP TABLE products;
DROP TABLE categories;
