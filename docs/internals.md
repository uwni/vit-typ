# How vit works

Implementation notes. For using the package see the [README](../README.md); for
the API reference, `docs/api.pdf`.

- [The introspection budget](introspection.md)
- [Elements and transitions](transitions.md)
- [Player controls and remote presentation](presenter.md)
- [Input, layout and browser events](interaction.md)

## Rendering overview

Every frame is a page, laid out by Typst under the document's `set page` and
exported as an SVG document. When a bundle includes a player,
`index.html` contains its shell and loading settings. `manifest.json`
carries the page list, configuration, and `marks` / `regions` / `pictures` /
`plays` / `rules` tables, and `notes.html` holds rich-text speaker notes. `mark`
is a name. The Typst side lays the marked region out once, in its frame's page,
under a label, and records where the layout put it; `manifest.json` carries
those records (`regions`, also exposed on `window.vitRegions`), and as each
frame's drawing comes in, the browser makes an element for every region from its
row and moves
the region's group into it (`web/hoist.js`, a move, not a measurement), so that
it is a CSS box and can carry a `view-transition-name`. The browser does the
pairing; every transition is written as CSS and the runtime only adds `fwd` or
`back`. A frame's document counts its own pages, so the deck starts each
frame's page counter at its page in the PDF, and a page number is the same in
both. A deck settles in two of Typst's five layout passes, three if it links
to an element on another page or shows a page number, and what its content
costs on top is the content's own.

Typst's SVG export outputs glyph outlines, so rendering is Typst's own, and
`tools/verify.mjs` compares the PDF and the browser page by page.

## Bundle structure and frame loading

**A deck is a bundle.** One compile (`--features bundle,html -f bundle`)
writes a directory: one SVG document per frame (`frames/<page>.<frame>.svg`),
each a page that Typst laid out under the document's `set page` and exported
whole, its size, fill and background included, `manifest.json`, `notes.html`
(always emitted to keep layout at two passes; `manifest.notes` is `null` when
empty), `assets/*` (passthrough SVGs) and the files in `manifest.playerFiles`
(empty for content-only decks). On paper the frames are the
PDF's pages. The deck body is laid out **once** in the bundle compile: every
slide writes its frame SVG documents, and `player.typ` queries the resolved
slides and records afterward to emit `manifest.json` and `notes.html`. At load
time, `web/boot.js` reads `manifest.json` (over HTTP / `?src=` or a local folder
source), synthesizes the DOM, and compiles `manifest.rules` into safe CSS via
`web/transitions.js`. What a page is, the player is never told: the drawings say
it (their `viewBox`), and anything an SVG carries is not written a second time.

### Bundle preview with Typst watch

Typst 0.15.1 injects its live reload script into the served `notes.html`
document, even for a deck with no notes. The static player asset passes
through unchanged. On loopback HTTP the player checks for that
script as text and subscribes to Typst's `/__events` stream. This keeps
`--no-reload` effective. The injection and endpoint are CLI implementation
details. Run `npm run test:watch` to check them against an installed Typst.

The session owns the shell, `window.vit`, input listeners, presenter connections,
mode, speed and transition coordinator. Each deck revision owns its source,
drawings, position and link tables, animation plans and thumbnail observer.
Initial load and reload use the manifest to select the target frame, then load
its SVG and pictures in parallel with the notes. Both prepare detached content
before the same synchronous `mount` in `web/runtime.js`. Missing notes are
tolerated only on first open. Speaker previews skip notes.

A save gets a fresh HTTP source even when only an SVG changed. Navigation
continues during staging. The watcher checks the destination again before
capture and installation. A newer save cancels pending work and skips a stale
capture. Failed preparation leaves the live revision running.

The handoff copies playback clocks by animation ID and occurrence, disposes
the old revision and activates the new one. Each transition owns its temporary
mark names and cleanup. Navigation and edits share pairing, split/merge and
layer anchoring. Unique titles carry position and ink across moves. Otherwise
the player keeps the page number and clamps page, frame and step to valid
ranges. The speaker popup updates both previews. Connected clients use
`vit.revision` to refresh notes and images even at the same label.
Reload the browser manually to replace player code or change remote availability.

### Drawings and marks

