# Deployment

Nothing is deployed. The staging database exists (`staging.md`); the server, the domain, the Cloudflare zone and the project for the real shop do not. The approved architecture (2026-12-31) is one conventional Node.js server for the frontend and the Express API, with Cloudflare in front and Supabase behind for the database and images. Phase 10 completes this document. Local setup is in `backend/README.md`.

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

**Migration 0014** is needed by the current code: without it a parcel cannot be marked as returned, and if `ORDER_ALERT_EMAILS` is set, **nobody can order.** It changes no existing row and keeps an older version working, but that version does not understand a `returned` order. It needs a brief lock and gives up after 5 seconds if it cannot get it; run it again.

**Migration 0012** adds the role the server must use. Existing code keeps working as the owner, except that a production server refuses to start as one.

## Supabase

One project for staging and a separate one for the real shop, `production`. **They share nothing:** each has its own passwords, keys, certificate and private folder. Go through all steps below for staging first, and again from step 2 for production. Never copy the demonstration database, and never copy customers' data to staging. Everything below was rehearsed on a local Supabase on 2026-12-31, except the parts that exist only on supabase.com.

**In the browser, by the owner**

1. Sign up at supabase.com and turn on two-factor sign-in for the account.
2. Create a project named `veyora-staging` or `veyora-production`, in London or Frankfurt. The Free plan is enough for staging. For production the owner chooses the plan; the Free plan makes no backups. Let it generate the database password and keep it in a password manager.
3. In the project's API settings, switch the **Data API off**. Veyora does not use it.
4. In the database settings, download the **certificate**.
5. Under **Connect**, copy the address of the **Session pooler** (port 5432). The direct connection also works on a network with IPv6. Do not use the transaction pooler (port 6543).
6. Under **API keys**, create or copy a **secret key** (`sb_secret_...`). Never the publishable one.

**On the development computer**, in the folder of the repository, at the commit that will be released

7. Make a private folder for the project, outside the repository, so that Git can never take it:

```sh
project=staging                              # later: production
private="$HOME/veyora-private/$project"
(umask 077 && mkdir -p "$private" && cp deploy/api.env.example "$private/owner.env" && cp deploy/api.env.example "$private/api.env" && cp deploy/tunnel.env.example "$private/tunnel.env")
```

   Fill in the files. If a value is not known yet, such as the domain or the email service, wait for it. Do not invent one.

   | File in the private folder | Content |
   | --- | --- |
   | `database-ca.crt` | The certificate from step 4 |
   | `owner.env` | **Never leaves this computer.** `DATABASE_URL` is the address from step 5 with its password, and ends with `?sslmode=verify-full&sslrootcert=<full path of the certificate on this computer>` |
   | `api.env` | For the server. Its `DATABASE_URL` comes in step 10; its `sslrootcert` stays as in the example |
   | `tunnel.env` | For the server, see "Once, on the server" |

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

9. Give the server's role a long random password, and only then let it sign in. Start `owner psql` and enter `\password veyora_api`: the prompt keeps the password out of the history, and only a value made from it is sent. Then, **after the owner's approval,** `ALTER ROLE veyora_api LOGIN;`. From that moment, whoever has this password can change an administrator's password hash: see "Accepted risk" in `security.md`. To close the door again: `ALTER ROLE veyora_api NOLOGIN;`, which does not end open connections.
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

A production server refuses to start as the owner of the tables, without `sslmode=verify-full`, and on a database that held test data.

## One server with containers

**Approved by the owner on 2026-12-31:** one Linux server runs the storefront and Express, with Cloudflare in front and Supabase behind. How the server knows that a request came through our zone, and what may be cached: [`origin-security.md`](origin-security.md). Read it before changing `deploy/Caddyfile*` or `deploy/compose.yaml`.

`deploy/` starts three containers: the tunnel connector, Caddy with the storefront, and Express. **No port is open.**

### Once, on the server

