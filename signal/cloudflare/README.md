# Deploying vit on Cloudflare Workers

This directory holds the Cloudflare Workers adapter for `signal/core.js`:

- `worker.js` — thin Worker + `SignalRoom` Durable Object adapter (purely in-memory; never reads or writes storage).
- `wrangler.toml` — Workers Static Assets, Durable Object, and per-IP rate-limit configuration.

The built frontend (`dist/web/`) contains no hardcoded domain. It serves both the online player at `/` and the phone remote PWA at `/remote/` from whatever domain you attach.

## Prerequisites

- Node.js (to build `dist/web/`; Typst is not required)
- A Cloudflare account (Workers Free Tier works) and `wrangler` (run via `npx wrangler` after `npx wrangler login`)

## Build and deploy

From the repository root:

```sh
npm install
npm run build:web
npx wrangler deploy -c signal/cloudflare/wrangler.toml
```

Paths inside `wrangler.toml` (`main = "worker.js"` and `directory = "../../dist/web"`) are resolved relative to `signal/cloudflare/`. Change `name = "vit"` if you want a different Worker name, and mount any custom domain at the **origin root** (`/`) rather than a subpath.

To preview locally before deploying:

```sh
npx wrangler dev -c signal/cloudflare/wrangler.toml
```

## How it works on Cloudflare

- **Static assets stay free of Worker invocations.** `[assets]` with `run_worker_first = ["/api/signal/*"]` serves `/`, `/remote/`, and their Service Workers directly from Cloudflare Static Assets, honoring `dist/web/_headers` (CSP and `Cache-Control: no-cache` on `sw.js`).
- **Free Tier Durable Objects.** `[[migrations]]` declares `new_sqlite_classes = ["SignalRoom"]`, which Cloudflare requires for Durable Objects on the Free Tier. `SignalRoom` only holds the active host WebSocket and single-use token in memory and never touches `ctx.storage`.
- **Limits and degradation.** Rooms expire after 60 s, accept at most one encrypted answer (≤ 8 KiB, AES-GCM end-to-end encrypted between desktop and phone), enforce strict same-origin `Origin` matching, and rate-limit per IP (`SIGNAL_OPEN_LIMIT`: 20/60 s, `SIGNAL_POST_LIMIT`: 30/60 s). If the endpoint is unreachable or returns `429`/`503`, the player falls back silently to offline two-way QR (`vit1:`).

## Pointing local Typst decks at your instance

Hosted decks loaded from your domain automatically use `/remote/` and `/api/signal/*` on the same origin. For local bundles compiled with `typst c`, override `remote:` with your deployed URL (include the trailing slash):

```typst
#show: deck.with(title: "My talk", remote: "https://<your-domain>/remote/")
```