**Identity is a name.** `mark(key)` puts the content in a labelled box and
records what it is and where the layout put it; `manifest.json` carries a row
for it in `regions` (`window.vitRegions`), the browser makes an element carrying
`data-vit-key` from that row, and moves the region's group into it (`web/hoist.js`).
That element is the boundary. Nothing is inferred from geometry.

The box is what makes this work: what says where the region is and how big it
is, is a point placed in each of its two corners, and only something with
corners can hold them. Of everything that can stand in a paragraph that is `box`
and `block`. `block` is block-level and breakable, which rules it out for a term
inside a formula or a word inside a sentence, so a box is the default and
`mark(block: true)` is the way to say otherwise. A box wraps its content like
ordinary text but is atomic, so a mark wider than the rest of the line takes a
line of its own. Marking a word, a title or a figure costs nothing; marking a
whole sentence mid-paragraph reflows the paragraph.

What a mark declares about itself is collected by `query` on the Typst side and
written into `manifest.json` under `marks` (`window.vitMarks`) for the runtime
to look up.

**Placement.** `view-transition-name` is silently ignored on SVG children (only
elements in the CSS box tree are captured), so a marked region has to be a box
of its own. The Typst side lays the region out exactly once, in its frame's
page, in a labelled box, and records two corners and what it is: the key, the
stack it is a layer of, the effects it declared, and whether it is under a veil.
The SVG export writes `<g data-typst-label="vit:key">` around a labelled box's
ink. `player.typ` reads every frame's records with one query (`_regions`, a walk
split at each frame's marker) and writes one row per region into `manifest.regions`
(exposed as `window.vitRegions`): its id, `frame label n` (the frame's place in the
deck, the label, and which of that label's regions on the frame it is, from 0,
in the order the page laid them out), and its box in the page's own units (`at`,
the corner, and `box`, corner and size), with a layer's `anchor` or a
declaration's `spec`.

`web/hoist.js` runs as each frame's drawing comes in, before the drawing's own
elements upgrade: for every row of the frame it makes the region's element
(`div.vit-mark[data-vit-key]`, `waapi-anim` or `.vit-follow`), placed
and sized in percent of the drawing's own `viewBox` and carrying the two boxes
as `data-vit-at` and `data-vit-box`, and moves each labelled group into the
element whose id it has, in an `<svg>` whose `viewBox` is the box the layout
gave the region, with the transforms of everything that stood above the group
folded into one `matrix` so that its coordinates stay the page's. A move, not a
measurement: nothing is laid out and nothing is read back from the browser's
layout (`transform.baseVal` is the attribute, parsed), so it waits for nothing
and paints nothing twice. A `waapi.animate` inside a frame is the same, under
its own label, and `tween(play:)` points at the n-th label of its kind rather
than at an ordinal written into the frame.

**What is shown first is asked for first.** `web/frames.js` parses each
drawing as inline SVG. Hoisting and naming run once, even for a detached
frame. After connection the player registers its animations and then emits
`vit:frame` on the document with `detail: { frame }` for external listeners.
The file of the page the address names (`#3`, `#3.4`) is asked for first and
on its own, so it has the connection to itself, and the runtime lands as soon
as that frame is in: the first picture waits for nothing else, not even the
pages before it. The other files are asked for twenty-four at a time, the
nearest the frame on stage first (a frame ahead is as near as one behind at
half the distance), so a page the deck turns to is never queued behind the
whole deck, and the browser still always has the next ones queued behind its
few connections: with six, each file waited for a turn of the main thread to
be asked for, and a deck of 389 frames took three times as long to fill.
Navigation and thumbnails request their frames immediately, ahead of the
background queue. The player inserts them as soon as they arrive. After
startup, a failed frame gets one retry after 250 ms. If it fails again,
the visible player makes one more idle attempt when that frame is next,
at least a second later. Navigation can retry immediately. Thumbnail
updates cannot trigger a retry loop.

