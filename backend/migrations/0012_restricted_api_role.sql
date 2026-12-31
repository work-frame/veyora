-- Up Migration

-- The server signs in as veyora_api, which can only read and write rows. It owns
-- nothing, so it cannot change the schema or switch off the triggers that protect
-- stock, orders and history. Migrations and admin:create use the owner.
--
-- Roles belong to the whole database server, so another database may have created
-- it already. It cannot sign in until it is given a password; see docs/deployment.md.
DO $$
BEGIN
  CREATE ROLE veyora_api NOLOGIN NOINHERIT;
EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
END $$;

GRANT USAGE ON SCHEMA public TO veyora_api;

-- Read, add, change and remove.
GRANT SELECT, INSERT, UPDATE, DELETE ON
  pending_registrations, sessions, password_reset_tokens, rate_limits, addresses,
  categories, products, product_images, product_variants,
  carts, cart_items, cart_add_requests, order_access
TO veyora_api;

-- Never removed.
GRANT SELECT, INSERT, UPDATE ON
  orders, order_emails, stock_reservations, delivery_areas, delivery_methods, delivery_rates
TO veyora_api;
GRANT SELECT, UPDATE ON delivery_states TO veyora_api;

-- History: never changed either.
GRANT SELECT, INSERT ON order_items, order_events, inventory_movements, delivery_changes TO veyora_api;

-- No `role` or `disabled_at`: even a fully compromised server cannot make an administrator.
GRANT SELECT, INSERT (email, password_hash, full_name, phone), UPDATE (password_hash, full_name, phone)
  ON users TO veyora_api;

-- Row Level Security on every table, with a policy for the server only. Anyone else,
-- such as the public roles of Supabase's Data API, sees no rows even if granted access.
-- The server decides who may see which row: its users are not database users.
DO $$
DECLARE name text;
BEGIN
  FOR name IN SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', name);
    IF name <> 'schema_migrations' THEN
      EXECUTE format('CREATE POLICY veyora_api_all ON public.%I TO veyora_api USING (true) WITH CHECK (true)', name);
    END IF;
  END LOOP;

  -- Supabase only: these roles exist there, and may have been given every table.
  FOR name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', name);
    EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', name);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', name);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', name);
  END LOOP;
END $$;

-- Down Migration

-- The role stays, because other databases on the server may use it. Supabase's own
-- grants are not given back: nothing in Veyora uses them.
DO $$
DECLARE name text;
BEGIN
  FOR name IN SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' LOOP
    EXECUTE format('DROP POLICY IF EXISTS veyora_api_all ON public.%I', name);
    EXECUTE format('ALTER TABLE public.%I DISABLE ROW LEVEL SECURITY', name);
  END LOOP;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM veyora_api;
REVOKE INSERT (email, password_hash, full_name, phone), UPDATE (password_hash, full_name, phone) ON users FROM veyora_api;
REVOKE USAGE ON SCHEMA public FROM veyora_api;
