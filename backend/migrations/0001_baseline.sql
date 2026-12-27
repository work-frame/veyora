-- Up Migration

-- Case-insensitive text, for unique email addresses.
CREATE EXTENSION IF NOT EXISTS citext;

-- Attached per table as: BEFORE UPDATE ... EXECUTE FUNCTION set_updated_at()
CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- Down Migration

DROP FUNCTION set_updated_at();
DROP EXTENSION citext;
