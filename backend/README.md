# Veyora API

Node 22 (22.18 or newer), TypeScript, Express 5, PostgreSQL 17. See `../docs/backend-architecture.md` for the design.

## Run locally

```sh
cd backend
npm install
cp .env.example .env     # local-only values
npm run db:up            # PostgreSQL on 127.0.0.1:5433 and a local mail catcher
npm run db:migrate
npm run dev              # storefront and API at http://localhost:4000
```

Use `localhost`, not `127.0.0.1`: sign-in requires the address to match `PUBLIC_ORIGIN`.

Emails are not really sent. Read them, including confirmation and reset links, at http://127.0.0.1:8026.

Create the admin account (it prompts for a password of at least 15 characters):

```sh
npm run admin:create -- --email you@example.com --name "Your Name"
```

On this computer it can sign in with the password alone. To try the second factor: `npm run admin:codes -- --email you@example.com`. A real server requires it.

Passwords saved before 1 January 2027 no longer work. Reset them by email; the link arrives at the mail catcher.

Optionally load the storefront's 12 **fictional** sample products (needs an admin and an empty catalogue; refuses to run in production):

```sh
npm run db:seed
```

### Test orders

The shop offers pay on delivery, but has no delivery areas until you enter them. To try the whole shop on your own computer without real orders, set `ALLOW_TEST_ORDERS=true` in `.env`, then load **invented** delivery areas and fees (needs an admin and an empty delivery configuration):

```sh
npm run db:seed:demo-delivery
```

`npm run dev` then offers "Test order – no payment taken". Such orders are never marked as paid. From then on this database works only with that setting, and never with the real server (`npm start`). See `../docs/security.md`, Test orders.

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | Type-check source and tests |
| `npm run test:unit` | Tests that need no database |
| `npm run test:integration` | Tests against `TEST_DATABASE_URL` |
| `npm test` | Both |
| `npm run build` then `npm start` | Compiled server (reads real environment variables, not `.env`) |
| `npm run db:migrate` | Apply new migrations |
| `npm run storage:prepare` | Create the image bucket in Supabase Storage, if configured |
| `npm run admin:codes` | Set up or replace an administrator's sign-in codes |
| `npm run storage:backup` | Save the pictures in use to a folder, or put them back |
| `npm run storage:cleanup` | List uploaded images that nothing uses; `-- --apply` sets them aside |
| `npm run test:supabase` | Test Supabase Storage, local or staging, with the settings in `.env` or the environment |
| `npm run demo`, `npm run demo:reset` | The client demonstration, in a database of its own: `../docs/demo.md` |
| `npm run staging` | The shop here with the hosted staging database: `../docs/staging.md` |
| `npm run db:stop` | Stop PostgreSQL and the mail catcher, keeping database data |

The integration tests create and erase their own `veyora_<name>_test` databases, one per file, so they run in parallel. Your development data is not touched.

Uploaded images are saved in `backend/uploads/` (`UPLOAD_DIR`), which Git ignores.

## Migrations

Plain SQL files in `migrations/`, applied in name order inside one transaction and recorded in `schema_migrations`.

1. Add `NNNN_description.sql` with `-- Up Migration` and `-- Down Migration` sections.
2. Run `npm run db:migrate` and `npm run test:integration` (which checks up, down and up again).
3. Update `../docs/database-design.md`.

A migration that awaits approval stays in `../docs/proposals/`. Tests run it on their own temporary databases; `npm run db:migrate` cannot see it.

Never edit a migration that has been applied to a shared database. The command only moves forward; undo with a new migration.
