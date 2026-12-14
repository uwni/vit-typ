// Once published, replace the next line with #import "@preview/vit:0.1.0": *
// The package includes its browser files and can be imported directly.
#import "../../typst/lib.typ": *
// Element animation, stepped or played, comes from tween, not from the deck.
// compat.cetz is its layer for CeTZ: cetz.draw with `over(…)` allowed in place
// of any argument. Once published: #import "@preview/tween:0.1.0": tween, waapi, compat
#import "@local/tween:0.1.0": compat, tween, waapi
#import "@preview/cetz:0.5.2"
#let tweened-cetz = compat.cetz.tweened(cetz)
// Third party packages, unchanged: theorion writes the theorem environments,
// fletcher draws the commutative diagrams. Both have an HTML branch of their own,
// and neither of them takes it here: every frame is a page, laid out by Typst's
// paged layout, so what they draw is a picture, which is what vit can move. `import cosmos.simple: *` brings theorion's environments;
// fletcher is imported by name so its own `marks` never shadows vit' `mark`.
#import "@preview/theorion:0.6.0": *
#import cosmos.simple: *
#import "@preview/fletcher:0.5.8" as fletcher: diagram, edge, node
// komet is a WASM plugin: it does the Fourier transform at compile time
#import "@preview/komet:0.2.0" as komet

// ── palette and page furniture ───────────────────────────────────────
#let muted = rgb("#8992a5")
#let bright = rgb("#f2f4f8")
#let blue = rgb("#7aa2ff")
#let amber = rgb("#ff9f45")
#let green = rgb("#8ce99a")
#let cyan = rgb("#66d9e8")
#let gold = rgb("#ffd166")
#let ink = rgb("#1b2130")

// the heading in every page's corner; one key for the whole deck, so it is the
// same object from the title page on and travels rather than being redrawn
#let head(body) = mark("title")[#text(size: 26pt, weight: 700, fill: bright, body)]

// what you write
#let source(body) = block(
  width: 100%,
  inset: (x: 14pt, y: 12pt),
  radius: 6pt,
  fill: rgb("#f5f7fb"),
  text(size: 15pt, fill: ink, body),
)

// what it does: a small stage, so the example is visibly a deck inside the deck
#let screen-width = 580pt
#let screen-height = 380pt
#let screen(body) = block(
  width: screen-width,
  height: screen-height,
  radius: 8pt,
  fill: rgb("#0c0f15"),
  stroke: 1pt + rgb("#293040"),
  inset: 16pt,
  block(width: 100%, height: 100%, body),
)

// one page of the tutorial: heading, the sentence it teaches, the two columns,
// and the line that says when this is the right tool
#let lesson(title, lead, code, result, when: none) = {
  head(title)
  v(2pt)
  block(width: 100%, height: 46pt, text(size: 19pt, fill: muted, lead))
  grid(
    columns: (1fr, screen-width),
    column-gutter: 26pt,
    align: (horizon, top),
    code,
    stack(
      spacing: 14pt,
      result,
      if when != none { block(width: screen-width, text(size: 16pt, fill: muted, when)) },
    ),
  )
}

#let key(body) = box(
  inset: (x: 5pt, y: 2pt),
  radius: 3pt,
  fill: rgb("#222835"),
  stroke: .5pt + rgb("#39415a"),
  text(size: 17pt, fill: bright, body),
)
