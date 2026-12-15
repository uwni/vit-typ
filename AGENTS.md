# vit

vit builds Typst decks for PDF and the browser. Deck authors only need Typst.
Edit browser sources in `web/`. Run `npm run build` before `npm run test:remote` to refresh the packaged assets in `typst/web/`.
See `docs/internals.md` for the player, speaker and controller protocols.

- Search for an existing function or rule before adding one.
- Keep third-party platform adapters thin under `signal/<platform>/` on top of `signal/core.js`, and include a deployment guide in `signal/<platform>/README.md`.
- If the pre-commit hook rejects an oversized file, split it by responsibility and stage the smaller files before retrying.
