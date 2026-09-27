// A small deck for the invariant suite. Each page covers a case the checks
// need: several frames on one page, steps inside one frame, a key that recurs
// across pages (so the rail holds it many times over), a split, and a page
// with a transition of its own.
//
//   typst compile --root . --features html tests/fixture.typ out.html
// The package as built (`npm run build`), not typst/: only the build has the
// scripts and the stylesheet beside lib.typ.
#import "../dist/0.1.0/lib.typ": *
#import "@local/tween:0.1.0": tween, waapi

#let blue = rgb("#7aa2ff")
#let green = rgb("#8ce99a")
#let amber = rgb("#ff9f45")
#let sq(fill, w: 80pt) = box(width: w, height: 80pt, fill: fill, radius: 6pt)

#show: deck.with(title: "vit fixture", width: 640pt, height: 360pt, duration: 120)

// 1 · one frame, nothing marked: the plain case and the deck's own transition
#slide(title: "Plain", note: [Nothing on this page morphs.])[
  #align(center + horizon, text(40pt)[Plain])
]

// 2 · two frames of one page: navigation walks them, the rail shows one
//     thumbnail with two dots
#slide(title: "Two frames")[
  #place(left + horizon, mark("box", sq(blue)))
][
  #place(left + horizon, mark("box", sq(blue)))
  #place(right + horizon, sq(green))
]

// 3 · the same key once more, so `box` is on three pages at once wherever the
//     rail is up, where its name has to be suppressed
#slide(title: "Same key", note: [`box` crosses from the page before.])[
  #place(right + horizon, mark("box", sq(blue, w: 160pt)))
  #place(left + top, mark("solo", transition: "zoom", sq(amber)))
]

// 4 · steps inside one frame: four states of one drawing
#slide(title: "Steps")[
  #align(center + horizon, tween(..range(4).map(k => sq(green, w: 40pt + 40pt * k))))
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
    ..range(4).map(k => sq(amber, w: 40pt + 30pt * k)),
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

// 9 · layers of one picture, hung from the point the layers share. The point
//     is named with `anchor` in both and sits in the middle of the picture, not
//     at a corner: the second layer grows to the left, so the first has to move
//     for the green box to stay where it is. The first layer draws the green
//     box and the second keeps its space hidden, the way the later stage of a
//     drawing is written with the earlier one's parts still in it: the layer
//     that moves is the one with ink, which is what the ink check needs.
#let pin(body, shown: true) = { anchor("pin", box()); if shown { body } else { hide(body) } }
#slide(title: "Layers")[
  #place(center + horizon, layers("pic", box(pin(sq(green, w: 40pt)))))
][
  #place(center + horizon, layers(
    "pic",
    box(pin(sq(green, w: 40pt))),
    box({ sq(amber, w: 40pt); h(10pt); pin(sq(green, w: 40pt), shown: false) }),
  ))
]

// 10 · several states of one drawing inside a mark, which is what the mark
//      docstring recommends, and a mark that has not arrived yet: `veil` keeps
//      its place and tells the deck not to draw it.
#slide(title: "Marked tween")[
  #place(left + horizon, mark("grow", tween(..range(3).map(k => sq(blue, w: 30pt + 25pt * k)))))
  #place(right + horizon, veil(mark("later", sq(amber, w: 40pt))))
][
  #place(left + horizon, mark("grow", tween(..range(3).map(k => sq(blue, w: 30pt + 25pt * k)))))
  #place(right + horizon, mark("later", sq(amber, w: 40pt)))
]

// 11 · a run of pages that turn one way, set once for the run: the deck
//      writes the settings' rule once, from what the pages resolved to, and
//      every page of the run carries them
#turning((effect: "slide", duration: 90))[
  #slide(title: "Run A")[#place(left + horizon, mark("run", sq(blue)))]
  #slide(title: "Run B")[#place(right + horizon, mark("run", sq(blue)))]
]

// 12 · a field set for a scope, on the element itself: every mark under the
//      rule has the effect, and nothing outside it does
#import "@preview/elembic:1.1.1" as e
#{
  show: e.set_(mark, transition: "zoom")
  slide(title: "Set")[#place(center + horizon, mark("ruled", sq(green)))]
}

// 13 · a mark inside a drawing's states is a node of that drawing, stepped
//      with it, and not an object of its own
#slide(title: "Node")[
  #align(center + horizon, tween(..range(3).map(k => mark("node", sq(amber, w: 40pt + 30pt * k)))))
]

// 14 · a counter stepped inside a mark and read on the next page: the region
//      is laid out once, so paper and browser count the same
#let c = counter("vit-fixture")
#slide(title: "Count")[#place(center + horizon, mark("count", { c.step(); sq(blue, w: 40pt) }))]
#slide(title: "Counted")[
  #context [#metadata(c.get().first())<vit-fixture-count>]
  #align(center + horizon, text(30pt)[after])
]

// 15 · a run inside a run: the inner transition replaces the outer one rather
//      than being mixed with it, and a mark's own transition replaces the one
//      set for its scope. A turn set on the field directly (`e.set_(slide,
//      turn: …)`, which is all `turning` is) has its settings in the
//      stylesheet like any other.
#turning((effect: "slide", duration: 90))[
  #turning((effect: "rise"))[#slide(title: "Inner run")[#place(center + horizon, mark("inner", sq(green)))]]
]
#{
  show: e.set_(slide, turn: (effect: "zoom", duration: 250))
  show: e.set_(mark, transition: (effect: "rise", duration: 400))
  slide(title: "Fields")[
    #place(left + horizon, mark("mixed", transition: (enter: "zoom", leave: "fade"), sq(blue)))
    #place(right + horizon, mark("given", sq(amber)))
  ]
}

// 16 · a box inside a box: a mark inside an animated element, and an animated
//      element inside another, with more after it, so that the two boxes end
//      in different places. Each gets an element of its own, of its own size,
//      and the inner one's is inside the outer one's, which carries it.
#slide(title: "Boxes")[
  #place(left + horizon, waapi.animate(keyframes: ((opacity: 1), (opacity: .6)), duration: 900)[#mark("boxed", sq(blue, w: 40pt))])
  #place(right + horizon, waapi.animate(keyframes: ((opacity: 1), (opacity: .6)), duration: 900)[
    #sq(green, w: 60pt)#waapi.animate(keyframes: ((opacity: 1), (opacity: .6)), duration: 700)[#sq(amber, w: 20pt)]#sq(green, w: 30pt)
  ])
]

// 17 · two drawings that play on one frame, the first inside a mark: its
//      region is moved out of the page, and each drawing still plays with its
//      own options
#slide(title: "Two played")[
  #place(left + horizon, mark("slow", tween(name: "slow", play: (duration: 5000, iterations: none), sq(blue, w: 20pt), sq(blue, w: 60pt))))
  #place(right + horizon, tween(name: "fast", play: (duration: 300, iterations: none), sq(amber, w: 20pt), sq(amber, w: 60pt)))
]

// 18 · settings on one side of a transition, on a page and on a mark: the
//      form the docs give, and the one branch of the rules nothing else writes
#slide(title: "Sides", transition: (enter: (effect: "slide", duration: 200), leave: "fade"))[
  #place(center + horizon, mark("sided", transition: (enter: "rise", leave: (effect: "zoom", zoom: 3)), sq(green)))
]
