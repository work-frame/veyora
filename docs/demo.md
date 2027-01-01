# Demonstration

A walk through the whole shop on one computer. Everything is a test: no payment is taken, no email leaves the computer, and fees and products are invented.

## Start

```sh
cd backend
npm run db:up      # database and mail catcher
npm run dev        # keep this running
```

| Open | For |
| --- | --- |
| http://localhost:4000 | The shop. Use `localhost`, not `127.0.0.1`. |
| http://localhost:4000/admin/index.html | Administration |
| http://127.0.0.1:8026 | Every email the shop "sends" |

Use two browser windows, one of them private, so that customer and administrator stay signed in separately. An internet connection is needed for the sample photos and fonts.

On the owner's computer, the logins are in `~/veyora-backups/veyora-demo-logins.txt`, outside the repository. A new computer needs the setup in `backend/README.md`, including "Test orders".

## Suggested order

1. **Shop:** open *Sample Cotton T-Shirt*. Choose a size and colour, and note that Large in Green is sold out. Add one to the cart.
2. **Checkout as a guest:** choose Lagos or Abuja, then area and delivery method. The total comes from the server. Place the test order.
3. **Email:** open the mail catcher, then the link in "[TEST ORDER] We received your order".
4. **Administrator:** open the order. Accept it, prepare it, enter carrier and tracking number, mark it as shipped. The payment stays "Not paid" throughout.
5. **Customer again:** reload the order page to see the tracking number, and see the shipping email.
6. **Cancelling:** one guest order is still waiting. Cancel it as administrator, or place another and cancel it through the guest's email.
7. **Stock:** open *Inventory* and the history of the T-shirt.
8. **Delivery:** open *Delivery*. Everything named DEMO is invented.

## Good to know

- A guest email can have 3 waiting orders, and one customer can place 5 an hour. Use another address such as `guest3@veyora.example` if a limit is reached.
- Opening an emailed order link ends access in the browser that placed the order. That is intended.
- The mail catcher forgets its messages when it stops. A guest can ask for a new link on the *Order History* page.
- The contact page has no form, there is no customers page, and Safari has not been tested.
- The demonstration database is local only: `veyora` at `127.0.0.1:5433`, with migrations 0001 to 0013 since 2027-01-01. It is neither staging nor the real shop; neither of those exists yet.

## Going back to the prepared state

**This erases everything done since the backup.** Stop `npm run dev` first. Use the newest `veyora-dev-demo-ready-*.dump`:

```sh
cd ~/veyora-backups && sha256sum -c veyora-dev-demo-ready-<time>.dump.sha256
docker exec veyora-postgres-1 psql -U veyora -d postgres -c 'DROP DATABASE veyora' -c 'CREATE DATABASE veyora'
docker exec -i veyora-postgres-1 pg_restore -U veyora -d veyora --no-owner --exit-on-error < veyora-dev-demo-ready-<time>.dump
```

**Then apply the missing migrations, before starting the shop.** That backup ends at migration 0011, and the current application needs all 13. In `backend/` of the repository:

```sh
npm run db:migrate   # applies 0012 and 0013
npm run dev
```

`veyora-dev-before-demo-*.dump` is the database before any demonstration data. The real server (`npm start`) refuses a database that ever held test orders, so the real shop must start with a new one.
