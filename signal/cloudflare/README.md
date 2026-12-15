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
- **Limits, CORS, and abuse protection.** Rooms expire after 60 s, accept at most one encrypted answer (≤ 8 KiB, AES-GCM end-to-end encrypted between desktop and phone), and rate-limit per IP (`SIGNAL_OPEN_LIMIT`: 20/60 s, `SIGNAL_POST_LIMIT`: 30/60 s). By default, the generic Worker allows any HTTPS player origin (with CORS + cached 24 h `OPTIONS` preflight) so a statically hosted player (e.g. GitHub Pages) can use a separate signaling Worker. To prevent third-party abuse of free-tier quota on a public instance, set `ALLOWED_ORIGINS` (e.g. `ALLOWED_ORIGINS = "https://uwni.github.io"` in `wrangler.toml` or the Cloudflare dashboard); disallowed origins are rejected with `403` before waking any Durable Object. If the endpoint is unreachable or returns `429`/`503`, the player falls back silently to offline two-way QR (`vit1:`).

## Connecting a static player to your signaling Worker

Add your deployed Worker origin to the player's `registry.json` (served beside the player's `index.html`):

```json
{
  "schema": 1,
  "signals": ["https://<worker>.<account>.workers.dev"]
}
```

Both the desktop online player and its phone `remote/` PWA read that same-origin `registry.json` on pairing (trying listed servers in order and falling back to same-origin, so a self-hosted Worker serving `dist/web/` works out of the box even with `signals: []`). To emit a thin redirect pointing decks at your own online player instead of bundling standalone, pass `player:` in Typst:

```typst
#show: deck.with(title: "My talk", player: "https://<your-player-url>/")
```
