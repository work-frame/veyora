# How the server knows that a request came through our Cloudflare zone

> **Not in use.** The shop will run on Vercel and Render: see `deployment.md`. This describes the earlier plan with a Cloudflare tunnel.

Decided on 2026-12-31. Nothing is deployed, and no Cloudflare resource exists yet.

## Why it matters

Express limits sign-in, registration and orders **per visitor address**. Behind Cloudflare that address arrives only in a header, `CF-Connecting-IP`, and anyone can write a header. So the server may believe it only on a connection that is proven to come from our own zone.

## Options

| Option | What it proves | Verdict |
| --- | --- | --- |
| Allow only Cloudflare's addresses | Only that some Cloudflare customer sent it. Cloudflare: the ranges "are shared across customers. Allowlisting them does not prove that a request passed through your zone". | Not enough |
| Authenticated Origin Pulls with Cloudflare's own certificate | Cloudflare's network, but it "does not identify your account or zone" | Not enough |
| Authenticated Origin Pulls with **our own** certificate for the zone | Our zone, if the server trusts only a certificate authority used for nothing else | Good. Needs open ports, and certificates to make, upload and renew. |
| **Cloudflare Tunnel** | Our tunnel: the connector signs in with a token of our account, and only hostnames that we attach to the tunnel reach it | **Chosen.** No open port, no public address and no certificate on the server. |

The two good options cannot be combined: Origin Pulls do not work through a tunnel.

## The chosen path

```
visitor -> Cloudflare (our zone: HTTPS, firewall) -> tunnel, opened from our server
        -> cloudflared, always at one private address -> Caddy -> Express -> Supabase
```

1. **Nothing listens on the internet.** `cloudflared` opens the connection outwards (port 7844). `compose.yaml` publishes no port. A request that did not pass through our zone has no way in, so there is nothing to spoof from outside.
2. **The connector proves itself with the tunnel token,** in `deploy/tunnel.env` on the server. Whoever has it can receive our visitors' traffic, so treat it like a password. `switch.sh` refuses to start while others can read that file or `api.env`. Anyone who may use Docker on the server can read both. If it leaks, replace the token in the Cloudflare dashboard.
3. **Caddy believes one neighbour only.** `trusted_proxies` in `Caddyfile.tunnel` names the exact private address of the connector, not a range. From any other container, `CF-Connecting-IP` is ignored.
4. **`X-Forwarded-For` from outside is never used.** Visitors can send their own, and Cloudflare only adds to it. Caddy reads `CF-Connecting-IP` alone and gives Express a new `X-Forwarded-For` with exactly that one address. `TRUST_PROXY_HOPS=1` in Express means Caddy.
5. **Express is not on the connector's network** and has no open port. Someone with a login on the server itself could still reach it directly with any address: Docker rights there equal full control.
6. **If the header is missing,** all visitors count as one address. The limits then become too strict, never too loose.

## Rules for the Cloudflare zone

- Attach only the shop's hostname to the tunnel, with the service `http://web:8080`.
- Do **not** switch on "Remove visitor IP headers", or "Pseudo IPv4: Overwrite Headers". Both change `CF-Connecting-IP`.
- Set "Always Use HTTPS" on.
- Do not switch on features that add scripts to pages, such as Rocket Loader or Email Obfuscation: our Content Security Policy blocks them.
- No browser challenge on `/api/*`: the pages' own requests could not answer it.

## Caching

Cloudflare caches by file ending, and by default neither HTML nor JSON.

| Path | Sent by the server | Result |
| --- | --- | --- |
| `/api/*`: sign-in, cart, checkout, orders, administration, and errors | `Cache-Control: no-store` and `Cloudflare-CDN-Cache-Control: no-store` | Never stored |
| Pages, scripts and styles | `Cache-Control: no-cache` | Checked each time, so a release is visible at once. Pages contain no customer data. |
| Product images | Served by Supabase, not through our zone | – |

**A cache rule in the dashboard can override these headers.** Never create a "cache everything" rule. Add one rule that bypasses the cache for `/api/*`, as a second protection.

## Without Cloudflare

`compose.direct.yaml` runs the same images with open ports 80 and 443 and Caddy's own certificate. It believes no visitor header at all, so Cloudflare must then be "DNS only": with the proxy on, every customer would share a few addresses.

## To check on staging, because it cannot be checked here

- Two visitors on different networks have separate limits.
- A visitor who sends their own `CF-Connecting-IP` or `X-Forwarded-For` is still counted by their real address. Cloudflare's documentation does not say what it does with a `CF-Connecting-IP` from a visitor.
- The connector connects with the real token, its health check turns healthy, and it passes the visitor's host name on: Caddy answers 421 to any other.
- `cf-cache-status` is never `HIT` for `/api/*`.
- From another network, the server's own address answers on no port except SSH.

Sources: [Cloudflare IP addresses](https://developers.cloudflare.com/fundamentals/concepts/cloudflare-ip-addresses/), [Authenticated Origin Pulls](https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/), [Tunnel](https://developers.cloudflare.com/tunnel/), [HTTP headers](https://developers.cloudflare.com/fundamentals/reference/http-headers/), [default caching](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/).
