# Input, layout and browser events

[Player internals](internals.md)

**When the toolbar is out.** At the desk and in the overview it is furniture and
stays visible. Over a page being shown it is chrome and should not cover the
slide, so it is out only while somebody is reaching for it or has keyboard focus
in it.

A hidden toolbar must not be hit-testable, or the corner of the page it sits in
would swallow the press that turns the page. Being hoverable and being pressable
are controlled by the same switch, `pointer-events`. So the pointer arrives not
on the toolbar but on `.vit-reach`, a patch of page beneath it. The patch is
fixed to the same corner of the window, so the two cover the same area, and it
is a child of the deck in the document, so a press on it bubbles to the deck
and turns the page like any other. The stylesheet caps the toolbar's width at
the patch's, so the patch always covers it.

The pointer's location is tracked by where it _arrives_: `pointerover` bubbles,
so one listener learns, for every arrival anywhere in the document, whether it
was in that corner. Departures are ignored, because the pointer leaving one
element means arriving on another. The one departure that counts is the pointer
leaving the window. Where nothing can hover (`any-hover: none`) there is no way
to reach for the toolbar, so there it stays out.

While the deck is moving, none of these events are trusted. See below.

**The desk's boundaries.** Two of the desk's sizes are set by the presenter: the
width of the rail, and the height the deck leaves for the notes. The gap between
two parts is a grid track of its own, so the boundary is `.vit-grip`, an element
the pointer can land on rather than a gap between two elements, marked with
three dots and dragged. The browser decides which grip is being dragged: it
hit-tests the grip and hands it the pointer, and the rest of the drag arrives
there. The drag reads how far the pointer has moved, against the size the
element itself reports; the limits come from the stylesheet, in the clamps
around the two properties. A double-click resets to the stylesheet's default
size, and dragged sizes are remembered the same way as the theme and the speed.

The grips are `role="separator"` and not focusable, which in ARIA is a divider
rather than a widget: accurate, but it does not say they can be moved. Making
them movable from the keyboard would need a focusable separator with
`aria-valuenow`, and arrow keys that the deck must then ignore.

**Why the two sizes are registered properties.** `--vit-rail` and `--vit-split`
are declared `inherits: false` and written on the body, which is the element
laid out against them and their only reader. This is for performance. A custom
property that inherits, changed on `<html>`, invalidates the style of every
element in the document, and a Typst deck is enormous: the tutorial has 64,786
elements, mostly the `<use>` elements a page's glyphs are drawn with. Measured
across a 60-step drag of the rail:

|                                                   | wall    | style recalc | layout |
| ------------------------------------------------- | ------- | ------------ | ------ |
| inherited, written on `<html>`                    | 1714 ms | 1014 ms      | 205 ms |
| registered `inherits: false`, written on the body | 700 ms  | 33 ms        | 204 ms |

Chrome has no fast path for a property nothing references, either: writing an
invented `--nobody-reads-this` on the root 60 times costs 1739 ms of style
recalculation on the same document, and Safari 26 spends 13.6 s on the same
thing. Writing a custom property on the root is never cheap.

The two engines favour opposite choices here, which matters before anyone
changes this. The same 60 writes, each followed by a forced layout:

|                                                   | Chrome  | Safari 26   |
| ------------------------------------------------- | ------- | ----------- |
| inherited, written on `<html>`                    | 1014 ms | 188–429 ms  |
| registered `inherits: false`, written on the body | 33 ms   | 935–1051 ms |

Chrome is 30× faster one way and Safari 4× faster the other, so no choice suits
both. This one favours Chrome, and the worst case is about the same either way.
`syntax: "*"` in place of `<length>` changes nothing in Safari, so the cost
there is not type checking. The same cost is why `--vit-box` moved out of the
deck's `ResizeObserver`: it has to be on the root, where the transition
pseudo-elements can inherit it, so it is written once per render instead of
once per frame of a drag. The observer keeps what really depends on resizing:
measuring the paths again.

**What a transition does to the pointer.** While one runs, the captured page is not
hit-tested _at all_. Measured: `elementFromPoint` answers `<html>` everywhere,
including over a plain unnamed element placed above everything else, and an
element's own listeners do not fire. The document still receives every pointer
event, with its **position intact** and its **target set to `<html>`**. So:

