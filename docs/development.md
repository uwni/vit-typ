# Building the package

Run `npm ci` and `npm run build` to build the Typst package in
`dist/<version>/`, the hosted site in `dist/web/` and the API reference in
`docs/api.pdf`. The build also copies the package's browser assets to
`typst/web/` for direct imports from this checkout.

- `npm run build:typst` builds the package and API reference. Both standalone
  and online decks use the package's browser assets.
- `npm run build:web` builds only the hosted site. It needs full Git history
  to restore older runtime releases and runs without the Typst CLI.
- `npm run watch` rebuilds browser assets on changes under `web/`, copies
  Typst source changes into the package and runs `typst watch` for the reference.

To refresh only the generated files in `typst/web/`, run
`node web/build.mjs --target package`. The target includes both player modes.

Deck authors use `typst compile` or [`typst watch`](../README.md#live-editing).
The package already includes the browser assets, so authors only need Typst.
Recompile the tutorial with the [commands in the README](../README.md#use) to update the live demo.
The package build uses the precompiled QR reader. Only rebuilding that
reader requires a C++ toolchain. See `web/remote/qr/README.md` in the checkout.

`npm run test:watch` builds a temporary package, starts Typst's bundle server
and edits a deck while Chrome is presenting it. It checks morphs, navigation
during edits, speaker previews, animation clocks, preference overrides,
superseded captures and recovery after compilation or frame errors.

`npm run test:remote` first replays synthetic motion at 30, 60 and 120 Hz.
It builds the package from source in a temporary directory and compares
the result with `typst/web/`. If they differ, run `npm run build` and
repeat the test. It compiles the tutorial with an empty PATH,
opens the output directly in two Chromium profiles
and tests QR pairing, pen and orientation input, static hosting and
offline relaunch. Add `-- --shots` for screenshots under `dist/remote/`.

The cross-site tests use OpenSSL to generate a temporary TLS certificate.
Only the test browser profiles trust its key.

To enable the staged file size check in a new checkout, run
`git config --local core.hooksPath tools/hooks`. The hook checks staged
source files against a 20,000-byte limit. It skips generated assets,
binary files and lockfiles.

## Publishing online assets

Use a full Git checkout and the sibling `../tween/0.1.0` revision in
[`deploy-worker.yml`](../.github/workflows/deploy-worker.yml). Run `npm ci` and
`npm run build`, then commit the generated `typst/web/` with the source.
`release.json` records the release ID and SHA-384 digests. Each package
carries just its own `runtime/<id>/`. Publish the web app before distributing
new online decks.

The local and CI builds both run the same release assembly. Even with an
empty `dist/`, `npm run build:web` restores the exact files shipped on
the branch's first-parent history and in the current package, verifying
their digests. Shallow clones must run `git fetch --unshallow` first.
Keep that history when moving hosts. Only committed releases can be recovered
on another machine. Publish the entire `dist/web/` including `runtime/`.

For a deck host, copy the local player filenames in `manifest.playerFiles`
alongside the manifest and its referenced deck content. The list is empty
for content-only builds. `manifest.remote` controls the feature independently
of where the player loads its code. Recompiling in place can leave stale files.

## Files

```
typst/typst.toml    package manifest; its version names the build's directory
typst/lib.typ       entry point: re-exports the API, each part from the module responsible for it
typst/deps.typ      shared @preview/elembic, @local/tween imports and elembic prefix
typst/transitions.typ  the effects, a transition as a pair with settings, and tag/bundle helpers
typst/elements.typ  slide (and its frames), turning, counters, medium, and passthrough
typst/marks.typ     mark, veil, and anchor elements
typst/compose.typ   frames and drawings from parts: reveal, build, layers, and layer-stack helpers
typst/player.typ    player and deck, bundle manifest and selected player files
typst/collect.typ   frame metadata, region placement, and transition rules collected for manifest.json
typst/web/          package runtime and release.json, both player templates, speaker page and deck.css
web/build.mjs       builds shared runtime files, Typst package assets and the hosted site
web/releases.mjs    runtime identities, integrity and recovery of historical assets
web/loader.js       bounded native stylesheet and script loads
web/preview.js      speaker preview source handshake over a dedicated MessageChannel
web/online.js       in-place loader for integrity-checked player assets
web/boot.js         persistent player shell and detached preparation of each deck revision
web/watch.js        Typst event stream, page matching and refresh scheduling
web/source.js       HTTP and local file sources, preview reconstruction and manifest parsing
web/transitions.js  manifest defaults, laser data-URL builder, and safe View Transition CSS generation
web/sanitize.js     inert <template> sanitizer for SVGs and notes.html documents
web/player.html     Mustache template for standalone decks, online decks and the hosted app
web/speaker.html    same-origin speaker popup copied into the package and hosted site
web/_headers        response headers copied into the hosted site
web/sw.js           parameterized Service Worker template for hosted /sw.js and /remote/sw.js
web/Chrome.svelte   toolbar and keyboard shortcuts for the main and speaker windows
web/Settings.svelte player settings for both windows
web/Folder.svelte   local deck folder picker and hosted ?src= / drag-and-drop empty state
web/local.js        local folder selection (input, drop, FS Access API)
web/frames.js       stage, activate and dispose each revision's drawing queue, load nearby frames while idle
web/hoist.js        as each drawing comes in, creates region elements from manifest.regions and moves each group out of the page SVG: measures nothing
web/effects.css     static base View Transition effect rules (imported by deck.css)
web/layout.css      frame geometry, desk, overview, rail and notes
web/deck.css        stylesheet entry point, toolbar, dialogs and laser
web/Presenter.svelte shared speaker and remote controls
web/presenter.js    presenter lifecycle and window transport
web/ui/             shadcn-svelte components and scoped theme
web/remote/session.js  one pairing attempt, WebRTC channels and signaling lifetime
web/remote/         pairing entry point, protocol constants, AES-GCM signaling client, remote PWA, WebRTC transport, motion input and QR reader
web/runtime.js      session, revision handoff, navigation, rendering and window.vit
web/runtime/        model, transition lifecycle, marks, steps, input and thumbnails
web/chrome.js       per-window controls, preferences and shortcuts
web/chrome/         session, laser, speaker, presenter connections and desk grips
signal/core.js      platform-agnostic in-memory signaling core (/api/signal/* routing, room TTL, single-write lock)
signal/cloudflare/  thin Cloudflare Workers + Durable Objects adapter (worker.js, wrangler.toml, README.md)
build.mjs           builds dist/<version>/, typst/web/, dist/web/, and docs/api.pdf (--typst, --watch)
vite.config.ts      Vite scaffold config used by web/build.mjs
components.json     shadcn-svelte CLI config for installing UI components
dist/<version>/     the complete Typst package, ready to import
dist/web/           player app, remote/ PWA, registry.json, runtime/ releases and _headers
examples/tutorial.typ  the tutorial deck: the API, page by page, code beside result
examples/lessons/   shared layout and five chapters of the tutorial
docs/api.typ        API reference, generated by tidy from the typst/ modules
tests/fixture.typ   a six-page deck with the cases the invariants need
tests/scale.typ     a two-hundred-page deck: nothing may grow with the page count (show-rule depth, layout passes, regions left unmoved)
tests/cdp.mjs       a Chrome DevTools Protocol driver in one file: no package to install
tests/serve.mjs     a directory over HTTP, for the browser to open a bundle in
tests/invariants.mjs  properties every build must have, whatever the deck says
tests/invariants/    shared fixtures and checks grouped by feature
tests/remote/        isolated package build, browser helpers and motion checks
tests/links.typ     a deck that links from page to page and shows its page numbers
tests/links.mjs     links pressed in the browser (pages, the desk's notes, the speaker view's), page numbers against the PDF's, and the passes they cost
tests/worker.mjs    signaling core + Cloudflare adapter, AES-GCM, ?src= sanitization, CSP, and static fallback
tests/hosted.mjs    end-to-end hosted player + /remote/ PWA + one-way vit2 signaling in Chromium
tests/registry.mjs  subpath static player, multi-signal failover, cross-origin CORS E2E, in-place shell, ALLOWED_ORIGINS
tests/signal-harness.mjs  shared Worker + DO + RFC 6455 WS test harness
tools/check.mjs     region geometry at four window sizes, pairing chains, clone clean-up, console errors
tools/verify.mjs    PDF ↔ HTML pixel comparison, frozen mid-transition frames
tools/typst-convergence-debug.patch  for a typst checkout: which introspections changed on each pass, which errors it swallowed, stop after pass n
tools/clef.py       derives the tutorial's clef from a font glyph: skeleton, Eulerian trail, offset outline
```

`node tests/invariants.mjs` builds the package, compiles the fixture and checks
it. Give it a bundle's directory to check a deck that is already built
(`node tests/invariants.mjs examples/tutorial`); nothing is rebuilt then.
Compiling the fixture needs `typst` on PATH and the [local packages](../README.md#use).
Checking an existing deck needs no compiler or package installation. Every deck
is opened over HTTP, from a server the test starts (`tests/serve.mjs`).
Both modes find a Chrome by themselves (`CHROME=` overrides).
Each check tests a property rather than a single case (one press is one
position, no name is used twice, one picture per thumbnail, every capture
succeeded, a modal keeps the deck where it is), because the bugs found so far
have all been of that kind. A property the deck under test cannot exercise is
reported as `n/a`, not counted as passed.

`node tests/links.mjs` builds the package, compiles `tests/links.typ` to a
bundle and to a PDF, and presses every link in it with a real pointer. A deck
that links from page to page or shows a page number settles in three passes
in the browser, one more than a deck that does neither, and never more: which
document a frame is, Typst knows from its second pass.

`npm test` also runs the SVG clipping regressions. Run those on their own with
`npm run test:hoist`; they need only Node and Chrome.
`npm run test:settings` builds the package and checks generated transition
settings in Chrome, including page/side/mark overrides and live-document
fallbacks. It needs Typst and the local packages, but no deck.
The invariants also run persistent-laser checks in a separate browser. Run them
on an existing deck with `npm run test:laser -- examples/tutorial`.

`tools/check.mjs` needs `playwright`; `tools/verify.mjs` needs `pdftoppm`
(poppler) and `compare` (ImageMagick) instead, and no browser. To inspect a transition, take over `document.startViewTransition`,
`await vit.ready`, then pause and seek every animation from
`document.getAnimations()`. A screenshot on a timer is hundreds of milliseconds
late and makes any transition look like a jump.
