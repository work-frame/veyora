# Staging

For demonstrations and tests with **invented data only**. It is not production. Three things are called staging:

| | What it is |
| --- | --- |
| The staging database and storage | The hosted Supabase project `veyora-staging` |
| The hosted staging API | On Render, intended to use that project (not verified) |
| The local staging server | `npm run staging`: the shop on this computer, not public, **using the hosted staging database**. If the hosted API is connected to the same project, which is not verified, changes made through either one appear in both. |

## State

The dated facts below describe the time of their check or report, and say nothing about now. Check again before relying on them. What is listed as unverified was not established at any time. "Reported" means by the owner; where the date of the check itself is not known, only the date of the report is given.

### Reported by the owner

| Part | State at the last check | Date |
| --- | --- | --- |
| Role `veyora_api` | LOGIN enabled: it can sign in | Reported 2 January 2027, check not dated |
| Migrations | 0001 to 0015 applied | Reported 2 January 2027, check not dated |
| Administrator | One account, with sign-in codes (MFA) set up and verified | Reported 2 January 2027, check not dated |
| Sample products and orders | None loaded | Reported 2 January 2027, check not dated |
| Render, live commit | `d98c2ae`, reported as healthy. **Which endpoint was checked is not recorded.** The staging Blueprint sets Render's own check to `/health/live`, which does not ask the database, so this does not show that the database was reachable (`/health/ready`). | Reported 2 January 2027, check not dated |
| Render, Blueprint Auto Sync and service Auto-Deploy | Both off | Reported 2 January 2027 |
| Supabase, Data API | Off | Recorded 1 January 2027 |

### Other reported or recorded facts, not independently verified

| Part | State | Date |
| --- | --- | --- |
| Vercel | `SHOP_ENVIRONMENT=staging` and `REVIEW_MODE=true`, for "Production" only. This does not tell which branch is the Production Branch. | Reported 2 January 2027 |
| Supabase, database | PostgreSQL 17.12. Row Level Security on all 26 tables, counted when only migrations 0001 to 0013 were applied. | Recorded 1 January 2027 |

### Unverified

- Which Supabase project the API on Render is connected to, and whether it reaches the database
- From which commit and branch the live storefront on Vercel was built
- Whether the image buckets exist, and their permissions
- Delivery areas and fees
- Vercel's Production Branch, and whether the branch `staging` exists on GitHub
- Which mail service Render uses
- `SHOP_ENVIRONMENT` and `REVIEW_MODE` on Render, see below

### Settings that Render needs

Every version after `4a5f0d8` needs them, or the server does not start. The reported live version is older.

| Setting | Value | Where it is set |
| --- | --- | --- |
| `SHOP_ENVIRONMENT` | `staging` | Fixed in `deploy/render.staging.yaml` |
| `REVIEW_MODE` | `true` | Fixed in `deploy/render.staging.yaml` |

Do not add them by hand. They are expected to arrive with a sync of the Blueprint. **A sync may change other settings or deploy,** so it is reviewed and approved first: `deployment.md`.

### Registration without confirming the email

Approved by the owner on 2 January 2027, for staging only. The server decides it from its own settings; nothing in the browser can.

| | `SHOP_ENVIRONMENT=staging` **and** `REVIEW_MODE=true` | Everything else, so also the real shop |
| --- | --- | --- |
| `POST /auth/register` | 202, `{ message, accountReady: true }`. The customer's account exists at once. Not signed in yet: the page links to sign-in. | 202, `{ message }`. No account until the emailed link **and** the password are entered. |
| Email | None | The confirmation, or a note to the owner of an existing account |
| The address has an account | The same answer as for a new address. The account stays as it is, with its own password. Nobody is told. | The same answer as for a new address |
| Registration that waits for its link | Not activated by itself. Registering again creates the account with the new password, and ends all older links of that address. | Ends after 24 hours |

Settings that do not fit together stop the server, as before. The limits (3 registrations an hour for each address, 20 for each visitor), the password rules, and the administrator's password and sign-in codes are the same in both.

**Accepted for staging only:**

- Nobody has shown that an address is theirs. Anyone can take an address that has no account yet, so use invented data.
- The answer does not say whether an address had an account. But someone who registers it and then tries to sign in with that password can find out: it works only if the address was new. Without an email, this cannot be hidden.

