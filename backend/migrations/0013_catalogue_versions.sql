-- Up Migration

-- Two administrators can have the same product or category open. The version says
-- whether it has changed since, so that the second to save is told instead of
-- overwriting the first. Stock is not included: it has its own check.
ALTER TABLE products ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE categories ADD COLUMN version integer NOT NULL DEFAULT 1;

CREATE FUNCTION raise_catalogue_version() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.version := OLD.version + 1;
  RETURN NEW;
END $$;

CREATE TRIGGER products_raise_version BEFORE UPDATE ON products
  FOR EACH ROW EXECUTE FUNCTION raise_catalogue_version();
CREATE TRIGGER categories_raise_version BEFORE UPDATE ON categories
  FOR EACH ROW EXECUTE FUNCTION raise_catalogue_version();

-- Down Migration

DROP TRIGGER categories_raise_version ON categories;
DROP TRIGGER products_raise_version ON products;
DROP FUNCTION raise_catalogue_version();
ALTER TABLE categories DROP COLUMN version;
ALTER TABLE products DROP COLUMN version;