The remaining drawings go in while the main
thread is idle (`requestIdleCallback`), the nearest first, as many at a time
as the idle period allows, and not while the deck is moving, so a transition's
own work is never held up by a drawing being parsed. A browser may have no
idle period to give for as long as the page keeps drawing: headless Chrome,
with 1400 animations running on the page a deck of 389 frames opened on,
called no idle callback for the 40 s it was watched, and the deck stayed at
its first frame, its rail empty too while a thumbnail's drawing waited for
idle time like the rest. So the callback is given a timeout of a tenth of a
second, and called then puts one drawing in: a deck kept busy still fills,
one frame at least every tenth of a second. A drawing off stage is
not displayed, so what it costs is its parse (the tutorial's 49 drawings take
92 ms between them) and the work the page always did at load (its playing
drawings started, its states read), done after the first picture rather than
before it. The runtime only enumerates animations on frames with playing
drawings, animated boxes or path followers. Asking for animations forces a
style update. On a 389-frame deck, doing so for every drawing took 16 s of
main thread time compared with under a second for parsing them all.

`hoist.js` records playing groups in SVG order before lifting and pairs them
with that frame's `manifest.plays` entries. It starts them once connected.
For path followers, `steps.js` calls `waapi.follow` and keeps the measurement
callbacks on the frame. Resizing measures only the active frame. The first
drawing in writes its `viewBox`, the stage's proportions (`--vit-width`,
`--vit-height`), in front of the stylesheet, so the speaker view's copy of the
stylesheet has them too.

**Local files.** A hosted deck uses `fetch`. On `file://`, `web/local.js`
asks the presenter to choose the compiled directory. It retains just the
`File` objects named by the frame paths and picture table. The same loading
queue reads their text on demand. Each speaker preview requests the
resolved player directory and HTTP source or selected files over a private
`MessageChannel`. The main window checks the origin and the live frame
before replying.
No folder selection or file handles travel over WebRTC.

**Which drawings stay attached.** In Chrome with accessibility enabled,
updating the accessibility tree for the whole tutorial could block a single
turn for over 150 ms several times. Even hidden SVGs contributed to the cost.
The player keeps the visible slide and controls accessible and limits how many
drawings the browser has to visit.

Once the stage settles in presentation mode, `web/runtime/model.js` selects
the current frame and its neighbours. `web/frames.js` keeps those drawings
in the document. The speaker's next-slide preview only needs its current
drawing. The other pages keep their places, and the player saves their child
nodes in memory. A jump restores the original nodes before capture, without
another fetch, parse or `vit:frame` event. The desk and overview bring
drawings back as the rail needs them.

`vitFrames.arrived(frame)` means the drawing has been parsed. Call
`vitFrames.put(frame)` for immediate access to an available frame or await
`vitFrames.need(frame)` to include loading. To inspect the whole deck, await
`vitFrames.all()` immediately before reading the drawings. A later move can
take them out of the document again.

The browser lays out the neighbours while idle. See
[Elements and transitions](transitions.md) for how the player handles
repeated keys. `web/runtime/steps.js` measures paths only when the active
frame has a track.

**Every drawing keeps its own names.** A drawing is a document of its own, and
Typst names what it defines (a glyph, a clip, a pattern) after its content, so
the same glyph has the same id in every drawing: on a deck of 389 frames,
34,350 ids, 2,326 of them distinct. In one document, each drawing put in would
define again names the ones before it had defined, and the browser answers a
name defined again by rebuilding every `<use>` of it on screen, so the page on
stage and every thumbnail were restyled for each drawing put in: 34 ms a
drawing, 9 s while that deck filled, against 0.8 s with the names apart.
frames.js gives a drawing's ids, and its references to them (`href="#…"`,
`url(#…)`), its frame's prefix (`f12-`) as the text goes in, before it is
parsed: one pass over the text, under a millisecond for the largest drawing.
Each drawing then refers only to what it defines, as in its own file, and a
region hoist.js moves out of the page still finds its glyphs in its frame. The
names being Typst's content does not make them safe to share: a reference finds
the first element of its name in the document, and in a frame off stage, which
is not displayed, a gradient or a clip is none (measured in Chrome: a shape
filled by such a gradient is not drawn, and a clip of it does not clip; a
`<use>` of a glyph there still draws). Apart, every reference finds its own
frame's copy. A picture's ids are kept apart for the same reasons. A
picture's classes and keyframes need no such care: they are rules of a
stylesheet, not elements, and a rule applies wherever its element is. A
link to another frame names that frame's file (`2.1.svg#…`) and is left as it
is, and one within the frame keeps pointing at its target, renamed with it:
the deck follows a link by its file, never by the anchor. The names cannot be
apart in the files themselves: the SVG export chooses them, and the deck is one
compile with nothing after it.

