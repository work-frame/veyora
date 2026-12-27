-- Design: docs/delivery-design.md, sections 10 and 19.
-- Up Migration

-- The foreign keys to users need a brief lock there. Give up rather than hold up sign-ins.
SET LOCAL lock_timeout = '5s';

-- 1. Configuration. A method is offered only if the state, area, method and rate are all active.
--    Everything starts inactive or empty: nothing can be ordered until an administrator sets it up.

CREATE TABLE delivery_states (
  state      text PRIMARY KEY CHECK (length(state) BETWEEN 2 AND 50),
  is_active  boolean NOT NULL DEFAULT false,
  version    integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES users (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Added by this migration, or changed by someone.
  CONSTRAINT delivery_states_changed_by_someone CHECK (version = 1 OR updated_by IS NOT NULL)
);

CREATE TABLE delivery_areas (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state         text NOT NULL REFERENCES delivery_states (state) ON DELETE RESTRICT,
  name          citext CHECK (length(name) BETWEEN 2 AND 80),
  covers        text NOT NULL DEFAULT '' CHECK (length(covers) <= 300),
  -- "Anywhere (else) in this state". It is named from its state, so it has no name.
  is_statewide  boolean NOT NULL DEFAULT false,
  -- What the customer agreed to. Rises by one with every material change.
  terms_version integer NOT NULL DEFAULT 1,
  -- Why the latest text edit was only wording, or corrected an earlier answer.
  change_note   text CHECK (length(change_note) BETWEEN 3 AND 300),
  is_active     boolean NOT NULL DEFAULT false,
  -- Rises with every change, so that nobody overwrites a change they have not seen.
  version       integer NOT NULL DEFAULT 1,
  updated_by    uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT delivery_areas_named_or_statewide CHECK (
    CASE WHEN is_statewide THEN name IS NULL ELSE name IS NOT NULL AND length(covers) >= 2 END
  ),
  CONSTRAINT delivery_areas_state_name_key UNIQUE (state, name)
);
CREATE UNIQUE INDEX delivery_areas_one_statewide_idx ON delivery_areas (state) WHERE is_statewide;

CREATE TABLE delivery_methods (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          citext NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  description   text NOT NULL DEFAULT '' CHECK (length(description) <= 200),
  sort_order    integer NOT NULL DEFAULT 0,
  terms_version integer NOT NULL DEFAULT 1,
  change_note   text CHECK (length(change_note) BETWEEN 3 AND 300),
  is_active     boolean NOT NULL DEFAULT false,
  version       integer NOT NULL DEFAULT 1,
  updated_by    uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT delivery_methods_name_key UNIQUE (name)
);

CREATE TABLE delivery_rates (
  area_id       uuid NOT NULL REFERENCES delivery_areas (id) ON DELETE RESTRICT,
  method_id     uuid NOT NULL REFERENCES delivery_methods (id) ON DELETE RESTRICT,
  -- Technical limits (D29): they keep totals exact and refuse nonsense. They are not business rules.
  fee_kobo      bigint NOT NULL CHECK (fee_kobo BETWEEN 0 AND 100000000000),
  min_days      integer NOT NULL,
  max_days      integer NOT NULL,
  terms_version integer NOT NULL DEFAULT 1,
  -- Statewide areas only: who confirmed, and when, that the courier covers the whole state.
  coverage_note text CHECK (length(coverage_note) BETWEEN 3 AND 300),
  is_active     boolean NOT NULL DEFAULT false,
  version       integer NOT NULL DEFAULT 1,
  updated_by    uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT delivery_rates_pkey PRIMARY KEY (area_id, method_id),
  CONSTRAINT delivery_rates_days_valid CHECK (1 <= min_days AND min_days <= max_days AND max_days <= 365)
);
CREATE INDEX delivery_rates_method_id_idx ON delivery_rates (method_id);

-- 2. History of every change to the four tables above, written by trigger.

CREATE TABLE delivery_changes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity        text NOT NULL,
  state         text REFERENCES delivery_states (state) ON DELETE RESTRICT,
  area_id       uuid REFERENCES delivery_areas (id) ON DELETE RESTRICT,
  method_id     uuid REFERENCES delivery_methods (id) ON DELETE RESTRICT,
  version       integer NOT NULL,
  change_type   text NOT NULL CHECK (change_type IN ('created', 'material', 'wording', 'settings')),
  change_note   text,
  old_value     jsonb,
  new_value     jsonb NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  -- Not now(): that is the transaction's start, which precedes waiting for locks.
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT delivery_changes_names_its_entity CHECK (
    CASE entity
      WHEN 'state'  THEN state IS NOT NULL AND area_id IS NULL AND method_id IS NULL
      WHEN 'area'   THEN state IS NULL AND area_id IS NOT NULL AND method_id IS NULL
      WHEN 'method' THEN state IS NULL AND area_id IS NULL AND method_id IS NOT NULL
      WHEN 'rate'   THEN state IS NULL AND area_id IS NOT NULL AND method_id IS NOT NULL
      ELSE false
    END
  ),
  CONSTRAINT delivery_changes_old_unless_created CHECK ((change_type = 'created') = (old_value IS NULL)),
  CONSTRAINT delivery_changes_wording_has_note CHECK (change_type <> 'wording' OR change_note IS NOT NULL),
  CONSTRAINT delivery_changes_version_key UNIQUE NULLS NOT DISTINCT (entity, state, area_id, method_id, version)
);
CREATE INDEX delivery_changes_created_at_idx ON delivery_changes (created_at DESC);
CREATE INDEX delivery_changes_area_idx ON delivery_changes (area_id, created_at DESC);
CREATE INDEX delivery_changes_method_idx ON delivery_changes (method_id, created_at DESC);