1. Install Docker with Compose 2.30 or newer, and `tmux`. Close every port in the firewall except SSH.
2. In Cloudflare, create a tunnel and attach the domain to it with the service `http://web:8080`. Its token goes into `tunnel.env` in the private folder. From the first release on, anyone who knows the address can open the shop, announced or not.
3. On the development computer, make the folders on the server and copy what it needs. Only these three files of `deploy/` belong there: the Caddy configurations are inside the image, and the other scripts are for the development computer.

```sh
server=<user>@<address>
domain=<domain>
ssh "$server" 'umask 077 && mkdir -p veyora releases'
git archive HEAD deploy/compose.yaml deploy/compose.direct.yaml deploy/switch.sh | ssh "$server" 'tar -xf - -C veyora'
scp "$private/api.env" "$private/tunnel.env" "$private/database-ca.crt" "$server:veyora/deploy/"
ssh "$server" "cd veyora/deploy && chmod 600 api.env tunnel.env && chmod 644 database-ca.crt && (umask 077 && echo 'SITE_ADDRESS=$domain' > .env)"
```

   | File on the server, in `veyora/deploy/` | Permissions |
   | --- | --- |
   | `api.env`, `tunnel.env` | 600. **Secret.** They must belong to whoever runs `switch.sh`, because Compose reads them as that person. |
   | `.env` | 600. The domain, and later the version. |
   | `database-ca.crt` | 644. Public: Supabase's certificate and nothing else, never a private key. The API reads it as another user, number 1000, so everyone must be able to read it. |

   `owner.env` is not copied. The server never needs the owner's password.

### How versions work

A version is the date and hash of its commit, such as `20270102-0123456789ab`. `release.sh` refuses uncommitted changes, builds only from the files in the commit, and never builds a version twice. After changing anything in `deploy/`, run `deploy/test-release.sh`. `switch.sh` checks the file's checksum, the version written inside both images, and at the end that both containers run exactly these images. The checksum finds damage, not forgery: copy the files only over SSH, from your own computer. There is no `latest`. Base images are pinned by digest in `Dockerfile` and `compose.yaml`; renew them on purpose, for security updates. The build computer and the server need the same processor type.

**Never run two real releases at the same time on one computer,** also not from two copies of the repository. `release.sh` uses the same temporary names for each, so one could give its version to the other's images, or fail. `switch.sh` would refuse images whose version is wrong, but do not rely on it. `test-release.sh` has its own names and may run beside a release.

`switch.sh` changes only the application, never the database. It stops the old version before it knows whether the new one works. Every release therefore interrupts the shop for some seconds, and **a failed one leaves the whole shop unavailable, pages included, until someone acts.** Nothing goes back by itself.

### Work on the server in `tmux`

If the connection breaks during a switch, the switch can break with it and leave the shop down. In `tmux` it continues without you. Before the first command on the server:

```sh
tmux new -s release        # after a broken connection: tmux attach -t release
cd ~/veyora
```

After reconnecting, look before doing anything:

```sh
tail -n 3 deploy/releases.log
grep '^RELEASE=' deploy/.env
(cd deploy && docker compose ps -a && docker compose logs --since 30m api web connector)
```

| What you find | What it means |
| --- | --- |
| The last line is `running <version>`, and the containers are healthy | The switch was completed. Go on with step 7. |
| The last line is `failed <version>` | See "Going back" |
| `.env` names the version, but the log has no line for it | The switch was cut off. Give the same `switch.sh` command again; repeating it is safe. |

Migrations run on the development computer, which must stay awake and connected. All that are missing are applied in one transaction, so an interruption should leave none of them. Do not assume it: list them, as in step 1.

### Releasing a version

For the first release, read the next section first. Choose a quiet time and stay until the last step is done. Commands are for the development computer, in the folder of the repository, unless a step says "on the server". In a new terminal, set `project`, `private`, `owner` and `server` again as above.

**1. Look at what is new**

```sh
old=<the version that runs now>
version=$(git log -1 --format=%cd --date=format:%Y%m%d)-$(git rev-parse --short=12 HEAD)
node deploy/check-launch.mjs                                      # must say that the storefront is ready
git diff --stat "${old##*-}" HEAD -- backend/migrations           # new migrations
git diff --stat "${old##*-}" HEAD -- deploy/compose.yaml deploy/compose.direct.yaml deploy/switch.sh
owner psql -At -c 'SELECT name FROM schema_migrations ORDER BY name'
```

