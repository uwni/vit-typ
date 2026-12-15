# Elements and transitions

[Player internals](internals.md)

Everything a document writes is an [`elembic`](https://typst.app/universe/package/elembic/)
element: `mark`, `anchor` and `slide` in vit (and `_stage`, the frame a slide is
made of, private by the underscore convention, which is all Typst has: a frame
no page owns would be one the step counts and the rail walk past),
`tween`, `animate` and `track` in tween. Their fields are what a set rule sets for a run
(`elembic.set_(mark, transition: "rise")`, and `turning` is `elembic.set_(slide, turn: …)`),
what a show rule sees (`elembic.fields(it)`), and what a query reads
(`elembic.query(slide)` is where the rail gets its captions). What a host tells the
content under it is a field of the same elements, set for a scope like any
other: `hosting` sets `html` and `places` on `tween` and `animate`, `player`
sets `html` on `mark`, `veil` is `elembic.set_(mark, veiled: true)` around a `hide`,
and `tween` sets `nested` on itself and on `animate` around its states. No
element exists only to carry settings: an element is something the document
has. A field that holds a dictionary or a list is declared `folds: false`:
elembic joins two such values by default, where a native field is replaced,
and a transition set for a run would otherwise mix its settings into the one a
page or a mark gives. Elembic is the prototype of Typst's own
custom elements, and the switch is one to one: `elembic.element.declare` → the
native declaration, `elembic.set_` → `set`, `elembic.show_` → `show`, `elembic.get(styles => styles(element).field)`
→ `context element.field`, `elembic.query` → `query`, `elembic.fields(it)` → `it.field`.

What is not an element is what custom elements would not carry either: where a
region is, and its name in the SVG. A mark's corners are `place`d metadata
(`vit-mark`, `vit-mark-end`) because an inline element's location is a point on
the baseline and the corner is what a box is placed by; the frame markers
(`vit-frame`) are where a segment begins; the labels (`vit:key`, `waapi-anim`,
`tween@n`, `tween-play`) are the SVG export's only channel. The rules for
transition settings are written once,
by the player, from what every page and mark resolved to: the pages' through
`elembic.query(slide)`, whose fields are the resolved ones (set rules applied), and
the marks' from their records, which carry the same values. However a page's
turn was set, `turning` or `elembic.set_(slide, turn: …)`, its settings reach the
stylesheet.

Three things elembic's normal mode decides, all read from `element.typ`:

- An instance is self-contained — its own labelled `context`, its display, and
  a metadata beside it for queries (`rendered`, `fields`) — so instances never
  nest by count, and 200 pages cost nothing but 200 instances
  (`tests/scale.typ`, an invariant). An element's default `count: counter.step`
  would add a counter element per instance, so every element here says
  `count: none`.
- A *rule* (`elembic.set_`, `elembic.show_`) wraps the rest of its scope in a `context` and
  a show rule, and Typst stops a show-rule chain at 64. vit and tween therefore
  emit no rule per page, frame or mark: `player` emits a fixed few, and
  `veil` and a tween's states are scoped to their body. A document
  that writes `#show: turning(…)` before page after page is nesting rules
  itself, and runs out around twenty; `turning(…)[…]` and `transition:` do
  not.
- Normal mode reads and writes no state, so an element costs no layout pass;
  the [introspection budget](introspection.md) is unchanged.

**The browser does the pairing.** On every page turn the runtime calls
`document.startViewTransition({ update, types })`; the browser pairs
`::view-transition-old(name)` and `::view-transition-new(name)` by string
equality and interpolates the box. There is no diff and no content matching.
Only captured elements need unique names. In `web/layout.css`, neighbouring
slides use `visibility: hidden` to keep their layout, and their marks use
`view-transition-name: none` so a repeated key cannot collide with the
active frame's name. Other inactive slides use `display: none`. The same key
across N consecutive pages is one object moving N−1 times, each transition
starting where the previous one ended. Names carry an occurrence index (`m-title-1`,
`m-cell-2`), so a key may appear several times on one page.

**Split and merge.** A key that appears once on this frame and three times on
the next splits into three; three to one merges. One name pairs one couple, so
the runtime clones the shorter side for the duration of the transition and
removes the clones when it finishes. Any counts work, not just 1 ↔ N.

**Nesting.** `#mark("outer")[… #mark("inner")[…] …]` forms two groups; the
browser lifts the inner one out of the outer snapshot, as the API specifies.

**A transition is a pair, and Typst writes it.** `(enter:, leave:)` says how the
new side comes in and how the old side goes out; a string is the same effect
both ways. Every default and every expansion happens on the Typst side: a string
becomes a pair, the deck's pair fills in for pages that set none, each frame
carries the types of the transition into it (`data-transition="enter-slide
leave-fade"`, the page's on its first frame and the frame-to-frame crossfade on
the others), and a mark's own pair goes into `manifest.marks` (`window.vitMarks`),
while any per-transition setting bundles go into `manifest.rules`. The runtime
adds one word, `fwd` or `back`, and hands the types to `startViewTransition`; it
decides nothing. The stylesheet keys on them:
`html:active-view-transition-type(fwd):active-view-transition-type(enter-slide)`.
Static base effect rules live in `web/effects.css` (imported by `web/deck.css`),
and `typst/transitions.typ` validates `--vit-*` knob names directly against the
built `deck.css` at compile time. Per-transition setting rules are materialized
safely from `manifest.rules` in `web/transitions.js` when a deck boots.

Going back, the pair replays in reverse: the new side comes in the way the old
would have gone out, run backwards. So each effect has one rule per role: the
enter effect names the new side forward and the old side back, the leave effect
the other two, and the value is the same in both directions (where the entering
side starts is where the leaving side ends). Every side runs one animation, from
where the variables put it to rest or the reverse: `--vit-opacity`,
`--vit-transform`, `--vit-clip`. An effect is just a few variable assignments. A
paired mark's crossfade is done by the browser (`old` and `new` composited with
`plus-lighter`, so it stays at constant brightness); only its pace comes from
the deck.