-- 3. The states, as in js/config.js. Before the triggers, because no administrator added them.

INSERT INTO delivery_states (state) VALUES
  ('Abia'), ('Adamawa'), ('Akwa Ibom'), ('Anambra'), ('Bauchi'), ('Bayelsa'), ('Benue'),
  ('Borno'), ('Cross River'), ('Delta'), ('Ebonyi'), ('Edo'), ('Ekiti'), ('Enugu'), ('FCT - Abuja'),
  ('Gombe'), ('Imo'), ('Jigawa'), ('Kaduna'), ('Kano'), ('Katsina'), ('Kebbi'), ('Kogi'),
  ('Kwara'), ('Lagos'), ('Nasarawa'), ('Niger'), ('Ogun'), ('Ondo'), ('Osun'), ('Oyo'),
  ('Plateau'), ('Rivers'), ('Sokoto'), ('Taraba'), ('Yobe'), ('Zamfara');

-- 4. Rules for each change. Versions are set here, whatever the statement says.

CREATE FUNCTION check_delivery_change() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  text_changed boolean;
BEGIN
  NEW.version := CASE WHEN TG_OP = 'INSERT' THEN 1 ELSE OLD.version + 1 END;

  IF TG_TABLE_NAME = 'delivery_states' THEN
    IF TG_OP = 'UPDATE' AND NEW.state <> OLD.state THEN
      RAISE EXCEPTION 'A state cannot be renamed';
    END IF;

  ELSIF TG_TABLE_NAME = 'delivery_rates' THEN
    IF TG_OP = 'INSERT' THEN
      NEW.terms_version := 1;
    ELSE
      IF (NEW.area_id, NEW.method_id) <> (OLD.area_id, OLD.method_id) THEN
        RAISE EXCEPTION 'A delivery rate cannot move to another area or method';
      END IF;
      NEW.terms_version := OLD.terms_version
        + ((NEW.fee_kobo, NEW.min_days, NEW.max_days) <> (OLD.fee_kobo, OLD.min_days, OLD.max_days))::integer;
    END IF;
    -- Forgotten when switched off, so switching on again needs a new confirmation. The history keeps it.
    IF NOT NEW.is_active THEN
      NEW.coverage_note := NULL;
    ELSIF NEW.coverage_note IS NULL AND (SELECT is_statewide FROM delivery_areas WHERE id = NEW.area_id) THEN
      RAISE EXCEPTION 'A statewide rate needs the courier''s confirmation';
    END IF;

  ELSIF TG_OP = 'INSERT' THEN
    NEW.terms_version := 1;

  ELSE -- An area or a method was edited.
    IF NEW.id <> OLD.id THEN
      RAISE EXCEPTION 'An identifier cannot change';
    END IF;
    IF TG_TABLE_NAME = 'delivery_areas' THEN
      IF (NEW.state, NEW.is_statewide) <> (OLD.state, OLD.is_statewide) THEN
        RAISE EXCEPTION 'An area cannot move to another state, or change its kind';
      END IF;
      -- As text: citext would ignore a change of capitals.
      text_changed := (NEW.name::text, NEW.covers) IS DISTINCT FROM (OLD.name::text, OLD.covers);
    ELSE
      text_changed := (NEW.name::text, NEW.description) IS DISTINCT FROM (OLD.name::text, OLD.description);
    END IF;
    IF NEW.terms_version NOT IN (OLD.terms_version, OLD.terms_version + 1) THEN
      RAISE EXCEPTION 'A terms version can only rise by one';
    END IF;
    -- Wording only, or a correction of that answer: both must be explained.
    IF text_changed <> (NEW.terms_version > OLD.terms_version) AND NEW.change_note IS NULL THEN
      RAISE EXCEPTION 'This change needs a note';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION record_delivery_change() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  now_ jsonb := to_jsonb(NEW);
  before jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END;
  kind text;