**A picture can pass through.** Typst's SVG export writes an `image` into the
page's file as base64, once in every frame it is on: a picture on a page of
four frames is downloaded four times, a third larger each time, and in the
browser it is an `<image>`, a document of its own that the page can neither
inspect nor style. `passthrough` accepts an image and reads its `source` only
when building browser frames. A `path` resolves in the calling document and
a byte source passes through directly. A string would resolve in the package,
so the function rejects it. The bundle stores the original bytes in
`assets/<name>` beside `frames/` (Typst's `asset`), and the
frame keeps only the picture's box: the picture laid out hidden, so the page
around it is the same, in a group labelled `vit-asset:<name>` whose origin is
the box's corner. The bytes reach the player on a record of their own, which it
reads after the HTML, in a context that holds nothing else, to write each name
once: a file is not laid out, and nothing reads it back, so the deck settles in
the passes it did. In the browser a picture is part of the drawings that show
it: the manifest lists the pictures each frame shows (`pictures` / `window.vitPictures`,
from the walk that makes the regions' table, and a name-only record beside the bytes), so
frames.js asks for a frame's pictures with the frame, each file once and as
urgently as the first frame that shows it, and counts the frame as come only
once its pictures have; hoist.js puts the drawing's pictures into their boxes
in the task the drawing goes in, and the two are first shown together. A
picture goes in as its text, with its ids prefixed for the place it goes in,
like a drawing's, and is wrapped in a group
that scales the CSS lengths it states its size in (read in CSS pixels) to the
drawing's unit, which the drawing's root states (a point, as Typst writes it:
`viewBox` 1280 wide on `width="1280pt"`). That is the box's size, since Typst
lays the picture out from the same lengths; what is above the group places it,
and scales it if the page scaled the box. Only its ids are renamed, and no CSS
is rewritten: a `<style>` the picture carries is, once the picture is in, a
stylesheet of the whole document, so the names of its classes and keyframes
are the picture's to keep apart. Named after their content, as Typst names its
glyphs and clips, two pictures share a name only for the same rule, and can
never redefine each other's.

**Links are Typst's.** A `link` or a reference to a label is resolved by
Typst's own export, across the bundle: in a drawing it is written as the file
of the frame the label is drawn on, relative to the drawing's own file, and an
anchor in it (`24.1.svg#figure`, or `#figure` within one frame); in the notes,
relative to the HTML (`frames/24.1.svg#figure`). The player rewrites nothing
and Typst is asked nothing more. A press on a link resolves its `href` against
the file it was written in (its drawing's `data-src`, or the document the notes
are in) and, if that names a frame of the deck, turns the deck there
(`vit.follow`, from a click listener on the document and from the speaker
view's own); anything else is the browser's to follow. Where on the frame the
anchor is does not matter: a frame is on stage whole. The frame on stage lies
under the empty boxes of every page after it, so a group takes no pointer
events and only the frame on stage does. Attach `<label>` to content inside a
slide's frame body (a heading or `#metadata(none) <label>`) rather than `#slide`
itself so links resolve cleanly to that frame in both bundle and PDF output.

Nothing is laid out twice, and that is not a nicety. A second layout is in the
document a second time: every counter in the region steps again (a numbered
heading inside a mark made the next heading 2 in the browser and 1 on paper),
every state is written again, and every equation is counted again by Typst's
own HTML export, which costs the document a layout pass. The page's layout is
also the only one that knows what container-relative content comes to
(`measure` answers 0pt for `width: 100%`). See [The introspection budget](introspection.md)
for the layout passes each deck needs.

## Related work

| Project | Typst → HTML slides | Animation |
| --- | --- | --- |
| [Typstage](https://github.com/Loewe1000/typstage) | pages as inline SVG | Web Animations, glyph-by-glyph shape matching |
| [slipst](https://github.com/Wybxc/slipst) | yes (vertical "slips") | its own CSS/JS sliding |
| [Bifold](https://forum.typst.app/t/bifold-simple-web-presentation-with-typst/9467) | yes (proof of concept) | no transitions |
| [Touying](https://typst.app/universe/package/touying/) / [Polylux](https://github.com/polylux-typ/polylux) | no (PDF) | PDF-side reveal steps |
| [Marp](https://github.com/orgs/marp-team/discussions/168) / [Slidev](https://sli.dev) | no (Markdown) | View Transitions, from Markdown |
