# vit

vit builds Typst decks for PDF and the browser. Deck authors only need Typst.
Edit browser sources in `web/`. Run `npm run build` before `npm run test:remote` to refresh the packaged assets in `typst/web/`.
See `docs/internals.md` for the player, speaker and controller protocols.

- Search for an existing function or rule before adding one.
- If the pre-commit hook rejects an oversized file, split it by responsibility and stage the smaller files before retrying.
