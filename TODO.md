# TODO

## Bundle export is experimental

A deck for the browser is a bundle: one compile with `--features bundle,html
-f bundle` writes `manifest.json`, `notes.html`, `index.html`, and one SVG per
frame, each frame a page laid out by Typst itself. Typst 0.15.1 ships bundle
export behind its feature flag
and says its behaviour may change. **When it is stable, drop the flags** from
the commands in the README, the tutorial and the tests (`tests/invariants.mjs`
compiles with them), and check that a frame's document is still one page and
that a position inside it still resolves through the bundle's introspector.

The frames' file names (`frames/<page>.<frame>.svg`) come from the `_filed`
counter in `typst/elements.typ`. If Typst grows a way to name a document by
where it is without counting, it can go.

## What a deck costs Typst

Typst gives a document five layout passes to settle. A deck takes **two**, the
floor for any document that asks a question at all, and vit adds nothing to
what its content costs on its own: see **The introspection budget** in
`docs/introspection.md` for the two facts about Typst's loop that decide this and
the six rules that follow from them. Every construct in the package has been
measured at two, in the browser and on paper, and so has `tests/fixture.typ`;
`examples/tutorial.typ` takes three, which is theorion's proof by itself (its
QED symbol is an inline equation whose presence it reads from a state, and
Typst's HTML export queries every equation on every pass).

`layers` has no case left over: a stack is its layers laid out as copies of
one drawing, stacked at one origin, so nothing is moved on paper and nothing
read is moved anywhere (rule 5 of the budget). Its old offset-and-lift design
had one: a record just under a power of two could come back one bit off and
cost the PDF a pass.

The way there is worth writing down, because the obvious design is wrong. When
positions inside a frame arrived, the first design drew every marked region a
second time, in an `html.frame` of its own beside the page. It cost a pass on
any region whose content reads the introspector — the copy could only be built
from a query, so it first existed on pass two, and read one pass stale from
then on — and it was wrong: a second layout is in the document a second time,
so a counter stepped inside a mark stepped twice, and a numbered heading inside
a mark made the next heading 2 in the browser and 1 on paper. Typst has no way
to lay content out without it being in the document; `measure` is the one
sandbox and it returns a size. So the region is laid out once, by the page, and
the browser moves the ink.

To measure a deck: `typst compile --features bundle,html -f bundle --timings
timings.json deck.typ out`, then count the distinct `iter (n)` spans in
`timings.json`, one per pass (the same for a PDF, compiled without the flags);
a deck's trace can be gigabytes on one line, so read it as a stream. To see
why, `tools/typst-convergence-debug.patch`.

## What the layout's box is

- **A region's box is the layout's, not the ink's.** The old `hoist.js`
  measured `getBBox`, which is the ink without the stroke; the layout's box has
  the ascent and descent of a line in it. Every morph starts and ends on that
  box, so `fit` and `anchor` pin a slightly different corner than they used to,
  and a marked region lands a pixel or two from where it did.
- **A mark is hidden with `veil`, not `hide`.** Whether a region has arrived yet
  is something the deck has to be told, because Typst cannot be asked whether
  content is hidden. `reveal` and `layers` say it; a bare `hide` does not, and
  leaves the page empty while the deck names an empty element that still
  morphs. That is the one way the PDF and the HTML can disagree, and it cannot
  be detected, only documented.

## Waiting on Typst: custom elements

`mark`, `slide`, `anchor`, `tween`, `waapi.animate` and `waapi.track` are
[`elembic`](https://typst.app/universe/package/elembic/) elements, and the host
protocol is an elembic style chain; see **Elements** in `docs/transitions.md` (and `docs/internals.md`).
Elembic is the prototype of the custom elements Typst is to grow, so the day
they land the change is mechanical: `elembic.element.declare` → the native
declaration, `elembic.set_` → `set`, `elembic.show_` → `show`, `elembic.get` → `context element.field`,
`elembic.query` → `query`, `elembic.fields(it)` → `it.field`. Two things go with it:

- **The rule nesting.** An elembic set rule is a show rule, so
  `#show: turning(…)` before page after page nests them and Typst stops at 64
  deep, around twenty. A native `set` nests nothing, and the note on `turning`
  can go.
- **The record's copy of the effect.** `_marks` reads a mark's effect from the
  record its display wrote. `elembic.query(mark)` already answers with the resolved
  fields (the pages' settings are read that way), so the record could be
  geometry only, now or with the switch.

What stays is what custom elements do not carry: the corners, the frame
markers, the labels in the SVG.

## Waiting on browsers: the empty frame during a capture

A view transition captures the old state, runs the update, then captures the
new state. In the frame between the two captures, a captured element is out of
the live rendering and its snapshot is not ready yet. When root is captured
too, that frame is never painted and the screen keeps showing the previous one.
`boxed` leaves root out so that the rail beside the page stays clickable, but
then the rest of the page keeps painting and the deck's box shows as a hole.

`.vit-plate` fills the hole with the page itself: a `<use>` of the drawing the
deck holds, at the deck's size, placed under it (`web/boot.js`,
`web/layout.css`, and `point(plate, current)` in `render()`). It renders nothing
twice and costs nothing to measure, but it only exists to cover one frame of
one browser behaviour.

**It can be removed once browsers stop painting that frame**, that is, once the
box is never empty between the two captures. To check: remove `.vit-plate`,
turn pages at the desk, and watch the page's box for a flash of the desk behind
it (`240` of 255 against the page's `42`, measured on the tutorial).
