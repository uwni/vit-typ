# Player controls and remote presentation

[Player internals](internals.md)

**The deck and its chrome.** `web/runtime.js` drives transitions and exposes
`window.vit`. Modules in `web/runtime/` handle the model, input, thumbnails,
marks and animation steps. `web/chrome.js` wires the controls to the deck.
Modules in `web/chrome/` handle the laser, desk grips, presenter connections
and speaker window. The chrome reads
`window.vit` and listens to `vit:ready`, `vit:drawn`, `vit:move-begin`,
`vit:move-here` and `vit:move-done`; the deck calls nothing in the chrome and
does not care whether it is there.

There is one exception: the deck reads its own `window.name` and behaves
differently when it is `vit-mirror`, a preview inside the speaker view. A
preview that must present, drop the rail and (if it runs ahead) not play a page
change out learns all three from something it can see by itself, before
anything of it has run, rather than being reached into by the window that made
it. That is one fact about the window it is in, read once at start; everything
else still flows one way.

What the presenter chooses (the pace, the theme, what the laser looks like)
belongs to the chrome and is stored in their browser; the document sets the
starting values, and the deck itself only has a speed. The deck and the chrome
meet through `vit.hold(on)`, which the laser calls so a press on the page points
instead of turning it, the cached hit test `vit.locate(x, y)`, and a
capture-phase key listener, so that while something modal is open the deck
never receives the keys. The hit test checks a cached dialog's live `open`
flag, so closing Settings does not leave its old rectangle blocking ink.

The laser starts with a fading trail. The `trail-mode` setting chooses `fade`
or `keep` and remembers that preference as `vit-trail-mode` in `localStorage`.
In `keep` mode, with the laser on, the left mouse button must be held while
dragging, or a finger or pen must be in contact. Releasing ends the stroke;
hover movements add no ink. Drawing gestures do not turn pages. The `fade` mode
keeps its existing behavior, following pointer movement without a press.
A drawing press owns its eventual click, consumed in document capture before
navigation. Ending the stroke or changing tools does not discard that claim;
a new primary press replaces it. This also protects a release after the laser
was switched off, without delaying the next independent click.
Persistent strokes are session content: the chrome creates their paths in the
empty `.vit-strokes` SVG and keeps them by semantic page, one `.vit-group`,
rather than by frame or step. Moving through that page's frames and steps keeps
the same strokes, and returning to the page restores them. Turning the laser
off restores normal click navigation and leaves the strokes visible while
presenting; leaving presentation mode hides them without erasing them. The `c`
key and `clear-strokes` button clear the current page. Refreshing the document
discards all strokes; only the mode preference is stored in the browser.

The SVG uses normalized page coordinates and short polyline chunks. Input
appends directly to the current chunk; it never rewrites old strokes or waits
for a scheduled redraw. An idle persistent page has no animation loop. In keep
mode the empty layer is already present before a view transition captures it,
so even a first stroke on an empty page can appear during that transition.
`vit:move-begin` selects the requested page before the capture, avoiding the
old `vit.index` during its pending update. The speaker window's parent SVG
copies the same page's lines and receives the same point appends without
accessing the iframe DOM. A transparent parent hit surface
over the current preview supplies touch gestures while its iframe remains
non-interactive; it is enabled only for the active persistent ink tool.

**The stylesheet a deck carries.** `<style id="vit-style">` holds the page's
size, which frames.js writes in front of the rest from the first drawing, then
the deck's constants, then tween's rules, then `web/deck.css`, then the effects
`transitions.typ` writes, then whatever settings this document's transitions
and marks asked for.
The comments in those files are for people reading the source, so they are
stripped on the way out, saving about 16 kB per deck.

**The chrome is redrawn from state.** Everything the player shows is derived
from state, and only the deck writes that state: the toolbar's counter and
pressed buttons, the notes beside the page, whether the toolbar is out, whether
the laser's dot is shown. Each is redrawn on `vit:drawn` and when its own input
changes, never only inside the handler of whichever event happened last. Drawn
only in an event handler, a thing stays right only until something else
changes. The toolbar drawn only on pointer moves disappeared for the whole of
every transition, and the laser's dot drawn only on pointer moves was left on
screen after the deck changed mode under it.