**2. Decide about the database, before touching anything**

Read the section and the file of each new migration, and what the new version writes. Write down the answers, with the evidence:

| Question | If the answer is no, or not known |
| --- | --- |
| Has the owner approved each new migration? | Stop |
| Does the new version work with the database afterwards? | Stop |
| Does the version that runs now keep working after the migrations? | Stop it before migrating (step 4). Going back is not possible. |
| Does the version that runs now understand **everything the new one can write?** For example a new status, payment method, kind of email or field. | Going back is not possible once the new version has run |

The last question matters **also without any migration.** Evidence for the last two is not an opinion but a trial, on staging and with invented data: migrate, let the new version write each new kind of data, switch back to the older version, and do step 8 with it.

**3. Build and copy**

```sh
deploy/release.sh "$HOME/veyora-releases"
scp "$HOME/veyora-releases/veyora-$version.tar.gz" "$HOME/veyora-releases/veyora-$version.tar.gz.sha256" "$server:releases/"
```

Nothing changes in the shop yet.

**4. Back up, and check the backup**

If the running version must be stopped (step 2), do that first, on the server: `(cd deploy && docker compose stop web api)`. The shop is closed from now on. Otherwise, orders placed after the backup are missing from it.

Then back up and check the backup, as described in "Backup and restore". Do not migrate before the check has worked. Without a new migration a backup is still wise, but steps 4 and 5 may be skipped.

**5. Migrate**

```sh
(cd backend && npm ci && npm run build)
node --env-file="$private/owner.env" backend/dist/db/migrate-cli.js
owner psql -At -c 'SELECT name FROM schema_migrations ORDER BY name'
```

This applies **every** migration of the commit that is still missing, in the order of their numbers. So the commit must hold none that is not approved. If nothing is missing, it says "Database is up to date" and changes nothing. If it reports an error, stop here and do not switch. A version that was stopped may be started again, with `switch.sh`, only if the list shows that nothing was applied, or if it is known to work with what was.

**6. Switch**

If step 1 showed changes in the three files of `deploy/`, copy them now, not earlier:

```sh
git archive HEAD deploy/compose.yaml deploy/compose.direct.yaml deploy/switch.sh | ssh "$server" 'tar -xf - -C veyora'
```

Then on the server, in `tmux` and in `~/veyora`:

```sh
deploy/switch.sh <version> ~/releases
```

**7. Check the containers**, on the server

```sh
(cd deploy && docker compose ps)          # api, web and connector: healthy, with the new version
(cd deploy && docker compose exec -T api node -e "fetch('http://127.0.0.1:4000/health/ready').then((r) => console.log(r.status))" < /dev/null)   # 200: the database answers
(cd deploy && docker compose logs --since 5m api)
```

**This does not prove that the shop works.** "Running version" and "healthy" mean only that the right programs answer. The container check does not even ask the database, and 200 above does not show that the tables fit the version.

**8. Use the shop, as a customer and as an administrator**

| Area | Try, at the real address |
| --- | --- |
| Storefront | The home page, the product list with its images, one product |
| Accounts | Register with an address of your own, open the link in the email, sign out, sign in, reset the password |
| Checkout | Order one product as a guest and one with the account. The prices, delivery fee and email are right. |
| Administration | Sign in, find both orders, open one, open a product and the stock |
| Afterwards | Cancel both orders as administrator, with a reason. The stock is back. |

These are real orders in the real shop: use your own name and tell whoever packs parcels. If anything fails, treat the release as failed.

**9. Keep the old version**

Leave the older images on the server and at least the last three release files, with one copy elsewhere, until the new version has proven itself in daily use. Do not run `docker image prune -a` or `docker system prune -a` there: they delete older versions.

### The first release

**There is no earlier version to go back to.** If it fails, the only ways are to correct it with a new version or to keep the shop closed. So do everything below, in this order, before the address is announced to anyone. Do it all on staging first.