BEGIN
  kind := CASE
    WHEN before IS NULL THEN 'created'
    WHEN now_ -> 'terms_version' <> before -> 'terms_version' THEN 'material'
    WHEN TG_TABLE_NAME IN ('delivery_areas', 'delivery_methods')
      AND (now_ -> 'name', now_ -> 'covers', now_ -> 'description')
        IS DISTINCT FROM (before -> 'name', before -> 'covers', before -> 'description') THEN 'wording'
    ELSE 'settings'
  END;
  INSERT INTO delivery_changes (entity, state, area_id, method_id, version, change_type, change_note, old_value, new_value, actor_user_id)
  VALUES (
    CASE TG_TABLE_NAME WHEN 'delivery_states' THEN 'state' WHEN 'delivery_areas' THEN 'area' WHEN 'delivery_methods' THEN 'method' ELSE 'rate' END,
    CASE TG_TABLE_NAME WHEN 'delivery_states' THEN now_ ->> 'state' END,
    CASE TG_TABLE_NAME WHEN 'delivery_areas' THEN (now_ ->> 'id')::uuid WHEN 'delivery_rates' THEN (now_ ->> 'area_id')::uuid END,
    CASE TG_TABLE_NAME WHEN 'delivery_methods' THEN (now_ ->> 'id')::uuid WHEN 'delivery_rates' THEN (now_ ->> 'method_id')::uuid END,
    NEW.version, kind,
    CASE WHEN kind IN ('material', 'wording') THEN now_ ->> 'change_note' END,
    before, now_, NEW.updated_by);
  RETURN NULL;
END;
$$;

-- "Anywhere else in this state" means something different once a named area appears,
-- disappears or covers other places, so customers must confirm the fallback again.
CREATE FUNCTION renew_statewide_terms() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE delivery_areas SET
    terms_version = terms_version + 1,
    change_note = 'Automatic: the area "' || NEW.name || '" was ' || CASE
      WHEN NOT NEW.is_active THEN 'switched off'
      WHEN TG_OP = 'INSERT' THEN 'switched on'
      WHEN NOT OLD.is_active THEN 'switched on'
      ELSE 'changed'
    END,
    updated_by = NEW.updated_by
  WHERE state = NEW.state AND is_statewide;
  RETURN NULL;
END;
$$;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['delivery_states', 'delivery_areas', 'delivery_methods', 'delivery_rates'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION check_delivery_change()', name || '_check_change', name);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION record_delivery_change()', name || '_history', name);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', name || '_set_updated_at', name);
    -- Nothing is deleted, only switched off.
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_change()', name || '_no_delete', name);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_change()', name || '_no_truncate', name);
  END LOOP;
END;
$$;
-- Triggers run in name order, so these follow "..._history".
CREATE TRIGGER delivery_areas_renew_statewide_new AFTER INSERT ON delivery_areas
  FOR EACH ROW WHEN (NOT NEW.is_statewide AND NEW.is_active) EXECUTE FUNCTION renew_statewide_terms();
CREATE TRIGGER delivery_areas_renew_statewide AFTER UPDATE ON delivery_areas
  FOR EACH ROW WHEN (NOT NEW.is_statewide AND (
    NEW.is_active <> OLD.is_active OR (NEW.is_active AND NEW.terms_version > OLD.terms_version)))
  EXECUTE FUNCTION renew_statewide_terms();

CREATE TRIGGER delivery_changes_append_only BEFORE UPDATE OR DELETE ON delivery_changes
  FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE TRIGGER delivery_changes_no_truncate BEFORE TRUNCATE ON delivery_changes
  FOR EACH STATEMENT EXECUTE FUNCTION reject_change();

-- Down Migration

-- Loses nothing, because it refuses to run once anything has been configured.
-- After that, use a new migration or a backup.
SET LOCAL lock_timeout = '5s';
LOCK TABLE delivery_changes IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM delivery_changes) THEN
    RAISE EXCEPTION 'Delivery has been configured: undoing this migration would destroy its history';
  END IF;
END;
$$;
DROP TABLE delivery_changes, delivery_rates, delivery_methods, delivery_areas, delivery_states;
DROP FUNCTION renew_statewide_terms();
DROP FUNCTION record_delivery_change();
DROP FUNCTION check_delivery_change();
