# Deployment

Nothing is deployed. The database and images will be on Supabase; the host for Express is not chosen. Phase 10 completes this document. Local setup is in `backend/README.md`.

## Build and start

```sh
cd backend
npm ci
npm run build
npm prune --omit=dev
npm run db:migrate:prod   # once per release, before starting
npm start
```

**Migration 0006 needs a stop.** It renames a column, so the old version cannot run on the new schema, nor the new version on the old one. Back up, stop the API, migrate, then start the new version. It checks stock against its history first and changes nothing if they disagree. It can be undone without loss only until the first order exists.

**Migrations 0007 and 0008** only add tables, so the old version keeps working on the new schema. Apply them in number order, before starting the new version. 0007 needs a brief lock on `users` and gives up after 5 seconds if it cannot get it; run it again. It can be undone only until delivery is configured.

**Migration 0009** refuses to run if an order already exists, and cannot be undone once one does. The server cancels overdue unpaid orders every minute and at startup; several servers may do this at once.

**Migration 0010** only adds to the schema, so the old version keeps working on it. Apply it before starting the new version, which needs it. It can be undone only until the first link, order email or request to cancel exists.

**Migration 0011:** the current code needs it, because without it opening or changing an existing order fails, and so do retries of order emails. When applying it, stop the old version first. It cannot mark orders as shipped on the new schema, because it knows no carrier. It can be undone only until an administrator has managed an order.

**Order emails** are sent by the server itself, at once and every minute. Watch the log for "Gave up on an order email". `SIGTERM` waits up to 10 seconds for the email being sent.

**Test data is refused.** At startup the server checks that the database never held test orders or demonstration delivery fees, and exits if it did, or if it cannot check because the database is unreachable or not migrated. So start with a clean database, never a copy of a development one, and let the host restart the process if the database comes up later. `ALLOW_TEST_ORDERS` must not be set.

The process reads real environment variables (listed in `.env.example`) and does not load `.env`. It stops cleanly on `SIGTERM`, waiting up to 10 seconds for open requests.

**Migration 0012** adds the role the server must use. Existing code keeps working as the owner, except that a production server refuses to start as one.

## Supabase

One project for staging and a separate one for the real shop. Never copy the demonstration database. Everything below was rehearsed on a local Supabase on 2026-12-31, except the parts that exist only on supabase.com.

**In the browser, by the owner**

1. Sign up at supabase.com and turn on two-factor sign-in for the account.
2. Create a project named `veyora-staging`, on the Free plan, in London or Frankfurt. Let it generate the database password and keep it in a password manager.
3. In the project's API settings, switch the **Data API off**. Veyora does not use it.
4. In the database settings, download the **certificate** and save it as `deploy/database-ca.crt`. Git ignores it.
5. Under **Connect**, copy the address of the **Session pooler** (port 5432). The direct connection also works on a network with IPv6. Do not use the transaction pooler (port 6543).
6. Under **API keys**, create or copy a **secret key** (`sb_secret_...`). Never the publishable one.
7. Put these in a new file `deploy/staging.env`, which Git ignores, and allow only yourself to read it (`chmod 600`):

   ```
   OWNER_DATABASE_URL=<the address from step 5, with the password>?sslmode=verify-full&sslrootcert=<full path of the certificate>
   SUPABASE_URL=https://<project>.supabase.co
   SUPABASE_SECRET_KEY=<the key from step 6>
   ```

   In the password, write special characters percent-encoded, such as `%40` for `@`.

**On the command line**, in `backend/`, after `npm run build` and with the other settings of `deploy/api.env.example`:

8. `DATABASE_URL=$OWNER_DATABASE_URL npm run db:migrate:prod`
9. Give the server's role a long random password, with `psql "$OWNER_DATABASE_URL"`: `ALTER ROLE veyora_api LOGIN;`, then `\password veyora_api`. The prompt keeps it out of the history.
10. The server's own `DATABASE_URL` is the same address with the user `veyora_api` (through the pooler: `veyora_api.<project>`) and that password.
11. `npm run storage:prepare:prod`, then `npm run test:supabase` with `SUPABASE_URL` and `SUPABASE_SECRET_KEY` set.
12. `DATABASE_URL=$OWNER_DATABASE_URL npm run admin:create:prod -- --email ... --name ...`. The server's role cannot make administrators.

A production server refuses to start as the owner of the tables, without `sslmode=verify-full`, and on a database that held test data.

## One server with containers

`deploy/` runs the shop on one Linux server with Docker: Caddy for HTTPS, the storefront and the way to the API, and the API behind it. Nothing else is public.

1. Point the domain's DNS at the server, and open ports 80 and 443.
2. Copy `deploy/api.env.example` to `deploy/api.env` (`chmod 600`) and fill it in. Put the database certificate beside it as `database-ca.crt`.
3. Run `node deploy/check-launch.mjs`. It must report that the storefront is ready.
4. `SITE_ADDRESS=<domain> docker compose -f deploy/compose.yaml up -d --build`

Caddy gets the certificate by itself. The Content Security Policy is in `deploy/Caddyfile`, and the development server uses the same one.

## Requirements

- `deploy/` meets these. Without it: a reverse proxy providing HTTPS, serving the static frontend and forwarding `/api/` and `/media/`. It must allow request bodies of at least 2 MB. Set `TRUST_PROXY_HOPS` to match.
- Do not publish the repository root: it contains `backend/`, `.git/` and `docs/`. Copy only the HTML files, `admin/`, `css/`, `js/` and `assets/`.
- Use `/health/live` for restarts and `/health/ready` for routing. Do not restart on readiness failures; that does not fix a database outage.
- Logs are JSON on standard output.
- A working SMTP service with TLS. Without it nobody can register or reset a password.
- Only without Supabase Storage: `UPLOAD_DIR` on a disk that survives restarts and releases. A host with temporary disks, or more than one server, needs Supabase Storage instead. Use a directory only for this: the default, `uploads` inside `backend/`, would be lost when a release replaces the folder.
- `PUBLIC_ORIGIN` set to the exact https address customers use.

## Before launch

- `node deploy/check-launch.mjs` finds preview text and missing contact details.
- Run `npm run storage:cleanup:prod` now and then, and read the list before adding `-- --apply`.

## First admin

```sh
npm run admin:create:prod -- --email you@example.com --name "Your Name"
```

It prompts for a password of at least 15 characters. It works only while no admin exists.

## Backup and restore

```sh
DATABASE_URL="<owner's address>" deploy/backup.sh ~/veyora-backups
DATABASE_URL="<owner's address of an EMPTY database>" deploy/restore.sh ~/veyora-backups/veyora-<time>.dump
```

Rehearsed on 2026-12-31, from PostgreSQL 17 into a local Supabase, with orders and payments: every row, right, policy, rule and trigger was identical, and the server ran on it. The restore refuses a database that has tables, and a file whose checksum is wrong. **Still to rehearse on the hosted staging project.** Do not use a plain `pg_restore` there: it fails on what Supabase already has.

After restoring, repeat steps 9 and 10 above: passwords of roles are not in a backup.

- The Free plan makes **no** automatic backups, and Pro makes daily ones. Before launch, run `backup.sh` every day and keep copies off the server.
- Images are in Supabase Storage and not in the database backup. Removed images are kept for 30 days.