| # | Do | Remarks |
| --- | --- | --- |
| 1 | Have the domain, the server, the email service and the texts of the shop | `node deploy/check-launch.mjs` must say that the storefront is ready. On 2026-12-31 it does not. |
| 2 | "Supabase", all steps, with `project=production` | **The initial migration is its step 8,** on the empty database, so there is nothing to back up before it. The first administrator is its step 12. Do not repeat either. |
| 3 | "Once, on the server" | |
| 4 | Release steps 1 and 3 | There is no `old` version: leave out the two `git diff` commands. The list of migrations must equal the files of the commit. Step 2 is answered: nothing runs yet. |
| 5 | Release step 4 | The database holds one account and no orders. This is the best moment to rehearse a restore. |
| 6 | Release steps 6 and 7 | Step 5 is **not** needed: it is the same command as the initial migration, and would find nothing to do. It is for later releases. |
| 7 | Fill the shop, at the real address, as administrator | In this order: under "Delivery" the states, areas, methods and fees that the owner approved; then categories; then products with prices, images and stock. **Without them nobody can order, and step 8 cannot be done.** |
| 8 | Release step 8, all of it | |
| 9 | Release step 4 again | Now the backup holds the products and delivery fees |
| 10 | Announce the shop | |

### Going back

A release has failed if `switch.sh` says so, or if step 8 shows a fault. Until you act, the shop may be completely unavailable.

**An older version is not safe only because it ran before,** and not only because there was no migration. The database may since have been changed by migrations, or hold data that the older version does not understand. Look at your answers from step 2. If you go back by more than one version, they must cover **every** migration and every version since the one that you want to run:

```sh
git diff --stat "${old##*-}" HEAD -- backend/migrations
```

| Evidence | Go back? |
| --- | --- |
| Nothing was migrated since the older version, **and** the API of the new version never started: `docker compose logs api` does not contain "Veyora API listening" | Yes. Nothing can have been written. |
| The trial of step 2 was done: the older version worked after all migrations since then, with every new kind of data | Yes |
| Anything is missing, unknown or only assumed | **No.** The older version could fail or write wrong data. Correct the fault with a new version. |

If only the web container failed, the new API has already run and may have written data, such as expired orders and emails: the first row does not apply.

`switch.sh` prints a command for going back. It knows nothing about the database; you do. Migrations 0012 and 0013 only add to the schema, but no older version was tried on them. That does not matter for the first release, which starts with both.

To go back, first restore the three files of `deploy/` if they were changed:

```sh
git archive "${old##*-}" deploy/compose.yaml deploy/compose.direct.yaml deploy/switch.sh | ssh "$server" 'tar -xf - -C veyora'
```

Then on the server. Nothing is built again.

```sh
cat deploy/releases.log                   # what ran or failed, and when
deploy/switch.sh <the older version> ~/releases
```

Repeat steps 7 and 8. An older version that starts is not proven to work either.

**Restoring a backup is the last resort.** Everything since the backup is lost: orders, payments that were recorded, registrations, stock and product changes. Customers may have paid for orders that the shop then no longer knows. Restore only into an empty database, never over the shop's, and first save the present state with `backup.sh`, so that lost orders can still be looked up.

### Without Cloudflare

If the domain is not ready in Cloudflare, `COMPOSE_FILE=compose.yaml:compose.direct.yaml` in `deploy/.env` runs the same images with ports 80 and 443 open and Caddy's own certificate. Cloudflare must then be "DNS only".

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

Once for each database, in step 12 of "Supabase". It works only while no admin exists.

## Backup and restore

With `private` and `owner` set as in "Supabase", on the development computer. Needs the PostgreSQL client tools, version 17 or newer.

```sh
owner deploy/backup.sh "$private/backups"
```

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

- The Free plan makes **no** automatic backups, and Pro makes daily ones. Before launch, run `backup.sh` every day and keep copies off the server.
- Images are in Supabase Storage and not in the database backup. Removed images are kept for 30 days.