Whole-transition bundles of independent effect settings inherit from
`::view-transition`, so activating a bundle does not invalidate those variables
through the live page and its SVG trees. Mark and side settings still override
them locally. A bundle containing a live-document knob, a variable reference,
or a CSS inheritance keyword stays together on `html`, preserving its original
scope and dependencies. The stage retains its rectangular `clip-path`: replacing
it with `overflow: clip` did not give a consistent improvement in the A/B run.

**Page-to-page vs. within a page.** The page-level pair (`deck` /
`slide(transition:)`) is used only when turning to another page. Between frames
of one page the layout stays put and changes incrementally, so root crossfades
and each element's own entrance is `mark(transition:)`. A one-sided mark with an
effect of its own gets its pair as a class for the transition, behind the side
it has (`vit-only-new enter-wipe-up leave-wipe-up` when entering, `vit-only-old …`
when leaving). A one-sided mark without one folds into the page (its name is
removed for the duration) and moves as part of the whole sheet. Only an image
that exists is ever given an animation: WebKit styles both images of every named
element whether or not they exist, and an animation given to an image that does
not exist is never torn down. It comes back, already finished, the next time
the name is used.

**The three modes.** The document holds the deck (a slot for every frame)
and the rail (one thumbnail per page) side by side. Presenting shows the deck alone, the overview
shows the rail alone laid out as a grid, and the desk shows both, with the
page's notes under the deck. A thumbnail's picture is an SVG `<use>` of the
page's own drawing, so a page is rendered once however many places it is shown.
An SVG `<use>` can reference a drawing whose ancestor has `display: none`.
It follows the drawing's attributes and inline styles, so a thumbnail
shows the current step even for an offstage page. The source must still be
in the document. When the rail opens, `web/runtime/rail.js` calls
`vitFrames.put` before checking the thumbnail cache to restore detached
drawings.

**Whose transition it is.** A page's own effect (slide, zoom, a wipe) is written
on `root`, which is only right while the page _is_ the screen. So the page's
snapshot is root while presenting and the deck's own group (`vit-page`) at the
desk, where the page is a box beside the rail. Every effect rule names both, so
the same slide, zoom or wipe plays either way. At the desk the transition
carries the type `boxed`, under which nothing outside the page is captured at
all, and the page's group is clipped to its own box, since a slide pushes a page
by its own width and would otherwise travel out over the rail.

In the overview there is no page transition at all: the pages are thumbnails,
and turning to another only moves the highlight. If the effect stayed on root, a
page with `transition: "slide"` would slide the whole desk (rail, notes and all)
or the whole overview grid.

Leaving root out matters for more than animation. A captured element is not
painted while the transition runs, and what is not painted is not hit-tested
either. Capturing root turns the whole document into a picture of itself, and a
thumbnail in a picture cannot be clicked. Measured on the tutorial, a desk page
turn with root captured leaves the rail unresponsive for 793 ms of an 810 ms
turn; without it, for 42 ms, which is just the capture itself.

