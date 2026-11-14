// A small deck for the invariant suite. Each page covers a case the checks
// need: several frames on one page, steps inside one frame, a key that recurs
// across pages (so the rail holds it many times over), a split, and a page
// with a transition of its own.
//
//   typst compile --root . --features bundle,html -f bundle tests/fixture.typ out
// The package as built (`npm run build`), not typst/: only the build has the
// scripts and the stylesheet beside lib.typ.
#import "../dist/0.1.0/lib.typ": *
#import "@local/tween:0.1.0": tween, waapi

#let blue = rgb("#7aa2ff")
#let green = rgb("#8ce99a")
#let amber = rgb("#ff9f45")
#let tile(fill, width: 80pt) = box(width: width, height: 80pt, fill: fill, radius: 6pt)

#show: deck.with(title: "vit fixture", width: 640pt, height: 360pt, duration: 120)

// 1 · one frame, nothing marked: the plain case and the deck's own transition
#slide(title: "Plain", note: [Nothing on this page morphs.])[
  #align(center + horizon, text(40pt)[Plain])
]

// 2 · two frames of one page: navigation walks them, the rail shows one
//     thumbnail with two dots
#slide(title: "Two frames")[
  #place(left + horizon, mark("box", tile(blue)))
][
  #place(left + horizon, mark("box", tile(blue)))
  #place(right + horizon, tile(green))
]

// 3 · the same key once more, so `box` is on three pages at once wherever the
//     rail is up, where its name has to be suppressed
#slide(title: "Same key", note: [`box` crosses from the page before.])[
  #place(right + horizon, mark("box", tile(blue, width: 160pt)))
  #place(left + top, mark("solo", transition: "zoom", tile(amber)))
]

// 4 · steps inside one frame: four states of one drawing
#slide(title: "Steps")[
  #align(center + horizon, tween(..range(4).map(stage => tile(green, width: 40pt + 40pt * stage))))
]

// 5 · a transition of this page's own, and the one dot the next page splits
#slide(title: "Own transition", transition: (effect: "slide", duration: 90))[
  #place(center + horizon, mark("dot", circle(radius: 24pt, fill: amber)))
]

// 6 · the split: one dot on the page before, three here
#slide(title: "Split", note: [One becomes three.])[
  #place(left + horizon, mark("dot", circle(radius: 16pt, fill: amber)))
  #place(center + horizon, mark("dot", circle(radius: 16pt, fill: amber)))
  #place(right + horizon, mark("dot", circle(radius: 16pt, fill: amber)))
]

// 7 · a drawing that plays itself: not stepped, and it must run only while
//     its page is on stage
#slide(title: "Played")[
  #align(center + horizon, tween(
    play: (duration: 800, iterations: none),
    ..range(4).map(stage => tile(amber, width: 40pt + 30pt * stage)),
  ))
]

// 8 · an element running along a path: the path is measured in pixels against
//     the frame's own box, so it is only right once the frame is on screen
#slide(title: "Follow")[
  #place(dx: 120pt, dy: 60pt, waapi.track("orbit", polygon(
    stroke: 1.5pt + blue,
    (0pt, 0pt), (160pt, 0pt), (160pt, 90pt), (0pt, 90pt),
  )))
  #place(dx: 120pt, dy: 60pt, waapi.animate(follow: "orbit", duration: 3000)[
    #circle(radius: 8pt, fill: green)
  ])
]

// 9 · layers of one drawing: a green box, then an amber one arriving on its
//     left. Each layer is the whole drawing with the other hidden, so on the
//     second frame the two are one layout stacked at one origin, and the green
//     layer, whose box grew to the left around it, glides held by the anchor
//     `layers` put at its start rather than stretched. Nothing is named.
#let pair(parts) = box({
  let second = parts.at(1, default: none)
  if second != none { second; h(10pt) }
  parts.at(0)
})
#slide(title: "Layers")[
  #place(center + horizon, layers("pic", draw: pair, tile(green, width: 40pt)))
][
  #place(center + horizon, layers("pic", draw: pair, tile(green, width: 40pt), tile(amber, width: 40pt)))
]

// 10 · several states of one drawing inside a mark, which is what the mark
//      docstring recommends, and a mark that has not arrived yet: `veil` keeps
//      its place and tells the deck not to draw it.
#slide(title: "Marked tween")[
  #place(left + horizon, mark("grow", tween(..range(3).map(stage => tile(blue, width: 30pt + 25pt * stage)))))
  #place(right + horizon, veil(mark("later", tile(amber, width: 40pt))))
][
  #place(left + horizon, mark("grow", tween(..range(3).map(stage => tile(blue, width: 30pt + 25pt * stage)))))
  #place(right + horizon, mark("later", tile(amber, width: 40pt)))
]

// 11 · a run of pages that turn one way, set once for the run: the deck
//      writes the settings' rule once, from what the pages resolved to, and
//      every page of the run carries them
#turning((effect: "slide", duration: 90))[
  #slide(title: "Run A")[#place(left + horizon, mark("run", tile(blue)))]
  #slide(title: "Run B")[#place(right + horizon, mark("run", tile(blue)))]
]

// 12 · a field set for a scope, on the element itself: every mark under the
//      rule has the effect, and nothing outside it does
#import "@preview/elembic:1.1.1" as elembic
#{
  show: elembic.set_(mark, transition: "zoom")
  slide(title: "Set")[#place(center + horizon, mark("ruled", tile(green)))]
}

