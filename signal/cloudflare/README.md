# Deploying vit on Cloudflare Workers

This directory holds the Cloudflare Workers adapter for `signal/core.js`:

- `worker.js` — thin Worker + `SignalRoom` Durable Object adapter (purely in-memory; never reads or writes storage).
- `wrangler.toml` — Workers Static Assets, Durable Object, and per-IP rate-limit configuration.

The hosted site in `dist/web/` serves the player app at `/`, the phone
controller at `/remote/` and versioned assets under `/runtime/`. The build
copies `registry.json` from the repository root. Online decks run at their
own URL and fetch the matching runtime from the selected host.

## Prerequisites

- Full Git history and the matching sibling `@uwni/tween` checkout (see [development](../../docs/development.md))
- Node.js (to build `dist/web/`; Typst is not required)
- A Cloudflare account (Workers Free Tier works) and `wrangler` (run via `npx wrangler` after `npx wrangler login`)

## Build and deploy

From the repository root:

```sh
npm ci
npm run build:web
npx wrangler@4.175.0 deploy -c signal/cloudflare/wrangler.toml
```

Paths inside `wrangler.toml` (`main = "worker.js"` and `directory = "../../dist/web"`) are resolved relative to `signal/cloudflare/`. Change `name = "vit"` if you want a different Worker name, and mount any custom domain at the **origin root** (`/`) rather than a subpath.

To preview locally before deploying:

```sh
npx wrangler dev -c signal/cloudflare/wrangler.toml
```

## How it works on Cloudflare

- **Static assets stay free of Worker invocations.** `[assets]` with `run_worker_first = ["/api/signal/*"]` serves `/`, `/remote/`, and their Service Workers directly from Cloudflare Static Assets, honoring `dist/web/_headers` (CSP and `Cache-Control: no-cache` on `sw.js`).
- **Free Tier Durable Objects.** `[[migrations]]` declares `new_sqlite_classes = ["SignalRoom"]`, which Cloudflare requires for Durable Objects on the Free Tier. `SignalRoom` only holds the active host WebSocket and single-use token in memory and never touches `ctx.storage`.

## Protecting the signaling service

Public decks can pair from any HTTPS origin without registration. A private
deployment can set `ALLOWED_ORIGINS` under `[vars]` in `wrangler.toml`. Include
both the deck and controller origins. The Worker always accepts its own origin.

The Worker checks [per-IP limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
before contacting a Durable Object. Each Cloudflare location allows approximately
5 room opens and 10 answer submissions per IP per minute. Shared networks
can reach these limits sooner. Rooms close after 60 seconds or one encrypted
answer of at most 8 KiB. If no service accepts the room, vit offers two-way QR
pairing. Rejected requests still count as Worker invocations.

### Optional edge protection on a custom domain

Cloudflare manages the `workers.dev` zone. To filter bursts before the
Worker runs, use a [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
in a zone you control and add a [WAF rate limiting rule](https://developers.cloudflare.com/waf/rate-limiting-rules/).

A starting point for the Free plan is to match
`starts_with(http.request.uri.path, "/api/signal/")` and block an IP for
10 seconds after 20 matching requests in 10 seconds. This counts preflights
and applies across the zone. Check for other services using that path first.
On plans that support host matching, scope the rule to the signaling host.
Keep the player files and phone app outside the rule.

Verify the new hostname, registry and existing deck links before retiring
the old endpoint. Requests sent directly to `workers.dev` remain outside
your zone's WAF rules while that endpoint is enabled.

## Connecting a static player to your signaling Worker

Add the Worker origin to `signals` in the repository's `registry.json`.
Preserve the existing `players` list if decks also use this registry to locate
player assets. Run `npm run build:web` to copy the changes into the site.

```json
{
  "schema": 1,
  "signals": ["https://<worker>.<account>.workers.dev"]
}
```

The desktop and phone load the registry from the controller host. They try
the listed services in order, adding the controller origin if absent.
Both manual and CI builds restore and verify previously shipped `runtime/`
releases from Git. To select your own asset host, set `player` on the deck.

```typst
#show: deck.with(title: "My talk", player: "https://<your-player-url>/")
```