| what it needs                                                        | while the deck moves   |
| -------------------------------------------------------------------- | ---------------------- |
| the pointer's position (the laser's dot and its tracer)              | true, and they keep up |
| the pointer's target (the toolbar knowing it is being reached for)   | unknowable             |
| a click or wheel over the stage                                     | routed from the document by cached coordinates |
| a touch starting on a captured element                              | not delivered to that element |

Only what was captured stops responding, which is why `boxed` leaves root out:
at the desk only the page's box is a picture, and the rail beside it responds
throughout except during the capture.

The toolbar therefore keeps its last state while `vit.moving` instead of
reacting to the departure a transition fakes. Measured on the tutorial with a
700 ms page turn and the pointer resting on the toolbar, `pointerleave` fires at
18 ms and `pointerenter` again at 735 ms; if those were trusted, the toolbar
would be hidden for the whole transition. The browser's own hit test some 13 ms
after the move is done corrects the state, including when the pointer really did
leave in the meantime, since it then arrives somewhere else and reports it.

A click or wheel whose target is the document root during a transition is
routed by the stage's cached rectangle. Normal targets keep their own handlers,
so an event is handled once. Cached rectangles exclude links, controls, code,
tables and floating chrome; open dialogs and the black screen keep their modal
guard. The cache follows frame, mode and geometry changes, without measuring
the stage on every wheel event. Mouse, wheel and keyboard navigation all count
from the target already accepted, including while a transition is being
captured. Wheel navigation consumes accumulated distance and keeps its
sub-threshold remainder; a reversal discards the old direction's remainder.
There is no timed cooldown or delayed input queue.

**What the two sides agree on.** The Typst side writes markup and the runtime
reads it; between them is one untyped protocol, so it is documented here and
checked in `tests/invariants.mjs`.

| written by Typst                                                 | read by            | what it says                                                                  |
| ---------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------- |
| `.vit-deck[data-duration,-easing,-theme,-version]`               | runtime            | the deck's pace, its chrome theme, the version in the help                    |
| `.vit-group`                                                     | runtime, CSS       | one page. Its box is what the mode zooms carry                                |
| `.vit-slide[data-transition]`                                    | runtime, CSS       | one frame: the types of the transition into it                                |
| `.vit-page[data-src]`                                            | frames.js          | the frame's drawing, a file of the bundle (`frames/<page>.<frame>.svg`)        |
| `.vit-deck[data-steps]`                                          | runtime            | how many presses every frame takes, in document order, one list for the deck  |
| `.vit-deck[data-plays]`                                          | hoist.js           | how many of tween's pointers every frame takes, in document order, likewise   |
| `.vit-page > svg`                                                | the rail           | the page's drawing (frames.js puts it in); a thumbnail is a `<use>` of it      |
| `.vit-note`                                                      | runtime            | the page's speaker notes, never in the layout                                 |
| `a[href]` in a drawing or a note                                 | runtime            | a link: to a frame of the deck if its file is one (`<page>.<frame>.svg#label`) |
| `.vit-rail > .vit-thumb > .vit-cap`, `.vit-stand`, `.vit-dots i` | runtime, CSS       | one thumbnail: caption, the picture's slot, one dot per position              |
| `.vit-bar [data-act]`                                            | runtime            | a toolbar button, by what it does                                             |
| `.vit-bar [data-icon][data-title]`                               | runtime            | one of a button's two faces, and the words that go with it                    |
| `.vit-settings [data-set]`, `[data-out]`, `[data-value]`         | runtime            | a control, its readout, and a segmented button's value                        |
| `.vit-settings [data-set="trail-mode"] [data-value]`          | chrome             | `fade` or `keep`: the presenter's fading or persistent trail preference       |
| `.vit-settings [data-act="clear-strokes"]`                   | chrome             | clear persistent strokes for the current semantic page                       |
| `.vit-strokes`                                                | chrome, CSS        | an empty SVG for persistent stroke paths, populated during the session       |
| `const vitRegions`                                               | hoist.js           | one row per marked region, by id (`frame label n`): its boxes in the page's units |
| `const vitMarks`                                                 | runtime            | what each key declared: the types of its own transition                       |

