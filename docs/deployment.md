# Deployment

**Staging is hosted, as reported by the owner on 2 January 2027: the storefront on Vercel, the API on Render. The real shop is not hosted.** The hosting was decided on 1 January 2027: Vercel for the storefront, Render for the API, Supabase for the database and images, GitHub for the code, and at first the addresses that Vercel and Render give. This replaces the earlier plan with one server and a Cloudflare tunnel. Its files in `deploy/` (`Dockerfile`, `compose*.yaml`, `Caddyfile*`, `release.sh`, `switch.sh`, `tunnel.env.example`) still work and are not used.

Local setup: `backend/README.md`. The state of staging, and the shop here with the staging database: `staging.md`.

## How it fits together

```
Browser ── https://<name>.vercel.app
             ├─ pages, styles, scripts      Vercel, from site/
             └─ /api/*  ── + PROXY_SECRET ─► https://<name>.onrender.com   Express
                                              ├─► Supabase PostgreSQL, as veyora_api
                                              └─► Supabase Storage
Browser ◄─ product pictures ── Supabase Storage (public)
```

**Why the browser never calls Render itself.** `vercel.app` and `onrender.com` are different sites. Browsers that block third-party cookies would keep nobody signed in and lose guest carts; this was tried in Chrome. Through Vercel there is one site, so the cookies stay `HttpOnly`, `Secure`, `SameSite=Lax` and `__Host-`, the check of `Origin` stays exact, and no CORS is needed. **Do not add CORS.**

**Why there is a shared secret.** The address on Render is public. Called directly, anyone could invent the visitor's address and escape the limits; this was tried too. So the API answers only requests with `PROXY_SECRET`, which Vercel adds and visitors cannot see. Vercel also [replaces any address a visitor claims](https://vercel.com/docs/headers/request-headers), so the first address in `X-Forwarded-For` is then the real one. Only `/health/live` and `/health/ready` answer without it.

## Staging and the real shop

Two of everything, which share nothing. **This is the intended configuration, not a verified live one:** that staging really uses this Supabase project, this kind of mail service and secrets of its own has not been checked on the hosts.

| | Staging (intended) | Real shop (planned) |
| --- | --- | --- |
| Supabase project | `veyora-staging` | `veyora-production` (does not exist) |
| Render | Blueprint `deploy/render.staging.yaml`, free plan | Blueprint `deploy/render.production.yaml`, **paid plan** |
| Vercel project, and the "Production Branch" planned for it (**not verified on Vercel**) | Branch `staging` | Branch `production` |
| Email | A service that only catches mail, on port 2525 | A real email service |
| Data | Invented only | Real |
| `AUTH_SECRET`, `PROXY_SECRET`, all passwords and keys | Its own | Its own |

