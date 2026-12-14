# vit

Typst slides that morph in the browser. One `.typ` compiles to a PDF and to a
deck for the browser (an HTML page and one SVG per frame) that are
pixel-identical. In the browser, anything wrapped in `#mark("key")[…]` moves
from where it sits on one page to where it sits on the next, changing
position, size and colour.

**[Live tutorial](https://uwni.github.io/vit-typ/examples/tutorial/)**:
twenty-eight pages, code on the left and the result on the right, covering every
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
  budget** in [docs/internals.md](docs/internals.md) for why none of it is a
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

Element animation is a separate package: [`tween`](packages/tween) handles N
states of one drawing and the browser moving between them. It has no notion of
slides, works in any Typst HTML document, and vit is one of its hosts. A deck
adds the layout: pages, positions, and the transitions between them.

Support for other drawing libraries lives inside `tween`, under
[`compat/`](packages/tween/compat): one file per library, each importing no
version of anything, so a document that does not use that library pays nothing.
There is one so far, for [CeTZ](https://typst.app/universe/package/cetz) (see
[CeTZ](#writing-a-deck)). `lib.typ` exposes it, because a published package's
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
the slide drawings under `frames/` and any pictures under `assets/`.
The speaker window reuses that selection. For a hosted talk, keep the
bundle together on a static site. The browser loads the drawings directly
and skips the folder prompt. Keep `index.html` private if its notes are
private. The toolbar looks for a handout named `index.pdf` beside it.

Press **S** for the speaker view. The tutorial enables [remote control](#remote-control)
with `remote: true`, so you can also press **R** to pair a phone.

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
  keys. `tween(state-1, state-2, …)`, which comes from [`tween`](packages/tween), not the
  deck: the drawing does not have to be a `mark`, and the same call works in a
  blog post.
- **Continuous animation**: something moving on its own, without keys, for as
  long as the page stays on that frame. `tween(play:)` plays a drawing's
  states, and `waapi.animate` moves an element with its own keyframes or along
  a path. Both come from [`tween`](packages/tween); the deck only starts them
  after the transition and pauses what is off stage.

## API

| | |
| --- | --- |
| `deck(title:)` | Document title. |
| `deck(width:, height:)` | Layout size, default 1280pt × 720pt: the page's (`set page`), so every page of the PDF and every frame's drawing has this size, and the player's aspect ratio follows the drawings. |
| `deck(margin:)` | How far the layout is held off the edge, default 60pt: the page margin of the PDF and of every frame alike. |
| `player(…)` | vit's part of a deck on its own: the stylesheet, the runtime and the chrome, around pages that are already laid out. `deck` sets up the document (page, text, title) and then calls this. A package that already controls the document sets its page as usual and calls `player` with the settings above that do not belong to the document: `pdf`, `duration`, `easing`, `transition`, `theme`, `remote`, `laser`. The player is told nothing about the page: every frame is laid out as the document's page, and its drawing says how big it is and what it is filled with. |
| `deck(pdf:)` | Target of the toolbar's download link. `auto` = the `.pdf` beside the page with the same name (`index.pdf`), `none` = no button, a string is used as is. |
| `deck(duration:)` | Default transition duration in milliseconds, 700. A single transition can set its own (`transition: (effect: "zoom", duration: 400)`); `-` / `=` / `0` scale every duration. |
| `deck(transition:)` | Default **page-to-page** transition: a name, an `(enter:, leave:)` pair, or a dictionary with the effect and its settings (see [Transitions](#transitions)). Applies to unmarked content only; paired marks morph regardless, and frames of one page always crossfade. |
| `deck(remote:)` | Include the WebRTC controller, phone button and `R` shortcut in a browser bundle. Defaults to `false`. The local speaker view works with either setting. |
| `deck(theme:)` | Light/dark theme of the player chrome (toolbar, overview, speaker view): `auto` (follows the system), `"dark"`, `"light"`. The layout's colours come from Typst. |
| `deck(fill:)` | Layout background, default `#111318`: `page(fill:)`, so every page of the PDF and every frame's drawing is filled with it, independent of the chrome theme. |
| `deck(font:)` | Font stack with glyph-by-glyph fallback, default `("DejaVu Sans", "Noto Sans CJK SC")`. |
| `slide(title:)` | Shown only in the thumbnail caption, never in the layout. May be content. |
| `slide(note:)` | Speaker notes. In the browser only; read by the speaker view (`s`). May be content. |
| `slide(..frames)` | Several bodies = **frames of the same page**. Navigation walks them one by one; the overview merges them into one thumbnail. An element (elembic), like `mark`: `title`, `note`, `transition` and `turn` are its fields. |
| `slide(transition:)` | Overrides `deck(transition:)` for this page: a name or an `(enter:, leave:)` pair, for how this page comes in and how the page before it goes out. Going back, the page being left decides, so it always replays in reverse. `none` uses the deck's. |
| `mark(key)[…]` | Names a piece of content. The same key on two adjacent pages pairs them. An element (elembic): `#show: elembic.set_(mark, transition: "rise")` sets a field for every mark under it, `elembic.fields(it)` reads them back. |
| `mark(block:)` | What holds the identity: a box by default, which lets a mark sit inside a sentence, or an unbreakable block with `block: true`. A box is only as tall as its glyphs while a line is as tall as the line, so content that is a block in its own right (a title in a header band, a figure, a column) measures differently in a box, and anything that fits or centres it by measuring it moves. `block: true` measures exactly as the unmarked content did. |
| `mark(transition:)` | This object's **own** enter/leave effect (same names as above, a string or an `(enter:, leave:)` pair). Applies only when the mark is one-sided in a transition; a paired mark morphs regardless. Unset, the mark folds into the page. An object has one effect: given on any occurrence of the key, it applies to all of them, and two occurrences may not disagree. Keys are letters, digits, `_` and `-`. |
| `tween(state-1, state-2, …)` | **Element animation**: N states of one drawing, stepped with `→` / `←`. Comes from `tween` and is re-exported so a deck needs one import. An element (elembic): `still` and `play` are fields, `#show: elembic.set_(tween, still: 0)` sets them for a run of drawings. |
| `reveal(count, (step, at) => …)` | Frames from **one** description: the body is rendered once per frame and each part says when it arrives, e.g. `at(2, thing)`. Before its frame, content keeps its space (so nothing is laid out again and nothing jumps) and anything else is `none`, which switches a stroke or a fill off. |
| `layers(key, first, second, …, draw:, hide:)` | Layers of one drawing: each layer is a part of it, `none` until it arrives, and `draw` makes the drawing out of all of them (`draw: parts => diagram(parts.join())`). The page shows the drawing as a whole, laid out as a whole, on paper and in the browser alike. Each layer is its own mark (`key-1`, `key-2`, …): when one arrives, the ones already there glide as whole pictures, each held by an anchor the deck finds itself (the corner of a box, block or mark in a layer of content, the first thing a drawing library lays out for a layer of its objects, or an `anchor`), so layers may come and go in any order, and the new one comes in as a picture of its own. `hide` hides a layer in the others' copies and must keep the layout: `veil` by default, `fletcher.hide` for a fletcher diagram. `draw` only arranges: what it draws itself is in every layer. |
| `anchor(body)` | The point a layer of `layers` is held by while it glides, chosen rather than found. The deck finds one on its own (the corner of the first box, block or mark in a layer of content, the first thing a drawing library lays out for a layer of its objects); `anchor` says which part stays put where the layer's own layout changes when another arrives, and anchors a layer of running text, which has no corner of its own and says so at compile time. The body is drawn as it is, in a box. |
| `turning(transition)[…]` | How the pages under it turn, for a run of them rather than the whole deck: `#turning("slide")[ …slides… ]`, or `#show: turning("slide")` for the rest of a scope. Takes what `deck(transition:)` takes; a page's own `transition:` still wins. A set rule on `slide`'s `turn` field. Until Typst has custom elements of its own, an elembic set rule is a show rule, and `#show: turning(…)` written before page after page nests them (Typst stops at 64 deep, about twenty of them); the scoped form and `transition:` nest nothing. |
| `veil(body)` | `hide`, for content with marks in it. The deck gives every marked region an element of its own, and Typst cannot be asked whether something is hidden, so this says so as it hides. `reveal` and `layers` use it; a bare `hide` around a mark leaves the page empty and the region drawn anyway. |
| `medium(browser:, paper:)` | What differs between the browser and paper: `browser` in the browser deck (every frame, and the notes and captions around them), `paper` in the PDF. Inside a frame `target()` says paged on both, since a frame is a page wherever it goes; the deck knows which, and says so as a field of the frame, set for all of them at once. Read as a style, so asking costs no layout pass. |
| `passthrough(name, data, paper:)` | An SVG passed through to the browser as a file of its own: its bytes, as `read(…, encoding: none)` gives them, are written into the bundle as `assets/<name>` beside `frames/`, once however many frames show it, and the frame keeps only an empty box of its size, where the browser puts it in as SVG of the drawing's own (its animation runs, its elements can be inspected) together with the drawing. An `image` in a frame is written into the frame's file as base64 instead, once per frame. The picture is its own size (`scale` it to change that). Its ids are renamed for each place it goes in; a stylesheet it carries applies to the whole page, so the names of its classes and keyframes must be its own (named after their content, as Typst names its glyphs). On paper, and in the notes, `paper`, by default the picture as an `image`. |
| `frame-number()` | The number of the frame being laid out, in context: `(n,)` on a page of one frame, `(n, m)` for the m-th frame of the n-th page, the same on paper and in the browser, so `numbering("1.1", ..frame-number())` writes `n` or `n.m`. A frame is not a page: `counter(page)` counts pages, and the frame's place on its page is counted beside it. Read it on the page or in its footer; a header is laid out before the page's content and reads the frame before. |
| `page-count()` | How many pages the deck has, in context, the same on paper and in the browser, where `counter(page).final()` is the frame's own number (each frame is a document of its own there, and a document counts its own pages). Counted as the pages are laid out rather than read off a page, so it costs the browser no layout pass, and paper no more than Typst's own page total. |
| `build(first, second, third)` | Frames that accumulate: `first`, then `first` and `second`, then all three. For content that flows, like a list or a stack of blocks, where later parts are meant to push the layout. |

`window.vit` is the deck's API for anything that displays or controls it. The
player's own chrome uses only this API, so it could be replaced entirely.

| | |
| --- | --- |
| `go(frame, step)` · `next()` · `prev()` | move to a frame, or one step |
| `tap(x)` · `wheel(delta, deltaMode)` | drive it like a pointer: `x` is where across the page the press was, 0 to 1; `deltaMode` defaults to pixels (`0`), with lines (`1`) and pages (`2`) supported |
| `locate(clientX, clientY)` | cached hit test for ink tools: page coordinates from 0 to 1, or `null` outside the page and over controls |
| `hold(on)` | something else is using the pointer, so a press on the page does not turn it |
| `index` · `total` · `pages` | the frame on stage, how many frames, how many pages |
| `step` · `steps` | which step this frame is on (writable), how many it has |
| `speed` · `mode` | the pace (writable), and `"desk"` / `"present"` / `"overview"` (writable) |
| `label(frame, step)` · `title(frame)` · `note(frame)` · `progress(frame)` | a position's name, its page's caption and notes, how far through |
| `after(frame, step)` | the position after this one: `{ index, step, page }`, `page` true if it is on another page |
| `follow(link)` | an `<a>` of the deck or its notes, followed in the deck: `true` if it names one of its frames, and the deck is going there; `false` for a link the browser should follow. A press on a link already goes through it |
| `moving` | whether a transition is in flight. While one is, the document is not hit-tested, so a pointer event's position is still correct but its target is not |
| `version` · `deck` | the package version, and the deck element the events are dispatched on |

Every event name is `vit:` followed by what has just happened; the three stages
of a move share the `move-` prefix. On every move the deck dispatches all three
on `.vit-deck`, in order:

| event | when |
| --- | --- |
| `vit:move-begin` | a move has been accepted and nothing has been captured yet |
| `vit:move-here` | the new position is in the DOM |
| `vit:move-done` | the move has finished |

`begin` carries `detail: { index, step, mode }` and says where the deck is
*going*. Nothing has been drawn yet, so `vit.index` is still the frame being
left, and a move cut short by the next one is a `begin` whose destination never
arrives. It exists so that another window showing this deck can start its own
move at the same time. `here` and `done` carry `detail: { index, step }` and say
where the deck *is*. At `here` the position is in the DOM but not yet on screen,
since what a page draws waits for the transition to end. A move with nothing to
animate settles at once, one cut short by the next settles where it stopped,
and opening the overview is a transition but not a move, so it dispatches none
of the three.

The deck also dispatches `vit:drawn` whenever it redraws (after a move or a
change of mode), with `detail: { index, step, mode }`, and `vit:ready` on
`document` once the deck is live. Each frame's drawing is announced as it comes
into the document, with `vit:frame` on `document` and `detail: { frame }`.

The full reference is `docs/api.pdf`, generated by
[tidy](https://typst.app/universe/package/tidy) from the `///` comments in the
`typst/` modules; `npm run build` rebuilds it with the package.

### Transitions

`fade` (default, crossfade) · `slide` (horizontal push) · `rise` (vertical push)
· `zoom` (the new page shrinks into place from larger than life, the old one
grows away, both blurred by how far they are from the focal plane) · `wipe-left`
/ `wipe-right` / `wipe-up` / `wipe-down` (a reveal, named by the direction the
edge travels) · `none` (that side switches at once).

Page effects run while presenting, and at the desk they run inside the page's
box beside the rail: the same effect at the page's current size, clipped to that
box, while the surrounding UI stays put. In the overview there is no page
transition: the pages are thumbnails, and turning to another moves the
highlight. Marks morph in all three modes.

A string is the same effect both ways. `(enter: "slide", leave: "fade")` sets
how the new page comes in and how the old one goes out separately (`in` would be
the natural key, but it is a Typst keyword). Going back, the page being left
decides, so a transition always replays in reverse. A push moves a page by the
width or height of the screen but a mark only by its own size, so on a mark it
also fades.

The same dictionary carries the settings:

| setting | |
| --- | --- |
| `duration` | milliseconds |
| `easing` | four numbers, a cubic bézier |
| `zoom` | how many times life size a zoom starts at |
| `push` | how far slide and rise travel; negative goes the other way |
| `fit`, `anchor` | `fit: "none"` with `anchor: right + bottom` draws the states at their own size, pinned to the corner that does not move. Use it for a mark around an assembly that grows on one side: otherwise the group interpolates as a box and its images stretch into it, which smears. |

For example `(effect: "zoom", duration: 400, zoom: 6)`. Settings next to the
effects apply to the whole transition; settings inside a side apply to that side
and override the shared ones. Each setting is a variable `web/deck.css` reads,
so a typo is a compile error. The Typst side writes one CSS rule per set of
settings, and its name is passed as a view transition type on the page, or as a
`view-transition-class` on a mark. The presenter's speed keys still divide
every duration.

## Writing a deck

**Frames are not page jumps.** Several bodies in one `slide` are frames of one
page, and they transition like everything else, so "the second frame has one
more line" is an element-level interpolation. This is what `#pause` is meant to
look like, without parsing the content. To the audience a frame and an
animation step are the same thing (press once, advance one step), so a page's
**positions** are its frames and steps flattened into one sequence. `#9.3` in
the address bar is page 9, third position; the counter, the overview dots, the
progress bar and the speaker view all count that way. In the PDF each frame is
a sheet of its own, as in a handout. A frame is still not a page: the page
counter numbers the m-th frame of the n-th page n.m, and a page with one frame
n, on paper as in the browser, so `counter(page).display("1.1")` shows the same
number on both.

**Keep the picture whole.** `reveal(count, (step, at) => …)` renders the body once
per frame and each part says when it arrives, so the layout is identical on
every frame and the marks morph instead of the page shifting under them.
`layers` covers the other case: something that arrives _outside_ what is
already there and makes the picture bigger goes in a layer of its own, and the
layers already on the page glide to their new place as whole pictures. The
layers are parts of one drawing and the page shows the drawing laid out as a
whole, so an arrow in a later layer meets the node in an earlier one exactly,
and the PDF and the browser show the same picture. Each layer is laid out as
the whole drawing with the others hidden, and those copies are stacked at one
origin: one layout, each part drawn once, nothing moved.

**What a mark can wrap.** `mark` puts its content in a box, because where the
region is and how big it is comes from a point placed in each of its two
corners, and of everything that can stand in a paragraph only `box` and `block`
have corners to place them in. A box is atomic, so a marked run wider than the
rest of the line takes a line of its own: marking a word, a title or a figure
costs nothing, but marking a whole sentence mid-paragraph reflows the
paragraph.

**In a formula**, give the mark an equation rather than bare math,
`$ #mark("sq")($x^2$) + #mark("lin")($b x$) = c $`, or the box will lay `b x`
out as markup, upright in the body font. Wrapped as an equation, the term is
typeset exactly as it would be unmarked. The operators stay part of the page
and cross-fade, which is invisible where they stay put but shows a double image
where they move, so mark the operators too if they travel.

**Links and references go where they go on paper.** `link(<label>)` and
`@label` to something on another page turn the deck to the frame it is drawn
on, from a page or from the notes (at the desk and in the speaker view); to
something on the frame on stage, nothing moves. A link to anything else is
the browser's to follow. The label goes on what a page draws: a heading, a
figure, an equation, `#box[…] <label>`, or a bare point,
`#metadata(none) <label>`. See Limitations for a label written after
`#slide(…)`. A link to an element on another page costs the browser's compile
a layout pass, as a page number does: each frame is a document of its own,
and which one a page is, is known from the second pass.

**States are one drawing under different parameters.** `tween(state-1, state-2, …)`
compares the states node by node and passes every property that differs to
`element.animate()`: the path's `d`, `transform`, `fill` / `stroke`, `stroke-width`,
`opacity`, `x` / `y` / `width` / `height`. Duration and easing come from the
transition, so the presenter's speed keys apply too. In practice, write a
function of `t` and call it with a few values. A `fill` or `stroke` of `none`
against a colour becomes `transparent`, so the paint fades in instead of
appearing. Anything without an in-between cross-fades: text that changes
glyphs, a path against an arc, states with a different number of elements. To
choose where new vertices come from, draw every state with the same points and
stack the spare ones where they should start (the tutorial's "Designing the
states" page).

**Pin the bounding box.** A CeTZ canvas is sized by what it draws, so a ball at
+1.2 on one state and −1.2 on the next moves the box's edges and the origin
jumps. Draw an invisible `rect(…, stroke: none)` around the widest extent
first. `compat.cetz` does this for you for an element's own states.

**Continuous animation is declared by the drawing, not the deck.** It is written
where the moving thing is, with no DSL: the options are Web Animations' own
(`duration` in ms, `easing`, `direction`, `iterations`; infinite and linear by
default), passed to `element.animate()` as is. `waapi.animate(keyframes: …)` moves
one element: the tutorial's bouncing balls are five of them with piecewise
`easing` for gravity, a `scale` squash on the landing frame and a `delay` to
stagger them. `waapi.track` names a path and `waapi.animate(follow: …)` runs an
element's centre along it via CSS `offset-path`, so only `offset-distance`
changes, on the compositor; `orient: true` rotates it with the tangent.
`tween(..states, play: …)` plays a drawing's states over time instead of
stepping them, one animation per node, including a whole CeTZ canvas whose
parts move ([`tween`'s CeTZ layer](packages/tween/compat), `states(play:)`). A
drawing played this way adds no steps.

The deck only manages the lifecycle: animations start once the page transition
has finished, everything under a frame that is not on stage is paused, and
nothing plays under `prefers-reduced-motion`. A frame is an SVG, which carries
no element of the page's, so a declaration made inside a slide is attached to a
label and an ordinal, and the deck writes the list into the page without
reading it.

**Dashes interpolate**, which is useful when the effect cannot be expressed as
points: a pattern (a dashed stroke becoming solid, `(6pt, 6pt)` to
`(12pt, 0pt)`, with the period held constant so the dashes grow into their own
gaps instead of sliding along), or a run of ink moving along a path that stays
still (an empty dash, a gap up to where the ink starts, the ink, then a gap
longer than the path, so one number moves it). A line that simply grows from
its end does not need this: give the states their points and tween's path
reconciliation pads the shorter one. Every state has to carry the attribute
(write the solid one as a zero gap, not as no dash), or the states differ in
their attribute sets and the node cross-fades instead; `none` against an array
has no in-between either. Avoid `dash: (phase:)`; see Limitations.

**Don't write geometry relative to something that moves.** Between two states
the browser moves every vertex in a straight line at a constant speed, so a
trail listed behind a pen has all its vertices change velocity at every keyframe
and the figure judders at the state rate. Express it as fixed geometry whose
paint changes, or as a `stroke-dasharray` on one fixed path: four numbers that
interpolate. With paint on fixed geometry, the fade is sampled along the curve,
one value per piece, and each piece's own fading is the browser interpolating a
colour, so it is continuous in time; the choice left is how finely to cut. Cut
finer than the error would be visible: the tutorial's clef is cut so that its
longest piece is shorter than the pen dot is wide, so the lit end is off by less
than a piece, hidden under the dot. The number of states is also a sampling
rate: anything that turns more than half a turn between two states cannot be
recovered. Make the first state and the last equal and the loop has no seam.

**CeTZ.** A canvas exports native `<path>`s and pairs by key like text does. One
key for the whole canvas interpolates its position and size and cross-fades the
content. A transition interpolates boxes, not paths; bending one curve into
another is a job for element animation.

_Inside_ a canvas nothing is a mark: a canvas is one object, and what moves
within it is element animation, node by node. That is `tween`'s CeTZ layer,
`compat.cetz`. It belongs to tween, not vit, so it needs no deck and the same
drawing works in a blog post. It imports no CeTZ of its own: you pass it the
CeTZ module the document uses, and it returns `cetz.draw` with states allowed
on everything that draws.

```typst
#import "@preview/cetz:0.5.2"
#import "@preview/tween:0.1.0": compat

#let tweened-cetz = compat.cetz.tweened(cetz)      // once, per file

#cetz.canvas({
  let (circle, line, over) = tweened-cetz          // in place of cetz.draw
  line(..track, close: true)
  circle((over(-2, 0, 2), 1), radius: over(.3, .6, .3))
  circle((2, 1), radius: .3)                       // plain CeTZ, unchanged
})
```

| | |
| --- | --- |
| `compat.cetz.tweened(cetz)` | `cetz.draw`, with states. Every element function accepts `over(…)` in place of any argument; everything else (transformations, styles, coordinates, queries) is plain CeTZ. The dictionary also carries `over`, `states` and CeTZ's own `canvas`. |
| `over(a, b, …)` | In place of any argument, anywhere in it: N states of that element, stepped with `→`. Every marker in one call is walked in step, so the states are guaranteed to be one drawing under different numbers, with the same structure and only the numbers differing. That is what allows interpolating instead of cross-fading. |
| `states(..bodies, play:)` | The same, when more than one element varies together. `play` passes them to Web Animations and they run over time instead of being stepped. |

Such an element is still drawn where it stood, with its ink switched off, so its
`name`, its anchors, `()` and `intersections` behave as if the package were not
there, and the PDF is pixel-identical to the same canvas written without it.
The costs are a nested canvas per state at compile time, every state in the
file, and z-order: the element is atomic, so nothing can be drawn between its
parts. Without states, nothing changes at all.

The CeTZ version is not hard-coded. `tweened` takes the module and needs one
list from it, `needs`: seven `cetz.draw` functions and the two utilities CeTZ
exposes for measuring a body. The list is checked when you pass the module, so
a newer CeTZ that changed one of them reports what is missing instead of
drawing something slightly off. Nothing else is hard-coded either: the surface
is `dictionary(cetz.draw)`, wrapped whole, so a CeTZ that adds a shape keeps
it, and the drawing context is copied whole rather than field by field.
`tested` lists the versions `tools/cetz.typ` has been run against, and
`node tools/cetz.mjs` runs them again: six canvases, each drawn with states and
without, compared page pair by page pair with no tolerance.

The surface is a dictionary, opened by destructuring rather than `import`.
Typst imports from a module, a module is a file, and a file would have to name
one CeTZ version at the top, which a compatibility layer must avoid. Listing
the names also shows what is shadowed: inside that block `circle` is CeTZ's,
and Typst's is `std.circle`. A canvas that should be one object across a page
turn goes inside a `mark`, as in `mark("fig", cetz.canvas(…))`, and what is
inside it keeps animating: the page handles identity between objects, and the
object handles motion inside itself.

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
| `r` | Pair or disconnect a phone or tablet (requires `remote: true`) |
| `,` | Settings: speed, laser colour and size, tracer length and mode, theme. Preferences are stored per presenter in `localStorage`, never in the file |
| `?` | The key table |
| Wheel | Next / previous page: one notch per page with a mouse, one gesture (inertia included) per page on a trackpad; in the overview it scrolls the grid |
| Click / swipe | Left third goes back, the rest goes forward; swipe left / right on touch. A press on a link follows it instead (to the frame of the deck it names, or out of the deck). While a transition runs the page is a static image and ignores clicks |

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

### Remote control

Set `remote: true` on `deck` or `player` to include phone controls in the
browser bundle. Compile with the same Typst command as usual.

```typst
#show: deck.with(title: "My talk", remote: true)
```

The default (`false`) omits the pairing code, toolbar button, shortcut and
`controller/` directory, saving about 181 KiB per bundle. The setting has
no effect on the PDF. When switching it off for an existing deck, compile
to a fresh directory for distribution. Typst can leave older files in place.

With remote control enabled, press **R** and choose **Try on this Mac**.
A second window runs the phone UI over a real WebRTC data channel.
The windows exchange pairing codes automatically for this rehearsal.
**S** opens the live speaker view, which can stay open alongside the
remote. Open it before you start drawing so its previews have time to load.

The player loads `controller/app.js` the first time you press **R** or
click the phone icon. Keep the `controller/` directory beside `index.html`.
Both devices scan locally using the built-in WebAssembly decoder. If
WebAssembly is blocked, use **Pair without a camera** to paste the codes.

#### Pair a phone or tablet

1. Open the reusable `controller/` app on a trusted HTTPS site. A hosted
   deck at `https://example.org/talk/` provides it at
   `https://example.org/talk/controller/`. For a private talk, only the
   contents of `controller/` need to be hosted for installation.
   In Safari, add it to the Home Screen and launch it once while
   online. Wait for **Ready offline** and check it reopens offline before
   the talk. The controller is reusable across decks. On a desktop browser
   you can also open `controller/index.html` directly.
2. Put both devices on a network that allows them to reach each other. Press
   **R** on the Mac. In the controller choose **Scan Mac code**, then choose
   **Scan reply** on the Mac and show it the phone screen. Use **Pair without
   a camera** on both devices to exchange the two codes as text instead.
   Pair before projecting and only accept a reply from your own device.
3. Choose **Present**. Use the arrows to move by step or tap the page number
   to jump. Tap the timer to restart it. **Blackout** and **Restore** affect
   the audience's screen. **End** disconnects the phone. On the Mac, press
   **R** again to disconnect.

Drag on the current slide to point. A pen draws immediately when the browser
reports it as a pen. Select **Draw** to draw with a finger or mouse too.
**Clear** removes the current page's ink. Strokes stay on the Mac for this
session and come back when you revisit the page. Pressure and tilt do not
change line width.

On a phone with motion sensors, tap **Enable tilt** if shown and grant access.
Keep the phone roughly flat with its top edge facing the screen. Press
**Hold to aim** and turn or lift that edge to steer the laser. Release to
hide it. Each press starts at the centre. The phone steadies the dot for
fine pointing and responds faster during a sweep. When the browser also
provides angular velocity, the phone uses it for a short prediction. If
only orientation is available, aiming still works. Only the final dot
position and the slide label travel over WebRTC while aiming.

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
  document of its own, and a document counts its own pages. The deck sets
  every frame's page counter to the frame's number (n, or n.m on a page of
  several frames), so `counter(page).get()` and `display()` agree with the
  PDF, but `counter(page).final()` (as in "3 / 20") is the frame's own number
  there. To say how many pages the deck has, use `page-count()`, which both
  agree on.
- **A page is not a link target itself**: `#slide(…)[…] <label>` labels the
  page call, and the browser's compile lays a deck out twice (the frames, then
  the player around them), so Typst finds the label twice and refuses a link
  to it, where the PDF would accept it. Label something the page draws
  instead, its heading or a bare point (`#metadata(none) <label>` in the
  frame), which both accept.

## How it works

Every frame is a page, laid out by Typst under the document's `set page` and
exported as an SVG document of the bundle; the HTML is the player, from the
same compile, and holds no frame. `mark` is a name. The Typst side lays the
marked region out once, in its frame's page, under a label, and records where
the layout put it; the HTML carries those records as a table (`vitRegions`, an
id per region and its box in the page's units), and as each frame's drawing
comes in, the browser makes an element for every region from its row and moves
the region's group into it (`web/hoist.js`, a move, not a measurement), so that
it is a CSS box and can carry a `view-transition-name`. The browser does the
pairing; every transition is written as CSS and the runtime only adds `fwd` or
`back`. A frame's document counts its own pages, so the deck starts each
frame's page counter at its page in the PDF, and a page number is the same in
both. A deck settles in two of Typst's five layout passes, three if it links
to an element on another page or shows a page number, and what its content
costs on top is the content's own. The details are in
[docs/internals.md](docs/internals.md).

Typst's SVG export outputs glyph outlines, so rendering is Typst's own, and
`tools/verify.mjs` compares the PDF and the browser page by page.

## Building the package

For maintainers changing the browser code, run `npm install` and
`npm run build` in the checkout. This refreshes the shipped assets in
`typst/web/`, builds the release package under `dist/<version>/`, and
regenerates `docs/api.pdf`. Use `npm run watch` while editing.
Recompile the tutorial with the commands above to update the live demo.
The package build uses the precompiled QR reader. Only rebuilding that
reader requires a C++ toolchain. See `remote/qr/README.md` in the checkout.

`npm run test:remote` first replays synthetic motion at 30, 60 and 120 Hz.
It then compiles the tutorial in an isolated directory
with an empty PATH, opens the output directly in two Chromium profiles
and tests QR pairing, pen and orientation input, static hosting and
offline relaunch. Add `-- --shots` for screenshots under `dist/remote/`.
The optional `npm run remote` makes a single-file copy of an existing
demo for distribution, embedding all frames and omitting the handout link.

## Files

```
typst/typst.toml    package manifest; its version names the build's directory
typst/lib.typ       entry point: re-exports the API, each part from the module responsible for it
typst/transitions.typ  the effects, a transition as a pair with settings, and the stylesheet they become
typst/elements.typ  what a document writes: slide (and its frames, each a page and a file of the bundle), turning, mark, veil, anchor
typst/compose.typ   frames and drawings from parts: reveal, build, layers, and what a stack of layers recorded
typst/player.typ    the player (the bundle's HTML: stylesheet, tables, chrome, scripts) and deck
typst/chrome/       the player's own markup, in Typst: bar, desk (rail, pane, notes), help, icons, laser, settings, speaker
typst/web/          prebuilt player assets and reusable controller included in the package
web/remote.js       pairing entry point included only for remote-enabled decks
web/local.js        local folder selection for file URLs and the two live speaker previews
web/frames.js       puts the frames' drawings into the page: the one the deck opens on first, a needed one as soon as its file comes, the rest nearest the stage first while the browser is idle (one at least every tenth of a second if it never is), each with its ids prefixed by its frame; window.vitFrames and vit:frame
web/hoist.js        as each drawing comes in, makes every region's element from the vitRegions table and moves the region's group out of the page SVG into it: measures nothing
web/deck.css        page SVG layout, the three modes, toolbar and laser (the effects are written by transitions.typ)
web/presenter.*     shared speaker and remote UI, and the window transport
remote/             standalone export, offline controller, pairing and WebRTC transport
web/runtime.js      the deck: model, element-animation steps, continuous animation, transitions, links, the rail, mode zooms, and window.vit
web/chrome.js       what floats over it: toolbar, laser pointer, settings panel, key help, black screen, speaker view
build.mjs           builds the package (typst/, README and LICENSE copied, web/ minified with esbuild into web/ beside them) and docs/api.pdf (--watch to rebuild on save)
dist/<version>/     the package as built, ready to import; not committed
examples/tutorial.typ  the tutorial deck: the API, page by page, code beside result
docs/api.typ        API reference, generated by tidy from the typst/ modules
tests/fixture.typ   a six-page deck with the cases the invariants need
tests/scale.typ     a two-hundred-page deck: nothing may grow with the page count (show-rule depth, layout passes, regions left unmoved)
tests/cdp.mjs       a Chrome DevTools Protocol driver in one file: no package to install
tests/serve.mjs     a directory over HTTP, for the browser to open a bundle in
tests/invariants.mjs  properties every build must have, whatever the deck says
tests/links.typ     a deck that links from page to page and shows its page numbers
tests/links.mjs     links pressed in the browser (pages, the desk's notes, the speaker view's), page numbers against the PDF's, and the passes they cost
tools/paths.mjs     paths.js under Node against a table of cases
tools/check.mjs     region geometry at four window sizes, pairing chains, clone clean-up, console errors
tools/verify.mjs    PDF ↔ HTML pixel comparison, frozen mid-transition frames
tools/typst-convergence-debug.patch  for a typst checkout: which introspections changed on each pass, which errors it swallowed, stop after pass n
tools/clef.py       derives the tutorial's clef from a font glyph: skeleton, Eulerian trail, offset outline
tools/cetz.mjs      the CeTZ layer against several CeTZ versions, page pair by page pair
tools/cetz.typ      one canvas drawn twice, with states and without: the pages must match, compiled by cetz.mjs
packages/tween/lib.typ      the entry point: everything a document imports comes through it
packages/tween/states.typ   the states themselves, so the layers under compat/ can build on them
packages/tween/waapi.typ    Web Animations from Typst, and how a declaration gets out of a frame
packages/tween/tween.js     the engine: the label grammar, the states, the keyframes each node needs
packages/tween/waapi.js     Web Animations from Typst, and an element run along a path
packages/tween/paths.js     path data: two states whose paths are not the same list of commands, reconciled
packages/tween/compat/cetz.typ    cetz.draw with the states of a drawing on every element
```

`node tests/invariants.mjs` builds the package, compiles the fixture and checks
it. Give it a bundle's directory to check a deck that is already built
(`node tests/invariants.mjs examples/tutorial`); nothing is rebuilt then.
Compiling the fixture needs `typst` on PATH and the local packages above.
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

`tools/` need `playwright` (`paths.mjs` only needs Node); `verify.mjs` and
`cetz.mjs` need `pdftoppm` (poppler) and `compare` (ImageMagick) instead, and
no browser. To inspect a transition, take over `document.startViewTransition`,
`await vit.ready`, then pause and seek every animation from
`document.getAnimations()`. A screenshot on a timer is hundreds of milliseconds
late and makes any transition look like a jump.

## Related work

| Project | Typst → HTML slides | Animation |
| --- | --- | --- |
| [Typstage](https://github.com/Loewe1000/typstage) | pages as inline SVG | Web Animations, glyph-by-glyph shape matching |
| [slipst](https://github.com/Wybxc/slipst) | yes (vertical "slips") | its own CSS/JS sliding |
| [Bifold](https://forum.typst.app/t/bifold-simple-web-presentation-with-typst/9467) | yes (proof of concept) | no transitions |
| [Touying](https://typst.app/universe/package/touying/) / [Polylux](https://github.com/polylux-typ/polylux) | no (PDF) | PDF-side reveal steps |
| [Marp](https://github.com/orgs/marp-team/discussions/168) / [Slidev](https://sli.dev) | no (Markdown) | View Transitions, from Markdown |

MIT.
