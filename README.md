# vit

Typst slides that morph in the browser. One `.typ` compiles to a PDF and to a
deck for the browser (an HTML page and one SVG per frame) that are
pixel-identical. In the browser, anything wrapped in `#mark("key")[…]` moves
from where it sits on one page to where it sits on the next, changing
position, size and colour.

**[Live tutorial](https://uwni.github.io/vit-typ/examples/tutorial/)**:
twenty-seven pages, code on the left and the result on the right, covering every
call in the API and when to use it.

Layout changes (a new page, one more line, a title moving) run on the browser's
View Transitions API. An object that changes with a parameter (a curve at the
next phase, a pendulum at the next pose) is interpolated on its SVG nodes by the
Web Animations API. The package writes no interpolation code of its own: it
navigates, tidies the DOM once at load, and hands the browser two states.

## Requirements

- Typst 0.15.1 with its `bundle` and `html` features: the deck for the browser
  is one bundle compile (`--features bundle,html -f bundle`), whose frames are
  SVG documents laid out as pages by Typst itself. The PDF needs neither
  feature.
- [`elembic`](https://typst.app/universe/package/elembic/): `mark`, `slide`,
  `anchor`, `tween`, `waapi.animate` and `waapi.track` are elembic elements, with
  fields a document sets for a run (`#show: elembic.set_(mark, transition: "rise")`)
  and reads back (`elembic.fields(it)`), and what a host tells the content under it
  travels the same way. Elembic is the prototype of Typst's own custom elements;
  when those land the mapping is one to one (`elembic.set_` → `set`, `elembic.show_` →
  `show`, `elembic.query` → `query`, `elembic.fields(it)` → `it.field`) and nothing else
  changes: what is not an element — where a region is, and its label in the
  SVG — is what custom elements would not carry either. See **The introspection
  budget** in [the internals guide](docs/introspection.md) for why none of it is a
  state.
- A browser with same-document View Transitions including transition types and
  `view-transition-class`, and CSS `d` for path morphing. Blink and Gecko have
  both; in Safari 27 preview switch on the "CSS d property" flag under
  Develop → Feature Flags. Verified in Chromium (`tools/`).

## Use

Compile a presentation with **Typst alone**. The package includes the
player, speaker view and optional phone controller. No Node.js,
npm, postprocessing or local web server is required to present.

Until vit is on Typst Universe, you can import the `typst/` directory in
this checkout relative to your source, as in `examples/tutorial.typ`.

```typst
#import "../typst/lib.typ": *
```

For an installed package, put the contents of `typst/` in
`<packages>/local/vit/0.1.0/` and import `@local/vit:0.1.0`.

vit imports the Typst package `@local/tween:0.1.0`. Put it in
`<packages>/local/tween/0.1.0/` and point Typst at the directory containing
`local/`:

```sh
export TYPST_PACKAGE_PATH=/path/to/packages
```

The default Typst package directory works without this environment variable.

Element animation is a separate package: `tween` handles N
states of one drawing and the browser moving between them. It has no notion of
slides, works in any Typst HTML document, and vit is one of its hosts. A deck
adds the layout: pages, positions, and the transitions between them.

Support for other drawing libraries lives inside `tween`, under
`compat/`: one file per library, each importing no
version of anything, so a document that does not use that library pays nothing.
There is one so far, for [CeTZ](https://typst.app/universe/package/cetz) (see
[CeTZ](docs/authoring.md)). `lib.typ` exposes it, because a published package's
subfiles cannot be imported:

```typst
#import "@preview/tween:0.1.0": compat
```

From the repository root, compile the browser version and optionally the PDF.

```sh
typst c --root . --features bundle,html -f bundle examples/tutorial.typ examples/tutorial
typst c --root . examples/tutorial.typ examples/tutorial/index.pdf
```

Open `examples/tutorial/index.html` in Chrome. For a local file, choose
the **tutorial** folder when prompted. This gives the browser access to
the slide drawings under `frames/`, `manifest.json`, `notes.html`, and any
pictures under `assets/`. The speaker window reuses that selection. For a
hosted talk, serve the whole bundle (or pass its URL via `?src=` to the hosted
player) and the browser skips the folder prompt. Keep `notes.html` private if
its notes are private. The toolbar looks for `index.pdf` beside `index.html`.

Press **S** for the speaker view, or **R** to pair a phone ([remote control](#player--remote-control)
is enabled by default).

### Live editing

For a standalone deck, open the local URL printed by Typst.

```sh
typst watch --root . --features bundle,html -f bundle \
  --input player=standalone examples/tutorial.typ dist/preview
```

The tutorial uses `--input` to select the player. For your own deck,
`standalone` is the default. Saving morphs matching marks in place and
keeps the current step, mode and speaker window. Pass `--no-reload` to opt out.

## Quick start

```typst
#import "@local/vit:0.1.0": *

#let body = {
  slide[
    #set align(center + horizon)
    #mark("title")[#text(size: 76pt, weight: 700)[vit]]

    #mark("sub")[#text(size: 26pt)[Typst slides with View Transitions]]
  ]

  slide[
    #mark("title")[#text(size: 26pt, weight: 700)[A deck in ten lines]]

    `deck` is the document, `slide` is a page, `mark` names what should
    travel. Everything else is ordinary Typst.
  ]
}

#deck(title: "vit", body)
```

When you turn the page, the title shrinks from the centre into the corner. The
motion is not written by hand: both pages are ordinary Typst layout, and the
geometry comes from that layout.

`#show: deck.with(title: "My talk")` at the top with the slides below is the
same as passing the content in.

## How motion works

The browser interpolates a mark's **box** and cross-fades its two **pictures**.
The parts inside a picture do not move on their own. So **anything that moves
has to be one picture**, and anything that is laid out again between frames
cannot glide; it can only cross-fade with its earlier version.

Most of the API follows from that: `reveal` keeps a picture from being laid out
again, `layers` lets something arrive outside a picture without redrawing it,
and an element animation changes a picture's own geometry.

There are three kinds of motion. To pick one, ask whether **the layout changed
or one object is moving**:

- **Transition**: the layout changed, either a new page or the next frame of
  the same page. Runs on View Transitions; marked elements pair by key.
  `slide(..frames)`, `deck(transition:)`, `mark(key)[…]`.
- **Element animation**: one drawing varies with a parameter while the layout
  stays the same. Runs on Web Animations on the SVG nodes, stepped with the
  keys. `tween(state-1, state-2, …)`, which comes from `tween`, not the
  deck: the drawing does not have to be a `mark`, and the same call works in a
  blog post.
- **Continuous animation**: something moving on its own, without keys, for as
  long as the page stays on that frame. `tween(play:)` plays a drawing's
  states, and `waapi.animate` moves an element with its own keyframes or along
  a path. Both come from `tween`; the deck only starts them
  after the transition and pauses what is off stage.

## Guides

- [API and transitions](docs/api.md)
- [Writing a deck](docs/authoring.md)
- [Player internals](docs/internals.md)
- [Building and testing the package](docs/development.md)

## Presenting

| Key | Action |
| --- | --- |
| `→` `↓` `PageDown` `Space` `Enter` `n` `j` | Next position: next step / next frame / next page |
| `←` `↑` `PageUp` `Backspace` `p` `k` | Previous position (from a later page, lands on this page's last position) |
| `Home` / `End` | First / last page |
| `1`–`9` | Jump to a page |
| `f` | Full screen |
| `Esc` / `Enter` | Desk ⇄ presenting: `Esc` puts the deck back on the desk, `Enter` presents the page shown there |
| `o` / `a` | Overview (`Esc` closes it). Click a thumbnail to open it; hover or click the dots in its corner to preview / open a position |
| `l` | Laser pointer |
| `c` | Clear the current page's persistent strokes |
| `b` / `.` | Black screen; the same key, or `Esc`, brings the page back |
| `-` / `=` / `0` | Slower / faster / reset (a factor on every duration, kept in `localStorage`) |
| `s` | Speaker view |
| `r` | Pair or disconnect a phone or tablet (requires remote control to be enabled) |
| `,` | Settings: speed, laser colour and size, tracer length and mode, theme. Preferences are stored per presenter in `localStorage`, never in the file |
| `?` | The key table |
| Wheel | Next / previous page: one notch per page with a mouse, one gesture (inertia included) per page on a trackpad; in the overview it scrolls the grid |
| Click / swipe | Left third goes back, the rest goes forward; swipe left / right on touch. A press on a link follows it instead (to the frame of the deck it names, or out of the deck). Clicks during a transition still route by coordinates |

The deck opens on the **desk**: pages down the left as thumbnails, the selected
one next to them, its notes underneath. Clicking a thumbnail or a dot in its
corner selects it, `Enter` presents from there, `Esc` comes back. The address
bar shows the selected position, so a `#page.position` link opens the desk
there, and `window.vit.mode = "present"` opens straight into the presentation.

The **overview** shows one thumbnail per page (the current frame on the page
you are on, the finished page elsewhere) and zooms a page into place when you
open it. The **laser pointer** is a system cursor with a mouse and a DOM dot on
touch or pen; while it is on, taps and swipes do not turn pages.

The laser's trail fades by default. In Settings (`,`), choose **Trail mode →
Persistent** to draw strokes: with the laser on, hold the left mouse button and
drag, or draw with a pressed finger or pen. Releasing ends the stroke; hovering
without pressing draws nothing. Drawing gestures do not turn pages. Fading mode
continues to follow pointer movement without pressing. Each page keeps its
strokes across all its frames and steps; navigating back restores them. Turning
the laser off restores normal click navigation and leaves existing strokes
visible while presenting. The desk and overview hide them until you present
again. Press `c` or choose **Clear page strokes** in Settings to erase the
current page's strokes. The
trail-mode preference is remembered in `localStorage`; the strokes themselves
last only for this session and disappear on refresh.

The **speaker view** (`s`) opens a window you can drag to another screen, with a
progress bar, the current and next page, notes, a clock, and its own chrome: a
toolbar, the key table and the settings panel, so anything you open from it
appears on your screen rather than in front of the audience. Its previews are
iframes loading this same HTML at a `#page.position` hash, so nothing is
rendered twice. The current page is a true mirror: the page change plays out
there as it does in front of the audience, and a page's own drawings start at
the same moment in both windows. The next page is not a mirror, since what it
shows has not happened yet, so it changes instantly and stays readable. Keys and
clicks in that window control the main one, except for the keys that open the
help and the settings. It closes with the main window.

The clock times the talk, not the window: it stays at `00:00` until the deck
first goes on stage, however long before that you opened it. After that it
keeps running through everything, including time at the desk, a black screen,
or a question away from the slides. Click it to restart from zero.

At the desk, the boundary between the rail and the page, and the one between
the page and its notes, are marked with three dots and can be dragged: the rail
takes the width you give it, the notes the height. Double-click a boundary to
reset it. Both sizes are remembered by your browser, like the theme and the
speed.

The toolbar in the bottom-right corner always shows at the desk and in the
overview. While a page is being shown, it only appears while you reach for it
(the pointer in that corner, or keyboard focus in the toolbar) and hides as soon
as you stop. Hidden, it cannot be clicked: that corner belongs to the page, and
a press there turns the page like anywhere else. On devices without a hovering
pointer (a touchscreen) it stays visible. Its PDF button is a real
`<a download target="_blank">`, so it never navigates the deck away
mid-presentation.

### Player & remote control

`deck` and `player` take two orthogonal options: `player:` chooses packaging (`"standalone"` by default, `"online"` for a thin redirect via `https://uwni.github.io/vit-typ/registry.json`, `"https://<host>/"` for a custom online player or registry JSON, or `false`/`none` for pure content without `index.html`/`remote.js`), and `remote:` is a boolean (default `true`) controlling remote pairing (**R**).

```typst
#show: deck.with(title: "My talk", player: "online")                    // thin redirect to default online player
#show: deck.with(title: "My talk", player: "https://example.org/vit/")  // custom online player
#show: deck.with(title: "My talk", remote: false)                       // standalone without remote.js
#show: deck.with(title: "My talk", player: false)                       // pure deck content only
```

When switching `remote: false` on an existing standalone deck, compile to a fresh directory so stale `remote.js` files are not left behind. **S** opens the live speaker view alongside the remote.

#### Pair a phone or tablet

Anyone can host the frontend (`dist/web/`: online player, `remote/` PWA, and `registry.json`) on any static HTTPS host or subpath (`npm run build:web`), and optionally deploy an independent signaling server (`signal/cloudflare/`). `registry.json` lists optional signaling origins (`{"schema": 1, "signals": ["https://..."]}`); on pairing, the online player tries each listed origin in order and then its own origin before falling back silently to offline two-way QR (`vit1:`). See [docs/presenter.md](docs/presenter.md) for protocol and self-hosting details.

1. Put both devices on a network that lets them reach each other. Press
   **R** on the Mac. Scan the QR with the phone's camera and open the link.
   The remote reads the invitation from the URL fragment and clears it from the
   address bar.
2. In one-way (`vit2:`) mode it connects automatically. In offline two-way mode,
   choose **Scan reply** on the PC and show it the phone screen. Pair before
   projecting and only accept a reply from your own device.
3. Choose **Present**. Use the arrows to move by step or tap the page number
   to jump. Tap the timer to restart it. **Blackout** and **Restore** affect
   the audience's screen. **End** disconnects the phone (or press **R** again).

**Offline use.** Open the remote PWA in Safari and add it to the Home Screen.
Launch it once online, wait for **Ready offline**, and confirm it reopens
offline. For offline or `file://` decks, open that app and choose **Scan PC
code**; it reads both `vit1:` and `vit2:` fragments locally without visiting the
URL. The same remote works across decks.

On a phone, swipe left or right anywhere on the screen to turn the page;
vertical swipes stay with native scrolling so the speaker notes scroll.
The small-screen layout hides the previous/next buttons and the next-slide
preview, letting the speaker notes fill the width below the slide and the
Present/Desk button fill the footer. On a tablet, drag on the current slide to
point. An Apple Pencil or other stylus draws as soon as the browser reports a
pen contact. Press harder for a wider line on pens that report pressure. The
tablet smooths the stroke and previews a short extension at the tip. Only
measured points reach the Mac. While you write, the controller ignores touches
on the slide and controls. It also ignores broad contacts and briefly ignores
touches on the slide after lift.

Select **Draw** to draw with a finger or mouse at a fixed width. While Draw is
selected, touching the slide draws instead of swiping.
**Clear** removes the current page's ink. Strokes stay on the PC for this
session and come back when you revisit the page.

On a phone, tap once, then press and hold the same spot to aim the laser.
The first time you do this, the controller asks for motion access as soon as
your finger touches down again. If you decline, it remembers your choice on
this device. Use **request access again** to retry. If you lifted your finger
to answer the prompt, repeat the gesture to aim.

Keep the phone roughly flat with its top edge facing the screen and turn or
lift that edge to steer the laser. Lift your finger to hide it. Each hold
starts at the centre. On a tablet, use the **Tilt** switch and hold on the
slide. The phone steadies the dot for fine pointing and responds faster during a
sweep. When the browser also provides angular velocity, the phone uses it for
a short prediction. If only orientation is available, aiming still works. Only
the final dot position and the slide label travel over WebRTC while aiming.

The remote shows still previews, plain-text notes and a round-trip time in
milliseconds. This measures a ping through the data channel and excludes
display latency. The **S** window keeps live animations, clickable notes and
its own settings. Presentation controls work without an internet connection,
a signaling service, STUN servers or TURN relays. Installing or updating the
web app uses HTTPS. Isolated guest Wi-Fi, blocked local discovery or a
suspended mobile browser can interrupt the direct link.

## Limitations

- **Z-order changes**: a marked region is moved out of the page into an element
  beside it, and painted over it. A marked element that was under other content
  comes out on top.
- **Overflow is clipped silently**: a page is a fixed-size block; content that
  does not fit is invisible in both the PDF and the HTML, identically, but
  nothing warns.
- **Mid-transition is a bitmap**: View Transition snapshots are textures, so a
  large size change is blurry halfway and sharp at both ends, as in Keynote's
  Magic Move.
- **Glyph-level morphing** between two marks is out of scope; at that level
  each glyph must be animated by hand.
- **A mark is hidden with `veil`, not `hide`**: the deck gives every marked
  region an element of its own, and has to be told that one has not arrived
  yet. `reveal` and `layers` say so; a bare `hide` leaves the region hidden on
  paper and named in the browser, an empty element that still morphs.
- **`dash: (phase:)` is not portable**: Typst writes it to `stroke-dashoffset`
  without flipping the sign, so the PDF and the browser draw the dash in
  different places. Put the position in the dash array instead (a zero-length
  dash, a gap up to where the ink starts, the ink, then a gap longer than the
  path), and both agree. That leading zero-length dash needs **butt caps**: a
  zero-length dash with a round or square cap is painted, and leaves a dot on
  the path's first point.
- **The page total is the frame's own in the browser**: each frame is a
  document of its own, and a document counts its own pages. The deck sets each
  frame's page counter to its page number (`n`), so `counter(page)` agrees with
  the PDF; use `frame-number()` for `(n, m)` and `page-count()` for the deck
  total (since `counter(page).final()` only sees that frame's single document).
- **Label content inside the frame, not `#slide`**: attach `<label>` to a
  heading or `#metadata(none) <label>` inside the slide body so links resolve
  to the frame SVG in both browser and PDF builds.

MIT.