Vercel's free plan is [for non-commercial use only](https://vercel.com/docs/limits/fair-use-guidelines), so the real shop needs a paid one. Render's free plan [sleeps after 15 minutes and blocks the mail ports 25, 465 and 587](https://render.com/docs/free): orders would not expire and emails would not leave.

### What is confirmed about deploying

| Basis | What |
| --- | --- |
| **Confirmed** in the repository's files | `vercel.json` allows automatic Git deployments only for the branches `staging` and `production`, and its `ignoreCommand` skips builds outside Vercel's "Production" environment: see below. Both Blueprints name the branch `main` and have `autoDeployTrigger: "off"`. |
| **Reported by the owner** on 2 January 2027 | The storefront is hosted on Vercel and the API on Render. On Render, Auto Sync and Auto-Deploy are off. On Vercel, `SHOP_ENVIRONMENT` and `REVIEW_MODE` are set for "Production" only. |
| **Not verified** | Which branch is the Vercel project's Production Branch, whether the branch `staging` exists on GitHub, and that a push to it publishes. **Also from which commit and branch the live storefront was built: this must be established before the first push that publishes a storefront.** The scope "Production" of a setting does not tell which branch that is. |
| **Expected,** not tried here | How Render and Vercel react to a push or a sync, as described below |

**`vercel.json` has two separate filters:**

| Setting | Looks at | Effect |
| --- | --- | --- |
| `deploymentEnabled` | The branch | Automatic Git deployments are on for `staging` and `production`, and off for every other branch |
| `ignoreCommand`: `[ "$VERCEL_ENV" != production ]` | `VERCEL_ENV`, the environment on Vercel. **Not a branch name.** | `production`: the build continues. `preview`, `development` or empty: it is skipped. |

- So a push to `staging` is built only if Vercel treats it as a Production deployment.
- Neither setting establishes which branch is the Production Branch. Only the project on Vercel shows that.
- Deployments started by hand or with Vercel's command line are not necessarily stopped by the branch filter.

**Render has two separate switches. Both must stay off:**

| Switch | Belongs to | Expected when it is on |
| --- | --- | --- |
| Auto Sync | The Blueprint | A push to the Blueprint's branch that changes its file applies the file: settings, plan, commands. That may also deploy. |
| Auto-Deploy | The service | A push to the service's branch deploys the new code |

So a push to `main` is expected to leave Render alone **only while both are off,** and Vercel is expected to ignore `main`. `autoDeployTrigger: "off"` is about the second switch only. Look at both on Render before every push.

**A manual sync of the Blueprint is not harmless.** It may change any setting of the service that the file names, and may deploy. Review every change that Render lists, and apply it only after the owner's approval.

## Settings

`deploy/render.env.example` and `deploy/vercel.env.example` list and explain them. Enter the values on the websites of Render and Vercel, never in a file of the repository.

| Name | Where | Secret |
| --- | --- | --- |
| `DATABASE_URL`, `AUTH_SECRET`, `SUPABASE_SECRET_KEY`, `SMTP_URL` | Render | Yes |
| `PROXY_SECRET` | Render **and** Vercel, the same value | Yes |
| `PUBLIC_ORIGIN`, `SUPABASE_URL`, `MAIL_FROM`, `ORDER_ALERT_EMAILS`, `CONTACT_EMAIL` | Render | No |
| `NODE_ENV`, `NODE_VERSION`, `HOST`, `DATABASE_POOL_MAX` | Render, from the Blueprint | No |
| `SHOP_ENVIRONMENT`, `REVIEW_MODE` | Render, from the Blueprint, **and** Vercel, "Production" only. The same values. | No |
| `VEYORA_API_HOST` | Vercel, "Production" only | No |
| `VEYORA_ALLOW_SEARCH` | Vercel, only once the real shop opens | No |
| The owner's database address | **Only on the owner's computer** | Yes |

**Which shop it is.** Three things must fit together:

| | Staging | Real shop |
| --- | --- | --- |
| `SHOP_ENVIRONMENT` | `staging` | `production` |
| `REVIEW_MODE` | `true` | `false` |
| `reviewNotice` in `js/config.js` | A text | `null` |

- **The website** is not built with any other combination. The build needs both settings everywhere, and checks `reviewNotice` too.
- **The server** needs both settings with `NODE_ENV=production`, or with a database on another computer. Without them, or if they do not fit, it does not start. In local development with a database on the same computer it starts without them, but still refuses a `SHOP_ENVIRONMENT` that `REVIEW_MODE` does not fit. It does not check `reviewNotice`; the hosted check compares that with the API.
- `reviewNotice` is part of the code, so **one commit cannot be built for both shops.**
- **On Vercel, "Production" is only the name of a scope.** The staging project uses it too. It does not make staging the real shop, and does not tell which branch is the Production Branch.
- **On Render, both are fixed values in the Blueprint.** Do not add them by hand. While Auto Sync is off, they are expected to arrive only with a manual sync, which must be reviewed and approved first: see above.

**`AUTH_SECRET` can neither be lost nor changed without consequences.** Every password hash, session and sign-in code depends on it. With a new value, everyone is signed out, customers must reset their password by email, and the administrator's password and codes must be set up again. Keep it in a password manager, apart from the database backups. A restored database needs the same value.

**To replace `PROXY_SECRET`** without an interruption: on Render set `<old>,<new>`; on Vercel set `<new>` and deploy again; then on Render set `<new>`.

## Supabase

One project for staging and a separate one for the real shop, `production`. **They share nothing:** each has its own passwords, keys, certificate and private folder. Go through all steps below for staging first, and again from step 2 for production. Never copy the demonstration database, and never copy customers' data to staging. Everything below was rehearsed on a local Supabase on 2026-12-31, except the parts that exist only on supabase.com.

**In the browser, by the owner**

1. Sign up at supabase.com and turn on two-factor sign-in for the account.
2. Create a project named `veyora-staging` or `veyora-production`, in Frankfurt, like the API on Render. The Free plan is enough for staging. For production the owner chooses the plan; the Free plan makes no backups. Let it generate the database password and keep it in a password manager.
3. In the project's API settings, switch the **Data API off**. Veyora does not use it.
4. In the database settings, download the **certificate**.
5. Under **Connect**, copy the address of the **Session pooler** (port 5432). The direct connection also works on a network with IPv6. Do not use the transaction pooler (port 6543).
6. Under **API keys**, create or copy a **secret key** (`sb_secret_...`). Never the publishable one.

**On the development computer**, in the folder of the repository, at the commit that will be released

7. Make a private folder for the project, outside the repository, so that Git can never take it:

```sh
project=staging                              # later: production
private="$HOME/veyora-private/$project"
(umask 077 && mkdir -p "$private" && cp deploy/api.env.example "$private/owner.env" && cp deploy/api.env.example "$private/api.env")
```

   Fill in the files. The example has the values of the real shop: for staging, write `SHOP_ENVIRONMENT=staging` and `REVIEW_MODE=true` in `api.env`. If a value is not known yet, such as the domain or the email service, wait for it. Do not invent one.

   | File in the private folder | Content |
   | --- | --- |
   | `database-ca.crt` | The certificate from step 4 |
   | `owner.env` | **Never leaves this computer, and never goes to Render.** `AUTH_SECRET` is the same value as on Render, for the two administrator commands. `DATABASE_URL` is the address from step 5 with its password, and ends with `?sslmode=verify-full&sslrootcert=<full path of the certificate on this computer>` |
   | `api.env` | For `npm run staging`, and a private note of what is entered on Render. Its `DATABASE_URL` comes in step 10. |

   Write each value as it is, **without quotation marks** and with nothing after it. Inside an address, percent-encode special characters in passwords, such as `%40` for `@` and `%23` for `#` (`$` may stay). **Never load these files with `source` or `.`:** the shell would cut an address at its `&`. The commands here read them safely. `owner` runs a PostgreSQL tool as the owner. The password reaches it through its environment; as an argument, every user of the computer could see it:

```sh
owner() { node --env-file="$private/owner.env" deploy/with-database.mjs "$@"; }
(cd backend && npm ci && npm run build)
```

8. **The initial migration.** This is the moment at which an empty database gets all its tables. Have the list of files approved by the owner first. The first number must be 0.

```sh
owner psql -At -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'"
ls backend/migrations
node --env-file="$private/owner.env" backend/dist/db/migrate-cli.js
owner psql -At -c 'SELECT name FROM schema_migrations ORDER BY name'
```

9. Give the server's role a long random password, and only then let it sign in. Start `owner psql` and enter `\password veyora_api`: the prompt keeps the password out of the history, and only a value made from it is sent. Then, **after the owner's approval,** `ALTER ROLE veyora_api LOGIN;`. What someone could do with this password: see "Administrators" in `security.md`. To close the door again: `ALTER ROLE veyora_api NOLOGIN;`, which does not end open connections.
10. In `api.env`, `DATABASE_URL` is the same address with the user `veyora_api` (through the pooler: `veyora_api.<project>`) and that password.
11. Prepare the storage for images:

```sh
node --env-file="$private/owner.env" backend/dist/cli/prepare-storage.js
```

For staging only, not for the real shop, also test it: `(cd backend && node --env-file="$private/owner.env" --test 'test/supabase/**/*.test.ts')`.
12. Create the first administrator, **once for each project**. It asks for a password of at least 15 characters, and refuses if an administrator exists. The server's role cannot do this.

```sh
node --env-file="$private/owner.env" backend/dist/cli/create-admin.js --email <email> --name "<name>"
```

13. Give that administrator sign-in codes. Have an authenticator app ready on the owner's phone. **Without this, a real server lets no administrator in.**

```sh
node --env-file="$private/owner.env" backend/dist/cli/admin-codes.js --email <email>
```

A production server refuses to start as the owner of the tables, without `sslmode=verify-full`, and on a database that held test data.

## Setting up Render and Vercel

Do it for staging first. Each step needs the owner's approval. Before: all steps of "Supabase".

| # | Where | Do |
| --- | --- | --- |
| 1 | This computer | `openssl rand -base64 32`, twice: `AUTH_SECRET` (the one already in `owner.env`) and `PROXY_SECRET` |
| 2 | Vercel | Add New > Project > this repository. Planned: set the Production Branch to `staging` (later `production`). For "Production" only set `PROXY_SECRET`, `SHOP_ENVIRONMENT` and `REVIEW_MODE`. Note the address it gives. Expected: until the branch exists, nothing is built. |
| 3 | Render | New > Blueprint > this repository, with the **Blueprint Path** `deploy/render.staging.yaml`. Fill in the values. `PUBLIC_ORIGIN` is the address from step 2, without a slash at the end. Then turn the Blueprint's Auto Sync off, and check that the service's Auto-Deploy is off. |
| 4 | Render | Environment > Secret Files: add `database-ca.crt`, Supabase's certificate. Then deploy. The first deploy fails without it. |
| 5 | Vercel | Set `VEYORA_API_HOST` to the host name that Render gave, without `https://` |
| 6 | - | Publish the storefront. **Pending verification:** see "Publishing the storefront". |
| 7 | This computer | "After a release", below |

If Render or Vercel gives another name than expected, only the settings change, no file.

## A release

| # | Do | Remarks |
| --- | --- | --- |
| 1 | Render: check that Auto Sync and Auto-Deploy are both off | Otherwise step 2 may change or deploy the API |
| 2 | All tests, and `git push origin main` | Expected to publish nothing while both are off. Needs the owner's approval. |
| 3 | `owner deploy/backup.sh "$private/backups"`, and the pictures, see "Backup" | Before every migration |
| 4 | Migrate, if there is something new: step 8 of "Supabase" | Only approved migrations. Never from Render: it would need the owner's password. |
| 5 | Only if the Blueprint's file changed: review the sync that Render proposes, and apply it only after the owner's approval | Stop if anything unexpected is listed. **A sync may change the service's settings or deploy,** so steps 3 and 4 come first. Without `SHOP_ENVIRONMENT` and `REVIEW_MODE`, the new server does not start. |
| 6 | Render > Manual Deploy > Deploy a specific commit, unless the sync already deployed that commit | Expected: starts the new version beside the old one and switches once `/health/live` answers |
| 7 | `https://<name>.onrender.com/health/live` must name the right shop: `environment` and `reviewMode`, see `api-contract.md` | If not, stop here |
| 8 | Publish the storefront. **Pending verification:** see below. | It goes last, because it may need the new API |
| 9 | "After a release" | |

**A migration must leave the running version working,** because both versions run for about a minute. If one cannot (as 0006 and 0011), suspend the service on Render first and say so beforehand.

### Publishing the storefront

**Not a verified procedure yet, so no command is given.** The plan is that a push to the branch `staging`, or `production` for the real shop, publishes. Confirm first, and then write the exact command here:

1. On Vercel: which branch is the project's Production Branch.
2. On GitHub: whether that branch exists, and at which commit.
3. From which commit and branch the live storefront was built. **Not verified yet,** and needed before the first push: otherwise nobody knows what it replaces.
4. That a push to the branch starts a build of the right project, and nothing else.

### After a release

```sh
# Staging
node deploy/check-hosted.mjs https://<name>.vercel.app https://<name>.onrender.com staging
# The real shop
node deploy/check-hosted.mjs https://<name>.vercel.app https://<name>.onrender.com production
```

The last word is required: the shop you mean to check. The check also fails if the website, the API and the review notice do not belong to that shop, or if either side runs a version that does not say which shop it is. So run it after both are deployed.

It changes nothing and must report no failure. Then by hand:

| Area | Try |
| --- | --- |
| Visitors' addresses | In Render's log, "First request through the proxy" must say `forwardedAddresses` **2 or more**. With 1, Render replaced the visitor's address and all customers share one limit: **do not open the shop.** On the first release, also register 21 invented addresses from one connection (the 21st is refused), and once more over a phone's mobile data (accepted). |
| Accounts | Register, open the link, sign out, sign in, reset the password. Also in Safari on an iPhone. |
| Order | As a guest and with an account. Price, fee, emails and the guest's link are right. |
| Administration | Sign in with a code, accept an order, upload a picture |
| Afterwards | Cancel the orders, with a reason. The stock is back. |

### Going back

| What is wrong | Do |
| --- | --- |
| The storefront | Vercel > Deployments > the earlier one > Instant Rollback |
| The API | Render > the earlier deploy > Rollback. It [also brings back that deploy's settings](https://render.com/docs/rollbacks) and switches automatic deploys off. |
| The database | **Neither of them touches it.** Correct a migration with a new one. Restoring a backup loses every order since, and is the last resort. |

An older version is safe only if it understands everything the newer one has written since. If that is not known, correct the fault with a new version instead. **Never go back to a version from before `AUTH_SECRET`** (commit `a079174` and older): no password would work.

## Running it

- **Watch** `https://<name>.onrender.com/health/ready` with an outside monitor: it also asks the database. Render itself watches `/health/live`, because restarting does not repair a database.
- **Logs** are JSON on Render, without names, addresses or secrets. Look for `"level":50` and "Gave up on an order email".
- **The API needs one instance that is always on.** It expires unpaid orders and sends waiting emails every minute.
- **Connections:** `DATABASE_POOL_MAX` is 5 because two versions overlap during a deploy, and Supabase allows few for each role.
- **Test data is refused.** The server exits if its database ever held test orders or demonstration fees.
- **A lost phone:** the owner runs `admin-codes.js` again, as in step 13. The old codes stop at once.
- Now and then `node --env-file="$private/owner.env" backend/dist/cli/clean-images.js`, and read its list before adding `--apply`.

## A domain later

No code changes. In Vercel, add the domain and redirect the `.vercel.app` address to it. On Render, set `PUBLIC_ORIGIN` to the new address. At that moment every customer is signed out and guest carts are lost, and links in earlier emails lead to the old address. So do it before the opening, if possible. An email service usually wants a domain of your own; without one, emails may be refused or land in spam.

## Notes on migrations

All that are missing are applied in order, in one transaction.

**Migration 0006 needs a stop.** It renames a column, so the old version cannot run on the new schema, nor the new version on the old one. Back up, stop the API, migrate, then start the new version. It checks stock against its history first and changes nothing if they disagree. It can be undone without loss only until the first order exists.

**Migrations 0007 and 0008** only add tables, so the old version keeps working on the new schema. Apply them in number order, before starting the new version. 0007 needs a brief lock on `users` and gives up after 5 seconds if it cannot get it; run it again. It can be undone only until delivery is configured.

**Migration 0009** refuses to run if an order already exists, and cannot be undone once one does. The server cancels overdue unpaid orders every minute and at startup; several servers may do this at once.

**Migration 0010** only adds to the schema, so the old version keeps working on it. Apply it before starting the new version, which needs it. It can be undone only until the first link, order email or request to cancel exists.

**Migration 0011:** the current code needs it, because without it opening or changing an existing order fails, and so do retries of order emails. When applying it, stop the old version first. It cannot mark orders as shipped on the new schema, because it knows no carrier. It can be undone only until an administrator has managed an order.

**Migration 0015** is needed by the current code: without it no administrator can sign in and no parcel's units can be added back safely. It adds a table and a check, and keeps an older version working. It refuses to run if an order says that units came back although the stock never moved. It can be undone only until an administrator has sign-in codes.

## Before the real shop opens

- Set `reviewNotice` to `null` in `js/config.js`. Until then the real shop is not built.
- `node deploy/check-launch.mjs` must say that the storefront is ready. Then set `VEYORA_ALLOW_SEARCH=true` on Vercel; the build refuses it earlier.
- Review the accepted risks in `security.md`.

## Backup

With `private` and `owner` as in "Supabase", on the owner's computer, every day once there are real orders. Needs the PostgreSQL client tools, version 17 or newer.

```sh
owner deploy/backup.sh "$private/backups"
node --env-file="$private/owner.env" backend/dist/cli/image-backup.js --folder "$private/images"
```

The second command saves the pictures that products, categories and past orders use. It fetches only new ones, never deletes, and fails if one is missing from the storage. Keep a copy of both folders on another, encrypted disk. Supabase's own backups hold [the database only, and the Free plan makes none](https://supabase.com/docs/guides/platform/backups).

### Checking a backup

A backup is proven only by restoring it. **The copy holds real customers' names, addresses and orders,** so it exists only for some minutes, only in the memory of this computer, and only for you:

| Protection | How |
| --- | --- |
| Isolated | A database of its own in a container. Never staging, never a shared computer, never the shop's own project. |
| Restricted | Reachable from this computer only (`127.0.0.1`), with a random password that is not stored |
| Not kept | In memory, without a volume. Stopping the container deletes it; so does a restart of the computer. |

```sh
file=$(ls -t "$private"/backups/*.dump | head -1)
password=$(node -p "require('node:crypto').randomBytes(24).toString('hex')")
docker run -d --rm --name veyora-restore-check --tmpfs /var/lib/postgresql/data -e POSTGRES_PASSWORD="$password" -p 127.0.0.1:55432:5432 postgres:17
until docker exec veyora-restore-check pg_isready -q -h 127.0.0.1; do sleep 1; done
DATABASE_URL="postgresql://postgres:$password@127.0.0.1:55432/postgres" deploy/restore.sh "$file"
owner psql -At -c "SELECT (SELECT count(*) FROM orders) || ' orders, ' || (SELECT count(*) FROM products) || ' products, ' || (SELECT count(*) FROM users) || ' accounts. Newest migration: ' || (SELECT max(name) FROM schema_migrations)"
```

The last two commands print the same numbers, unless somebody ordered or registered in between. **Then delete the copy at once, also if the check failed,** and wait for the last line:

```sh
docker stop veyora-restore-check
while docker container inspect veyora-restore-check > /dev/null 2>&1; do sleep 1; done
unset password
echo "The copy is deleted."
```

Do not look through the copy, export from it or show it to anyone. The backup file itself holds the same data: `backup.sh` lets only you read it. Keep it on an encrypted disk. How long backups are kept, and who else may have one, is not decided yet.

### Restoring for real

Only into a new, empty Supabase project:

```sh
DATABASE_URL="<owner's address of the EMPTY database>" deploy/restore.sh <file.dump>
```

Rehearsed on 2026-12-31, from PostgreSQL 17 into a local Supabase, with orders and payments: every row, right, policy, rule and trigger was identical, and the server ran on it. The restore refuses a database that has tables, and a file whose checksum is wrong. **Still to rehearse on the hosted staging project.** Do not use a plain `pg_restore` there: it fails on what Supabase already has.

After restoring, repeat steps 9 and 10 of "Supabase": passwords of roles are not in a backup.

Then put the pictures back. It replaces nothing that is there:

```sh
node --env-file="$private/owner.env" backend/dist/cli/image-backup.js --folder "$private/images" --restore
```