`web/boot.js` synthesizes the desk, rail, notes, and laser layers from
`manifest.json` (omitting them in `vit-mirror*` speaker preview iframes). The
deck drives the rail and notes; the chrome drives the grips and laser.

**The chrome is per window.** `web/chrome.js` mounts `web/Chrome.svelte`
in each window. Each instance owns its toolbar, keyboard shortcuts and
settings dialog. Opening settings mounts `web/Settings.svelte` on first use.
The windows share the same deck and preferences. Changing a setting updates
both windows, while the audience never sees a dialog opened in the speaker
window. The speaker window handles its own chrome keys and forwards deck
commands to the main window. When a local file needs folder access,
`web/Folder.svelte` prompts for it before the deck starts.

**Shared UI.** The package build compiles `web/Presenter.svelte` for
the speaker and phone and `web/remote/Pair.svelte` for the pairing panel.
All controls share the [shadcn-svelte Nova registry](https://github.com/huntabyte/shadcn-svelte/tree/7da90a37d6d55912dac175b6eac988e6830f0136/docs/static/registry/styles/nova)
with the neutral theme, Lucide and an embedded Latin subset of Geist.
The components in `web/ui/` use local imports and the lite build
of tailwind-variants. The shared `cn` helper (from the standalone `cn` package)
resolves conflicting utilities. Tailwind utilities are scoped to the controls.
The rail and notes use the same neutral palette through `--vit-*` variables.
The Svelte components receive state and timer updates.
Ink and pointer samples go straight to the drawing surface.

**Controller assets and signaling.** `web/build.mjs` builds two separate targets
from the same source using Vite `define` flags (`__VIT_HOSTED__`, `__VIT_PWA__`,
`__VIT_SIGNAL__`):

- **Standalone (`typst/web/`)**: single-file offline `index.html`, thin redirect
  shell `redirect.html`, lazy offline desktop pairing bundle `remote.js`, and
  unminified `deck.css` (read by `typst/transitions.typ` to validate `--vit-*`
  knobs). With `player: "standalone"` (default), Typst emits full `index.html`
  (and `remote.js` when `remote: true`, strictly offline two-way QR); with
  `player: "online"` or an HTTPS URL, it emits only `redirect.html` as
  `index.html`; with `player: false` / `none`, it emits pure deck content only
  while preserving `manifest.remote`.
- **Online player (`dist/web/`)**: external-script online player (`./` +
  `./sw.js`), phone remote PWA (`./remote/` + `./remote/sw.js` with an
  independent manifest and scope), `registry.json`, and CSP `_headers` with zero
  hardcoded domains. All asset and Service Worker paths are relative so the
  bundle can be deployed at an origin root or any subpath (such as GitHub Pages).

**QR pairing and decoupled one-way signaling.** Shared constants and URL
validation live in `web/remote/protocol.js` (zero DOM, imported by `web/` and
`signal/`). Each online player ships `registry.json` (`{"schema": 1,
"signals": ["https://<signal-host>", ...]}`) listing optional independent
signaling servers (`signal/core.js` + `signal/cloudflare/`: pure in-memory, 60 s
TTL, single-write lock, 8 KiB cap, IP rate limits, CORS with cached `OPTIONS`
preflight, and optional `ALLOWED_ORIGINS` allowlist that fails closed on
misconfiguration to prevent free-tier quota abuse). Pressing **R** in the online
player fetches `./registry.json` (`cache: "no-store"`), tries each listed
signaling origin in order and finally its own origin (so self-hosted Workers
work out of the box), opens a WebSocket room (1.2 s timeout per origin), and
encodes a `vit2:` URL pointing to `./remote/#vit2:...`. The phone strips the
fragment, fetches `../registry.json`, and tries POSTing the AES-GCM-encrypted
answer (AAD = room ID) along the same ordered list + same-origin fallback; the
host closes the room as soon as it connects. On standalone bundles, static
players with no reachable signaling, `file://`, timeouts, or `429`/`503`,
pairing falls back silently to two-way `vit1:` QR codes. If a link exceeds the
QR byte limit (2,331 bytes), the PC falls back to a compact binary QR.
The pairing scripts embed the compressed [ZXing-C++ QR reader](../web/remote/qr/README.md).
Starting a camera scan inflates and instantiates it locally, including
when the deck is opened from a file. Each scan reuses one WebAssembly
buffer for the square RGBA crop (up to `MAX_QR_SIDE = 960`) and the decoded bytes. When more than one
video input is available, the pairing dialog shows a camera selector and
remembers the chosen device; on the desktop host it prefers physical cameras
over virtual or Continuity cameras when no preference is stored. Both the
camera and manual input accept the link or the original code format.
The two paths share the same session and description checks.

**Presenter connections.** The speaker popup and the phone share the
presenter in `web/presenter.js`. Both ends implement `send(message)` and
`receive(handler)`. Passing `null` removes the receiver. The stage attaches
with `vit.connect(port)` and gets back a disconnect function. The popup
uses two private event targets in the two windows. Its events arrive
synchronously, so a pen point lands in both SVGs in one task. The remote's
`rtcPort` encodes control, state, preview and ink messages as UTF-8 JSON on
an ordered, reliable data channel (`id: 0`), splitting large messages into
12 KiB parts. High-frequency laser `point` samples carry a monotonic sequence
number (`s`) and relative timestamp (`t`) on a second pre-negotiated unordered,
unreliable channel (`id: 1`, `ordered: false`, `maxRetransmits: 0`) so packet
loss never head-of-line blocks pointing; `release` carries the latest sequence
number on the reliable channel so late out-of-order points cannot revive a
released dot. On the stage, `web/chrome/laser-playout.js` aligns remote
timestamps and renders the laser on `requestAnimationFrame` with ~1 frame of
adaptive playout buffering (absorbing normal Wi-Fi jitter and VSync phase
mismatch), bounded exponential velocity coasting across longer radio blackouts
(such as AWDL off-channel hops), and smooth catch-up on burst arrival.

The stage publishes the position, pace, elapsed time and tool state. The
local window also drives its two live frames from the move events. The
remote receives plain text and a JPEG for each of the current and next
positions.

**Pen input.** The controller streams normalized coordinates and pen
pressure for each distinct sample, including coalesced events. The slide
label lets the stage reject late input. The shared writer in `web/ink.js`
places the tip immediately and smooths the preceding vertex when its next
neighbour arrives. A change in filtered pressure starts a new polyline at
the same vertex, so the stage can replay variable widths using the usual
line messages. The tablet keeps the draft until the stage returns the
completed lines and acknowledges the lift. Changing pages or reconnecting
restores that page's ink from the stage.

The tablet draws predicted events in a separate, short-lived preview.
Without that API it extrapolates from the last two samples for up to 8 ms.
The preview extends at most 12 CSS pixels and never enters the data channel.
The touch guard ignores taps during writing. On the slide it also ignores
contacts at least 32 CSS pixels across and touches for 250 ms after lift.

**Phone touch and layout.** In the narrow phone layout (`max-width: 740px`
or portrait) the page listens to Touch Events on the document. `touchstart`
records one start point and `touchend` compares it with the single end point;
horizontal gestures of at least 48 px and more than 1.5 times their vertical
travel send `next` on a left swipe and `prev` on a right swipe. Vertical
movement is left to native scrolling, touches on controls or while drawing
are ignored, and dragging during a laser hold does nothing. A short tap keeps
only its position and `timeStamp`. A second `touchstart` within 300 ms and 24 px
calls `begin()` in `web/remote/tilt.js`. If motion access is needed, the
request starts synchronously on that second press. A grant starts aiming
only if the hold is still active. Lifting or cancelling stops the hold.

The phone gesture and tablet **Tilt** switch share one automatic attempt.
An explicit denial is saved locally when storage is available and cleared
on approval. If the browser rejects the gesture before showing a prompt,
automatic attempts stop for this controller session. In either case, only
the **request access again** link can start another request.

The page sets `touch-action: pan-y` so horizontal gestures reach the handlers while the
lower notes still scroll natively. The same narrow layout hides the next-slide
preview, previous/next buttons and tablet tilt switch, with the notes filling
the width and the mode button filling the footer.

**Aiming from the phone.** On a phone a double-tap-hold starts a fresh filter
in `web/remote/aim.js`; releasing the hold stops it. A tablet uses the **Tilt**
toggle and holds on the slide instead. The first valid orientation centres the
dot. Turning the screen between portrait and landscape also resets the
reference. A two-dimensional [One Euro filter](https://gery.casiez.net/1euro/)
uses the speed of the measured point to select a shared cutoff for both axes.
It ranges from 1.6 Hz at rest to 24 Hz during fast movement.

When available, `devicemotion.rotationRate` supplies rates about the
device's X, Y and Z axes. The controller projects them into the direction
and elevation of the screen's top edge. It ignores rates older than 40 ms
or pointing away from the observed movement. The forecast shifts the
filter input by up to 12 ms of motion and at most 0.018 in normalized
coordinates. Its horizon shortens as the cutoff rises. This keeps the
dot steady on a stop, and orientation alone always determines the centre.
The controller drops both listeners and discards the filter when the hold
ends or the tablet toggle is turned off.

The speaker's two previews load this same document in windows named
`vit-mirror` and `vit-mirror-ahead`. That is how each knows to present and
to drop the rail and the toolbar, and how one of them knows it is not a mirror.

The one showing the current page is a mirror: it plays the page change out,
because it is the presenter's only view of the audience's screen. Because it is
a copy of this same document rather than a second renderer, it stays accurate
without extra work: a page's own drawings are held by the same `!busy` gate
until the same transition ends, so they start together. Measured on the
tutorial, a frame that draws itself starts 850 ms after the turn in the main
window and 846 ms in the mirror; with the transition removed from the mirror it
starts at 156 ms, about one whole transition early.

The next preview jumps directly to the requested step. CSS animations
are disabled there, and tween and WAAPI drawings stay paused. Skipping
the transition saves one full-document capture per turn.

The previews are updated on two events, which mean different things.
`vit:move-begin` is where the deck is _going_, dispatched before it captures.
Updating on it, the mirror begins its own move at the same time as the
audience's instead of a tenth of a second later. That delay came from
`vit:move-here` only arriving once the capture and the update are done, some
37 ms in, with the preview's own capture after that. Measured on the tutorial, a
frame that draws itself used to start 100 ms later in the mirror than in the
main window, consistently; updated on `begin` it lands within about 50 ms either
way, which is the noise of two windows sampled at different frames.
`vit:move-here` is where the deck _is_, and it corrects the preview when a move
was overtaken by the next one: `begin` is a prediction, `here` is the fact.

The counter and progress bar in both controllers follow the position
published by the stage on `vit:drawn`. This keeps the displayed number and
the slide label attached to pen samples in sync.

## Cross-origin deck sessions

The online player uses the Fetch default `same-origin`. To send session cookies
to a cross-origin deck host, sign in there first and set the mode on the deck.

```typ
#show: deck.with(player: "online", credentials: "include")
```

For a direct player link, append `&credentials=include` to `?src=…`. The mode
applies from the first manifest request through frames, pictures and notes.
Use `"omit"` to exclude credentials even for same-origin requests. The player
never changes modes after a failed request.

With `"include"`, the deck host must allow the exact player origin and return
`Access-Control-Allow-Credentials: true`. Browser cookie policies still apply.
The registry and signaling requests are independent of this setting.
