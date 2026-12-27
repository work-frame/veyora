# Deployment

Nothing is deployed, and no hosting has been chosen. Phase 10 completes this document. Local setup is in `backend/README.md`.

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

The process reads real environment variables (listed in `.env.example`) and does not load `.env`. It stops cleanly on `SIGTERM`, waiting up to 10 seconds for open requests.

## Requirements

- A reverse proxy providing HTTPS, serving the static frontend and forwarding `/api/` and `/media/`. It must allow request bodies of at least 2 MB. Set `TRUST_PROXY_HOPS` to match.
- Do not publish the repository root: it contains `backend/`, `.git/` and `docs/`. Copy only the HTML files, `admin/`, `css/`, `js/` and `assets/`.
- Use `/health/live` for restarts and `/health/ready` for routing. Do not restart on readiness failures; that does not fix a database outage.
- Logs are JSON on standard output.
- A working SMTP service with TLS. Without it nobody can register or reset a password.
- `UPLOAD_DIR` on a disk that survives restarts and releases. A host with temporary disks, or more than one server, needs object storage instead: write a second `ImageStorage`. Use a directory only for this: the default, `uploads` inside `backend/`, would be lost when a release replaces the folder.
- `PUBLIC_ORIGIN` set to the exact https address customers use.

## Before launch

- Remove metadata from uploaded photos, and add the clean-up command (designs in `backend-architecture.md`, under Images).
- Run migrations with one database role and the API with another that does not own the tables. An owner can switch off the triggers that protect stock history.

## First admin

```sh
npm run admin:create:prod -- --email you@example.com --name "Your Name"
```

It prompts for a password of at least 15 characters. It works only while no admin exists.

## Backup and restore

Outline only; **not yet rehearsed**.

```sh
pg_dump --format=custom --file=veyora.dump "$DATABASE_URL"
pg_restore --dbname="$EMPTY_DATABASE_URL" --no-owner veyora.dump
```

Back up `UPLOAD_DIR` too, after the database, so that every file the database names is in the copy.

Before launch: automatic daily backups stored off the server, point-in-time recovery if the host offers it, and one full practice restore.