| written by the runtime                                             | read by          | what it says                                                                                              |
| ------------------------------------------------------------------ | ---------------- | --------------------------------------------------------------------------------------------------------- |
| `<html data-mode>`                                                 | CSS              | `present`, `desk` or `overview`; the only record of the mode                                              |
| `<html data-theme>`                                                | CSS              | the chrome's light or dark, resolved from `deck(theme:)` and the system                                   |
| `.vit-deck[data-ready]`                                            | CSS              | the scripts have run; before that nothing is shown                                                        |
| `:root{--vit-width,--vit-height}` in `#vit-style` (frames.js)      | CSS              | the stage's proportions, the first drawing's `viewBox`                                                    |
| `vit:frame` on `document` (frames.js)                              | hoist.js, runtime | first insertion of a parsed drawing at `detail.frame`                                          |
| `.vit-page > .vit-mark[data-vit-key][data-vit-at][data-vit-box]` (hoist.js) | runtime, CSS | one marked region: its own element, and the boxes the page drew it in                               |
| `style.viewTransitionName` on `.vit-mark`                          | CSS, the browser | what pairs with what; the element itself is the Typst side's                                              |
| `.vit-stand[data-shows]`                                           | itself           | which frame the thumbnail is pointing at, and its region version                                         |
| `is-near` on `.vit-slide` | CSS | frames prepared for the next page turn |
| `is-active`, `is-here`, `is-reached`, `is-on`, `is-now`, `is-peek` | CSS              | the frame on stage, the page we are on, the toolbar being reached for, a dot passed / current / previewed |

A control the document emits but nothing binds fails silently instead of
throwing, which is why `data-act`, `data-set` and `data-out` are checked against
the runtime's own tables.

**Fidelity.** Typst's SVG export outputs glyph outlines (`<path>`, no
`<text>`), so rendering is Typst's own and independent of installed fonts, and
a frame is the same page on paper and in the browser. The PDF and the browser,
compiled from one source, are compared pixel by pixel by `tools/verify.mjs`;
the remaining difference is anti-aliasing between the two rasterisers.

**When a drawing may move.** One rule, decided in one place: a drawing moves
only while its frame is the one on stage, the deck is showing that frame rather
than a grid of thumbnails, and no transition is in flight. A snapshot is still,
so a playing element would jump when the snapshot is removed. This is a property
of the state, and the count of transitions in flight is part of the state.
Loading pauses off-stage frames once. Later renders update the frame leaving
and the frame arriving; animation enumeration runs only when their play state
changes. Starting a transition pauses the current drawing, and ending the last
transition lets it play again. It used to
be decided in three places: one paused the frames that were not on stage, one
paused the current frame when the mode changed, and the transition played it
again _if it was still the latest_. A transition overtaken by the next one then
left the page it landed on paused for good.

**Where the motion lives.** Element animation is not part of the deck:
`packages/tween` handles N states of one drawing and the browser moving between
them, with no notion of pages. It writes its own label grammar (`tween:name` on
the container, `tween@i` on each state), derives the keyframes, and hands them
to `waapi`, a binding that keeps no registry of its own because
`getAnimations({ subtree: true })` already is one. The deck is a host: it
decides _when_ to step, because a step is one of its positions, and it marks its
animations `vit-step` so it can find them again. Names with a colon are reserved
for the deck's events, which a listener can be attached to; names with a hyphen
are classes, attributes or, here, an animation's `id`.

**Path reconciliation.** Two states are interpolated node by node, and the
browser interpolates two paths only if they are the same list of commands.
Typst's exporter writes the same drawing differently depending on where its
points lie (a leading empty subpath, `h`/`v` for a segment that happens to be
axis-aligned), so tween's `paths.js` reconciles them.

The computed `d` values of the states (a fixed grammar, the browser's own
serialisation) are walked side by side, and a command is rewritten only where
the states differ: `H`/`V` against `L` become `L`, `S`/`T` against `C`/`Q` are
written in full, an empty subpath is dropped where the other side has none, a
line against a curve is written as the equivalent straight curve, and a path
with fewer segments is padded with zero-length segments at the end of its
subpath (they draw nothing), so a polygon grows from its last vertex and a line
extends from its end. Where both states agree, nothing is touched. Coordinates
are copied verbatim, in one pass, linear in the length. To choose where new
vertices come from, draw every state with the same points and stack the spare
ones where they should start (the tutorial's "Designing the states" page).

`tools/paths.mjs` runs it under Node against a table of cases.
