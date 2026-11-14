// A deck that links from page to page and shows its page numbers: what
// tests/links.mjs compiles, opens and presses.
//
//   typst compile --root . --features bundle,html -f bundle tests/links.typ out
//
// The package as built (`npm run build`), not typst/: only the build has the
// scripts and the stylesheet beside lib.typ.
#import "../dist/0.1.0/lib.typ": *

#let tile(fill) = box(width: 80pt, height: 80pt, fill: fill, radius: 6pt)

// Every frame says its number, and draws nothing: in the browser each frame is
// a document of its own, which counts its own pages, and the deck numbers it
// as the PDF does, the m-th frame of the n-th page n.m. It says how many pages
// the deck has as well, which its own document cannot.
#set page(footer: context [#metadata(frame-number()) <links-page> #metadata(page-count()) <links-total>])
#show: deck.with(title: "vit links", width: 640pt, height: 360pt, duration: 120)

#slide(title: "Start")[
  #metadata(none) <links-start>
  A page before the links.
]

// From here: to a figure on the next page, a reference to it, to that page's
// second frame, and to a point on this frame, which stays; from the note, a
// link and a reference. A label goes on what a page draws,
// `#metadata(none) <label>` for a bare point: a label written after
// `#slide(…)` names the page call, which a bundle lays out twice (the frames,
// and the player), so it is in the document twice.
#slide(title: "Links", note: [The tile is #link(<links-figure>)[over there], in @links-figure.])[
  #metadata(none) <links-here>
  #link(<links-figure>)[the tile] · @links-figure · #link(<links-later>)[later] · #link(<links-here>)[here]
]

// the second frame links back, and back to the start
#slide(title: "Targets")[
  #place(center + horizon, [#figure(tile(rgb("#7aa2ff")), caption: [A tile]) <links-figure>])
][
  #metadata(none) <links-later>
  #link(<links-here>)[back] · #link(<links-start>)[to the start]
]
