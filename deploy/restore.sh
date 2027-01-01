#!/bin/sh
# Restores a backup into an EMPTY database, such as a new Supabase project.
#
#   DATABASE_URL="<owner's address of the new database>" deploy/restore.sh <file.dump>
#
# It refuses a database that already has tables, so it cannot overwrite a shop.
# Everything is restored, or nothing. Afterwards give veyora_api a password, as in
# docs/deployment.md, and point the server at the new database.
set -eu
# The address holds a password, so it must not become an argument, which everyone can see.
if [ -z "${VEYORA_DATABASE_SET:-}" ]; then
  : "${DATABASE_URL:?Set DATABASE_URL to the address of the owner of the new database}"
  exec node "$(dirname "$0")/with-database.mjs" sh "$0" "$@"
fi
file=${1:?Name the backup file}
if [ -f "$file.sha256" ]; then (cd "$(dirname "$file")" && sha256sum -c "$(basename "$file").sha256"); else echo "No checksum beside the file: not checked."; fi

tables=$(psql -X -At -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'")
if [ "$tables" != 0 ]; then echo "This database already has $tables tables. Restore into an empty one." >&2; exit 1; fi

# What a backup of one schema leaves out.
psql -X -q -v ON_ERROR_STOP=1 <<'SQL'
CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;
DO $$ BEGIN CREATE ROLE veyora_api NOLOGIN NOINHERIT; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
SQL

# The schema itself exists already, and the default rights belong to the old server.
list=$(mktemp)
trap 'rm -f "$list"' EXIT
pg_restore --list "$file" | grep -v -E ' SCHEMA - public |COMMENT - SCHEMA public |DEFAULT ACL ' > "$list"
pg_restore --no-owner --single-transaction --exit-on-error --use-list="$list" --dbname="$PGDATABASE" "$file"

# A new project may give Supabase's public roles rights on every new table. Migration 0012 took them away.
psql -X -q -v ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE name text;
BEGIN
  FOR name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', name);
    EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', name);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', name);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', name);
  END LOOP;
END $$;
SQL
psql -X -At -v ON_ERROR_STOP=1 -c "SELECT 'Restored: ' || (SELECT count(*) FROM orders) || ' orders, ' || (SELECT count(*) FROM products) || ' products, ' || (SELECT count(*) FROM users) || ' accounts. Newest migration: ' || (SELECT max(name) FROM schema_migrations)"