**Recovering a password still needs a working mail service.** "Forgot password?" is the same in both shops: a link that works once, for 30 minutes, sent only by email. There is no other way, and none may be added. Without a mail service, a forgotten password on staging cannot be replaced: register another invented address. Order emails need the service too.

**Never copy accounts from staging to the real shop:** their addresses are not confirmed.

### Delivery names that start with DEMO

The delivery history keeps every name for ever. A server refuses to start when one began with "DEMO ", because that marks invented data. Names like this were entered on staging on 2 January 2027, so the owner approved an exception: with `SHOP_ENVIRONMENT=staging` **and** `REVIEW_MODE=true` the server starts all the same.

- Every other server, so also the real shop, still refuses such a database. **The staging database can never become the real one.**
- Test orders are refused on staging too.
- The admin pages no longer accept a new name that starts with "DEMO ". What has one can still be edited and switched off.

### The local staging server

`npm run staging`, below, was tested against a stand-in on this computer: PostgreSQL 17 with verified TLS and the restricted role, and a small program in place of Supabase Storage. Not tested as of 1 January 2027: Supabase's pooler with this role, its speed from Nigeria, and the hosted storage.

## Start

```sh
cd backend
npm run db:up       # for the mail catcher
npm run staging     # http://localhost:4000, emails at http://127.0.0.1:8026
```

It reads `~/veyora-private/staging/api.env` and changes, in memory only, what differs on this computer: the address, the path of the certificate, and the mail server. **Emails can only go to the mail catcher.** It refuses the owner's role, a connection without `verify-full`, and the keys of another project. It also refuses to start unless `api.env` has `SHOP_ENVIRONMENT=staging` and `REVIEW_MODE=true`, because it sends the order emails that wait in the staging database. Like the real server, it refuses a database that ever held test orders or anything named DEMO.

## Once, in this order

Each step that changes the hosted project needs the owner's approval. **Reported as done: steps 0, 1, 4 and 4b.** Do not repeat them. `private` and `owner` are set as in `deployment.md`.

| # | Step | How |
| --- | --- | --- |
| 0 | Apply migrations 0014 and 0015 | After a backup: step 8 of "Supabase" in `deployment.md` |
| 1 | Let the server sign in | `ALTER ROLE veyora_api LOGIN;` as the owner |
| 2 | Copy the two lines `SUPABASE_URL` and `SUPABASE_SECRET_KEY` from `owner.env` to `api.env`. This can be done at any time. `AUTH_SECRET` must be the same in both files. Make a new one (`openssl rand -base64 32`) **only while no administrator exists.** One is reported to exist, so keep the existing value: with a new one, the administrator's password and sign-in codes must be set up again. | In an editor |
| 2b | In `api.env`, set `SHOP_ENVIRONMENT=staging` and `REVIEW_MODE=true`. The example file has the values of the real shop. | In an editor |
| 3 | Create the image buckets | `node --env-file="$private/owner.env" backend/dist/cli/prepare-storage.js` |
| 4 | Create the administrator, with a password used nowhere else | Step 12 of "Supabase" in `deployment.md` |
| 4b | Give the administrator sign-in codes. Needed on Render, not for `npm run staging`. | Step 13 of "Supabase" in `deployment.md` |
| 5 | Load the 12 fictional products | `cd backend && node --env-file="$private/owner.env" src/cli/seed-dev.ts` |
| 6 | Enter delivery areas and fees | In the admin pages, under "Delivery". Names cannot start with DEMO: use "Sample". |

## If it does not start

| Message | Meaning |
| --- | --- |
| `SUPABASE_SECRET_KEY` or `AUTH_SECRET is not filled in` | Step 2 |
| `SHOP_ENVIRONMENT must be "staging"` or `REVIEW_MODE must be "true"` | Step 2b |
| `not permitted to log in`, or `password authentication failed` | Step 1, or a wrong password in `api.env` |
| `timeout exceeded when trying to connect` | No connection within 3 seconds: the network, or a paused project. Free projects pause when unused. |

## Limits

- If the database stops answering in the middle of a request, that request waits. `/health/ready` reports the outage after 4 seconds.
- The session pooler allows a limited number of connections for each role. This command uses at most 5.
