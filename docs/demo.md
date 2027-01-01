# Demonstration

The whole shop on one computer, with invented data in a database of its own (`veyora_client_demo`). Nothing is public, no money is taken, and every email stays in a mail catcher on this computer.

## Start and stop

Needs Docker, Node.js 22.18 or newer, and the internet for sample photos and fonts. The first time, run `npm ci` in `backend/`.

```sh
cd backend
npm run demo          # prepares it the first time; stop it with Ctrl+C
npm run demo:reset    # back to the prepared state; erases what was done in the demonstration
npm run db:stop       # afterwards: stops the database and the mail catcher
```

| Open | For |
| --- | --- |
| http://localhost:4000 | The shop. Use `localhost`, not `127.0.0.1`. |
| http://localhost:4000/admin/index.html | Administration: `admin@veyora.example`, password `veyora-demo-admin` |
| http://127.0.0.1:8026 | Every email the shop "sends" |

A customer account exists too: `customer@veyora.example`, password `veyora-demo-customer`. These logins open only this invented shop. Use two browser windows, one of them private, for customer and administrator.

**The first start after an update** brings an earlier demonstration up to date and keeps what is in it. Only customer accounts that you registered yourself need a new password, by "Forgot password?".

**Before the meeting:** run `npm run demo:reset`, then `npm run demo`, and open all three addresses once.

## Suggested order, about 15 minutes

| # | Show | Do |
| --- | --- | --- |
| 1 | Finding products | Home page, a category, the search, sorting by price |
| 2 | Sizes and colours | *Sample Cotton T-Shirt*: the price changes with the size, and Large in Green is sold out |
| 3 | Cart | Two shirts in Large, White. Change the quantity. |
| 4 | Checkout without an account | Any name, a number such as 0803 123 4567, an invented email. Lagos, *DEMO Lagos area*. The total appears with the delivery fee. Pay on delivery. |
| 5 | What the customer gets | The order page, and in the mail catcher the email with a link to it |
| 6 | What the shop gets | The email "New order …" to `orders@veyora.example`, without the customer's details |
| 7 | Handling the order | In the administration: accept, prepare, enter a carrier and tracking number, mark as shipped. Reload the customer's page. |
| 8 | Delivered and paid | Mark as delivered, then record the payment. They are separate on purpose. |
| 9 | A parcel that comes back | The order of *Demo Guest One* is already on its way: *Parcel Came Back*, then *Add Returned Units to Stock*. It works once. |
| 10 | Stock | *Inventory*, and the history of the shirt: every change with its reason |
| 11 | Products | Change a price or add a product with a picture. It starts hidden, as a draft. |
| 12 | Delivery | *Delivery*: change a fee. Existing orders keep theirs. Everything named DEMO is invented. |
| 13 | Contact page | Send a message. It arrives in the mail catcher. |

## Say openly

- Products, prices, stock, fees and delivery days are invented. Some sample photos do not match well, or show other brands.
- Registration mentions "draft terms", because the shop has no terms yet.
- There is no online payment, no sales report and no customer list.
- It runs on this computer, not on the internet.

## Good to know

- A guest email can have 3 waiting orders, and one customer can place 5 an hour. Use another address such as `guest9@veyora.example`.
- Opening an emailed order link ends access in the browser that placed the order. That is intended.
- The mail catcher forgets its messages when it stops.
- The real server (`npm start`) refuses this database, because it holds demonstration fees.

## The older demonstration

The development database `veyora` holds an earlier one, used by `npm run dev`. It has migrations 0001 to 0013, so returned parcels do not work there. Its logins are in `~/veyora-backups/veyora-demo-logins.txt` on the owner's computer. To go back to its backup of 31 December, stop `npm run dev` and, **erasing everything since**:

```sh
cd ~/veyora-backups && sha256sum -c veyora-dev-demo-ready-<time>.dump.sha256
docker exec veyora-postgres-1 psql -U veyora -d postgres -c 'DROP DATABASE veyora' -c 'CREATE DATABASE veyora'
docker exec -i veyora-postgres-1 pg_restore -U veyora -d veyora --no-owner --exit-on-error < veyora-dev-demo-ready-<time>.dump
```

That backup ends at migration 0011. Then, in `backend/`, run `npm run db:migrate`, which applies all that are missing.
