# Writing a deck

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
`#metadata(none) <label>`. See [Limitations](../README.md#limitations) for a label written after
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
parts move (`tween`'s CeTZ layer, `states(play:)`). A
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
has no in-between either. See [Limitations](../README.md#limitations) before using `dash: (phase:)`.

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
