# Staging

The shop on this computer, with the hosted staging database and image storage. For demonstrations and tests with **invented data only**. It is not public and not production.

## State on 1 January 2027

| Part | State |
| --- | --- |
| Supabase project `veyora-staging` | PostgreSQL 17.12, migrations 0001 to 0013, Row Level Security on all 26 tables, Data API off (confirmed by the owner) |
| Role `veyora_api` | Has a password, saved only in `api.env`. **Cannot sign in yet** (NOLOGIN): needs the owner's approval. |
| Migrations 0014 and 0015 | **Not applied.** The current code needs both. |
| Render and Vercel | Nothing exists. The files are ready: `deployment.md`. |
| Images | Buckets not created yet |
| Data | None: no administrator, products or delivery fees |
| Emails | To the mail catcher on this computer. No provider chosen. |

The command below was tested against a stand-in on this computer: PostgreSQL 17 with verified TLS and the restricted role, and a small program in place of Supabase Storage. Not tested yet: Supabase's pooler with this role, its speed from Nigeria, and the hosted storage.

## Start

```sh
cd backend
npm run db:up       # for the mail catcher
npm run staging     # http://localhost:4000, emails at http://127.0.0.1:8026
```

It reads `~/veyora-private/staging/api.env` and changes, in memory only, what differs on this computer: the address, the path of the certificate, and the mail server. **Emails can only go to the mail catcher.** It refuses the owner's role, a connection without `verify-full`, and the keys of another project. Like the real server, it refuses a database that ever held test orders or anything named DEMO.

## Once, in this order

Each step changes the hosted project and needs the owner's approval. `private` and `owner` are set as in `deployment.md`.

| # | Step | How |
| --- | --- | --- |
| 0 | Apply migrations 0014 and 0015 | After a backup: step 8 of "Supabase" in `deployment.md` |
| 1 | Let the server sign in | `ALTER ROLE veyora_api LOGIN;` as the owner |
| 2 | Write the same new `AUTH_SECRET` (`openssl rand -base64 32`) into `owner.env` and `api.env`, and copy the two lines `SUPABASE_URL` and `SUPABASE_SECRET_KEY` from `owner.env` to `api.env` | In an editor |
| 3 | Create the image buckets | `node --env-file="$private/owner.env" backend/dist/cli/prepare-storage.js` |
| 4 | Create the administrator, with a password used nowhere else | Step 12 of "Supabase" in `deployment.md` |
| 4b | Give the administrator sign-in codes. Needed on Render, not for `npm run staging`. | Step 13 of "Supabase" in `deployment.md` |
| 5 | Load the 12 fictional products | `cd backend && node --env-file="$private/owner.env" src/cli/seed-dev.ts` |
| 6 | Enter delivery areas and fees | In the admin pages, under "Delivery". Do not use names that start with DEMO. |

## If it does not start

| Message | Meaning |
| --- | --- |
| `SUPABASE_SECRET_KEY` or `AUTH_SECRET is not filled in` | Step 2 |
| `not permitted to log in`, or `password authentication failed` | Step 1, or a wrong password in `api.env` |
| `timeout exceeded when trying to connect` | No connection within 3 seconds: the network, or a paused project. Free projects pause when unused. |

## Limits

- If the database stops answering in the middle of a request, that request waits. `/health/ready` reports the outage after 4 seconds.
- The session pooler allows a limited number of connections for each role. This command uses at most 5.