The rail keeps the existing `content-visibility` optimisation and its SVG
`<use>` references. One IntersectionObserver tracks thumbnail containers in
the viewport, including the rail's scroll clipping. Visible thumbnails and
their immediate neighbours are prepared; off-screen thumbnails keep their
fixed aspect-ratio slots until needed. A slot's ratio is the page's inside
its border: `aspect-ratio: auto …` sizes the content box whatever
`box-sizing` says, where a bare ratio sizes the border box, and then the
inside was two pixels short each way, wider than the page, and the page,
fitted to its height, left a strip of the rail's ground down either side
(0.78 px each, whatever the thumbnail's size). The speaker view's previews
(`.vit-mirror`) are framed the same way: the inside of the border is the
viewport of the deck in one. The observer only schedules this
auxiliary work. Showing a rail or capturing an overview target prepares the
required pictures synchronously, even before any observer callback arrives,
and a picture whose frame's drawing is not in yet puts it in there and then
if its file has come (`vitFrames.put`); one whose file has not is asked for
ahead of the rest and drawn
when it arrives.
At the desk the rail also has layout and paint containment. Its existing
scrollport already clips the thumbnails; the containment bounds their paint
work while the stage transitions beside them, including the dots' backdrop
filters. It does not apply in the overview, where the rail grows with the page
and its thumbnails participate in the mode zoom.
`point()` checks its frame and region-version cache before querying SVG nodes;
temporary split/merge clones invalidate the affected frame on insertion and
removal.

The chrome's names are dropped along with root's, for the opposite reason.
`vit-bar`, `vit-laser` and `vit-trail` exist so that the toolbar and the pointer
are held still while root animates: each is a group of its own with `animation:
none`. With root not captured there is nothing to hold them still against, and
a name has a cost: it is a capture, and a capture is a frame in which the
element is not painted. Left named, the toolbar blinks once per page turn. So
under `boxed` the page and the marks inside it are the only elements in the
document that carry a name, and an invariant checks the rest.
Kept ink uses its own `vit-strokes` group while presenting and is hidden at
the desk. Its old image is hidden and its new image stays live without a group
animation, so writing remains visible while the page underneath transitions.

This costs one frame. A captured element is out of the live rendering from the
moment the old state is taken until the new one is, and the update runs in
between, so the gap lasts a frame. With root captured that frame is never
painted and the screen keeps showing the previous one. With root left out, the
rest of the page keeps painting and the deck's box shows as a hole.

**The page's ground.** The hole has to be filled with the page, not a colour: a
flash of the desk and a flash of flat black are both visible flashes. So
`.vit-plate`, an `<svg>` in the cell under the deck, is pointed by the same
`point()` the rail uses at whatever the deck is showing. It is the same `<use>`
as a thumbnail, at the deck's own size, so nothing is rendered twice. It works
because a `<use>` of a captured element still draws: measured mid-transition,
the current page's thumbnail still shows its page and not a blank.

Measured inside the page's box with the deck not painting: without the ground,
a flat 240 of 255, i.e. the desk showing through the middle of the screen. With
it, mean 42.4 over the range 7–255, against 42.4 over 7–255 for the page itself,
with 0.29 % of pixels differing by more than 8. It also costs nothing to keep:
with the ground and without it, the desk holds the same 16.7 ms frame.

An effect expressed as a proportion follows the page automatically: a push is
`100%` of the image's own box. One expressed as a length does not: the zoom's
lens is a quarter of the page, and `--vit-box` is how wide the page came out,
which only the browser knows. A transition's own pseudo-elements are its only
readers, so the runtime writes it along with everything else in `render()`
instead of tracking the box: writing a custom property on the root costs a style
recalculation of the whole document, and the desk's boundaries can be dragged.

The page is not named while presenting because there it would gain nothing and
still cost a capture: measured on the tutorial, capturing the deck as a group of
its own runs about 23 ms longer than capturing root, and during that time the
real DOM is already hidden and the snapshots are not composited yet.

Switching modes is a zoom between a page's two faces. The browser pairs the old
image with the new by _name_, not by node, so the two faces do not have to be
the same element: `vit-zoom` goes on the picture in the rail before the change
and on the page in the deck after it, and the browser interpolates one box into
the other. `<html data-mode>` is the only record of the mode: the stylesheet
reads it, and nothing else decides what is shown.