// 13 · a mark inside a drawing's states is a node of that drawing, stepped
//      with it, and not an object of its own
#slide(title: "Node")[
  #align(center + horizon, tween(..range(3).map(stage => mark("node", tile(amber, width: 40pt + 30pt * stage)))))
]

// 14 · a counter stepped inside a mark and read on the next page: the region
//      is laid out once, so paper and browser count the same
#let fixture-count = counter("vit-fixture")
#slide(title: "Count")[#place(center + horizon, mark("count", { fixture-count.step(); tile(blue, width: 40pt) }))]
#slide(title: "Counted")[
  #context [#metadata(fixture-count.get().first())<vit-fixture-count>]
  #align(center + horizon, text(30pt)[after])
]

// 15 · a run inside a run: the inner transition replaces the outer one rather
//      than being mixed with it, and a mark's own transition replaces the one
//      set for its scope. A turn set on the field directly (`elembic.set_(slide,
//      turn: …)`, which is all `turning` is) has its settings in the
//      stylesheet like any other.
#turning((effect: "slide", duration: 90))[
  #turning((effect: "rise"))[#slide(title: "Inner run")[#place(center + horizon, mark("inner", tile(green)))]]
]
#{
  show: elembic.set_(slide, turn: (effect: "zoom", duration: 250))
  show: elembic.set_(mark, transition: (effect: "rise", duration: 400))
  slide(title: "Fields")[
    #place(left + horizon, mark("mixed", transition: (enter: "zoom", leave: "fade"), tile(blue)))
    #place(right + horizon, mark("given", tile(amber)))
  ]
}

// 16 · a box inside a box: a mark inside an animated element, and an animated
//      element inside another, with more after it, so that the two boxes end
//      in different places. Each gets an element of its own, of its own size,
//      and the inner one's is inside the outer one's, which carries it.
#slide(title: "Boxes")[
  #place(left + horizon, waapi.animate(keyframes: ((opacity: 1), (opacity: .6)), duration: 900)[#mark("boxed", tile(blue, width: 40pt))])
  #place(right + horizon, waapi.animate(keyframes: ((opacity: 1), (opacity: .6)), duration: 900)[
    #tile(green, width: 60pt)#waapi.animate(keyframes: ((opacity: 1), (opacity: .6)), duration: 700)[#tile(amber, width: 20pt)]#tile(green, width: 30pt)
  ])
]

// 17 · two drawings that play on one frame, the first inside a mark: its
//      region is moved out of the page, and each drawing still plays with its
//      own options
#slide(title: "Two played")[
  #place(left + horizon, mark("slow", tween(name: "slow", play: (duration: 5000, iterations: none), tile(blue, width: 20pt), tile(blue, width: 60pt))))
  #place(right + horizon, tween(name: "fast", play: (duration: 300, iterations: none), tile(amber, width: 20pt), tile(amber, width: 60pt)))
]

// 18 · settings on one side of a transition, on a page and on a mark: the
//      form the docs give, and the one branch of the rules nothing else writes
#slide(title: "Sides", transition: (enter: (effect: "slide", duration: 200), leave: "fade"))[
  #place(center + horizon, mark("sided", transition: (enter: "rise", leave: (effect: "zoom", zoom: 3)), tile(green)))
]

// 19 · a layer that arrives behind the one already there: the blue box is the
//      first layer and arrives on the second frame, so the green one, the last
//      layer on both frames, is the one whose box grows around it. It glides
//      held by its own anchor all the same: which layer is last says nothing
//      about which one stays.
#let row(parts) = box(parts.filter(part => part != none).join(h(10pt)))
#slide(title: "Layers behind")[
  #place(center + horizon, layers("behind", draw: row, none, tile(green, width: 40pt)))
][
  #place(center + horizon, layers("behind", draw: row, tile(blue, width: 40pt), tile(green, width: 40pt)))
]

// 20 · what differs between the browser and paper (`medium`): every frame of
//      the bundle, and the notes around it, take the browser's side, the PDF
//      the paper's. A field the deck sets for every frame at once, read as a
//      style: it costs no pass. And how many pages the deck has (`page-count`),
//      counted as the pages are laid out, not read off a page: the same on a
//      frame, in the notes and on paper, at no cost of a pass either. Nothing
//      here is drawn
#let side = medium(browser: [#metadata("browser") <vit-fixture-medium>], paper: [#metadata("paper") <vit-fixture-medium>])
#let total = context [#metadata(page-count()) <vit-fixture-pages>]
#slide(title: "Medium", note: [Read here as well: #side #total])[#side #total]

// 21 · a picture passed through: a file of the bundle beside the frames,
//      written once for the two frames that show it, and put into each
//      drawing where it stands, which holds only its box; the page after it
//      embeds the same picture as an `image`, where the browser shows it in
//      the same place at the same size. It defines a clip and a tile and
//      refers to them, as most pictures do.
#let picture = read("passthrough.svg", encoding: none)
#slide(title: "Passed through")[
  #place(left + horizon, passthrough("fixture-picture.svg", picture))
][
  #place(left + horizon, passthrough("fixture-picture.svg", picture))
  #place(right + horizon, tile(green))
]
#slide(title: "Embedded")[#place(left + horizon, image(picture, format: "svg"))]
