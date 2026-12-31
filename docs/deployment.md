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

One project for staging and a separate one for the real shop. Never copy the demonstration database.

1. Create the project. Switch the **Data API off** in its settings, and turn on two-factor sign-in for the account.
2. Download the database certificate from the project's database settings and place it on the server.
3. Migrate as the owner. Use the direct connection, or the **session** pooler (port 5432) on a network without IPv6. Not the transaction pooler (port 6543).

   ```sh
   DATABASE_URL="<owner's address>?sslmode=verify-full&sslrootcert=<certificate>" npm run db:migrate:prod
   ```
4. Give the server's role a long random password, with `psql` as the owner. The prompt keeps it out of the history: `ALTER ROLE veyora_api LOGIN;`, then `\password veyora_api`.
5. Set `DATABASE_URL` for the server with the user `veyora_api` (`veyora_api.<project>` through the pooler), `sslmode=verify-full` and `sslrootcert`.
6. Set `SUPABASE_URL` and `SUPABASE_SECRET_KEY`, then run `npm run storage:prepare:prod` once.
7. Run `admin:create:prod` with the **owner's** address: the server's role cannot make administrators.

## Requirements

- A reverse proxy providing HTTPS, serving the static frontend and forwarding `/api/` and `/media/`. It must allow request bodies of at least 2 MB. Set `TRUST_PROXY_HOPS` to match.
- Do not publish the repository root: it contains `backend/`, `.git/` and `docs/`. Copy only the HTML files, `admin/`, `css/`, `js/` and `assets/`.
- Use `/health/live` for restarts and `/health/ready` for routing. Do not restart on readiness failures; that does not fix a database outage.
- Logs are JSON on standard output.
- A working SMTP service with TLS. Without it nobody can register or reset a password.
- Only without Supabase Storage: `UPLOAD_DIR` on a disk that survives restarts and releases. A host with temporary disks, or more than one server, needs Supabase Storage instead. Use a directory only for this: the default, `uploads` inside `backend/`, would be lost when a release replaces the folder.
- `PUBLIC_ORIGIN` set to the exact https address customers use.

## Before launch

- Add the clean-up command for unused images (design in `backend-architecture.md`, under Images).

## First admin

```sh
npm run admin:create:prod -- --email you@example.com --name "Your Name"
```

It prompts for a password of at least 15 characters. It works only while no admin exists.

## Backup and restore

Rehearsed locally on 2026-12-31 for the database, with an identical result. **Not yet rehearsed on a server or with uploaded images.**

```sh
pg_dump --format=custom --file=veyora.dump "$DATABASE_URL"
pg_restore --dbname="$EMPTY_DATABASE_URL" --no-owner veyora.dump
```

Back up `UPLOAD_DIR` too, after the database, so that every file the database names is in the copy.

Before launch: automatic daily backups stored off the server, point-in-time recovery if the host offers it, and one full practice restore.
