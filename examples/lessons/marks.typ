#import "common.typ": *

#{
  // ── 8. split and merge ─────────────────────────────────────────────
  let cell-box = box(fill: rgb("#2b3a5c"), inset: 12pt, radius: 6pt, text(size: 26pt, weight: 700, fill: bright)[cell])
  let cells(positions) = screen(for position in positions {
    place(dx: position.at(0), dy: position.at(1), mark("cell")[#cell-box])
  })
  slide(
    title: "Split and merge",
    note: [One name pairs one couple, so the runtime clones the shorter side for the length of the transition and takes the clones away afterwards. Any counts work, not only 1 ↔ N.],
    ..(
      ((210pt, 140pt),),
      ((10pt, 20pt), (390pt, 250pt), (200pt, 130pt)),
      ((60pt, 250pt), (350pt, 30pt)),
      ((210pt, 140pt),),
    ).map(positions => lesson(
      "Split and merge",
      [A key that stands once on this frame and three times on the next *splits* into three; three to one *merges*. The counts need not divide.],
      source(```typ
      #let at(x, y) = place(dx: x, dy: y, mark("cell")[#cell])

      #slide(
        at(210pt, 140pt),                     // one
        at(10pt, 20pt) + at(390pt, 250pt) + at(200pt, 130pt),
        at(60pt, 250pt) + at(350pt, 30pt),    // three to two
        at(210pt, 140pt),                     // back to one
      )
      ```),
      cells(positions),
      when: [Names carry an occurrence index (`m-cell-1`, `m-cell-2`), so one key may stand several times.],
    )),
  )

  // ── 9. nesting ─────────────────────────────────────────────────────
  let nest(size, placement) = screen[
    #set align(placement)
    #mark("outer")[#text(size: size, fill: bright)[The quick #mark("inner")[#text(fill: amber)[brown]] fox]]
  ]
  slide(
    title: "Marks nest",
    note: [The inner mark is lifted out of the outer snapshot, as the View Transitions API specifies: two groups, each flying on its own.],
    ..range(1, 3).map(frame => lesson(
      "Marks nest",
      [A mark inside a mark is a group of its own. The outer one carries what is left once the inner ones are lifted out.],
      source(```typ
      #let nest(size, placement) = [
        #set align(placement)
        #mark("outer")[#text(size: size)[
          The quick #mark("inner")[#text(fill: amber)[brown]] fox
        ]]
      ]
      #slide(title: "Nested marks",
        nest(44pt, center + horizon),
        nest(24pt, left + top),
      )
      ```),
      if frame == 1 { nest(44pt, center + horizon) } else { nest(24pt, left + top) },
      when: [Nesting is how one change's result takes part in the next *as a whole* (see `layers`).],
    )),
  )

  // ── 10. mark(transition:) ──────────────────────────────────────────
  let environment(hue, body) = block(
    width: 100%,
    inset: (left: 16pt, rest: 10pt),
    radius: 5pt,
    fill: hue.transparentize(88%),
    stroke: (left: 3pt + hue),
    text(size: 17pt, fill: bright, body),
  )
  slide(
    title: "How a thing enters",
    note: [The environments are theorion's, the boxes are the deck's. Definition wipes down, theorem wipes up, proof wipes in from the right; ← plays each one back, and leaving the page the proof zooms out. A mark with no effect of its own folds into the page and travels with it.],
    ..build(
      mark("def", transition: "wipe-down", environment(blue)[
        #definition(number: "1", title: "Cauchy sequence")[
          A sequence $(a_n)$ is *Cauchy* if for every $epsilon > 0$ there is an $N$
          with $|a_m - a_n| < epsilon$ whenever $m, n > N$.
        ]
      ]),
      [#v(10pt) #mark("thm", transition: "wipe-up", environment(amber)[
          #theorem(number: "2")[A real sequence converges if and only if it is Cauchy.]
        ])],
      [#v(10pt) #mark("proof", transition: (enter: "wipe-left", leave: "zoom"), environment(green)[
          #proof[A Cauchy sequence is bounded, so it has a convergent subsequence, and the Cauchy condition pulls the whole sequence to that limit.]
        ])],
    ).map(environments => lesson(
      "How a thing enters",
      [`mark(transition:)` is *this object's own* entrance and exit. It is used only where the mark is one-sided; a mark that is on both sides morphs regardless.],
      source(```typ
      #let definition = mark("def", transition: "wipe-down",
        environment(blue)[#definition(number: "1")[…]])
      #let cauchy = mark("thm", transition: "wipe-up",
        environment(amber)[#theorem(number: "2")[…]])
      #let cauchy-proof = mark("proof",
        transition: (enter: "wipe-left", leave: "zoom"),
        environment(green)[#proof[…]])

      #slide(..build(definition, cauchy, cauchy-proof))
      ```),
      screen(stack(spacing: 0pt, environments)),
      when: [One object, one effect: any occurrence may give it, and two may not disagree.],
    )),
  )

  // ── 11. the catalogue of effects ───────────────────────────────────
  let effect-row(name, what) = (text(size: 19pt, fill: gold, name), text(size: 18pt, fill: muted, what))
  slide(
    title: "Page transitions",
    transition: "slide",
    note: [This page came in with `slide`: press ← and → to watch it again. These nine names are all the effects; everything else is a setting. Between frames of one page the root always cross-fades and elements enter by `mark(transition:)` instead.],
  )[
    #lesson(
      "Page transitions",
      [`deck(transition:)` is the default for turning to another page; `slide(transition:)` overrides it for one page. A string is the same effect both ways, `(enter:, leave:)` names the sides.],
      source(```typ
      #deck(transition: "fade")[…]     // the default
      #slide(transition: "slide")[…]   // this page only
      #slide(transition: (enter: "wipe-up", leave: "fade"))[…]
      #deck(transition: none)[…]       // no page transitions
      ```),
      screen(grid(
        columns: (auto, 1fr), column-gutter: 18pt, row-gutter: 13pt, align: (top, top),
        ..effect-row(raw("fade"), [cross-fade (the default)]),
        ..effect-row(raw("slide"), [horizontal push; forward, the new page comes from the right]),
        ..effect-row(raw("rise"), [vertical push, in from the bottom]),
        ..effect-row(
          raw("zoom"),
          [the new one shrinks into place from three times life size, out of focus, and lands sharp],
        ),
        ..effect-row(
          stack(spacing: 6pt, raw("wipe-left  wipe-right"), raw("wipe-up  wipe-down")),
          [reveal, named by the direction the front travels],
        ),
        ..effect-row(raw("none"), [that side switches at once, while the transition still runs]),
      )),
      when: [Page effects govern *unmarked* content, and only between pages. `transition: none` turns them off.],
    )
  ]

  // ── 12. settings ───────────────────────────────────────────────────
  let knob(name, what) = (text(size: 19pt, fill: cyan, raw(name)), text(size: 18pt, fill: muted, what))
  slide(
    title: "Settings ride along",
    transition: (effect: "zoom", duration: 900, zoom: 4),
    note: [This page was given `(effect: "zoom", duration: 900, zoom: 4)`, so it comes in slower and from further away than the deck's default. The presenter's speed keys still divide it.],
  )[
    #lesson(
      "Settings ride along",
      [The same dictionary that names the effects carries the settings for *this* transition. Settings beside the effects belong to both sides; settings inside a side belong to that side and beat them.],
      source(```typ
      #slide(transition: (effect: "zoom", duration: 900, zoom: 4))[…]

      #slide(transition: (
        enter: (effect: "slide", duration: 200, push: -100%),
        leave: (effect: "fade", duration: 900),
        easing: (0.4, 0, 0.2, 1),
      ))[…]

      #mark("word", transition: (effect: "rise", duration: 400))[…]
      ```),
      screen(grid(
        columns: (auto, 1fr), column-gutter: 16pt, row-gutter: 11pt, align: (top, top),
        ..knob("duration", "milliseconds, as in deck(duration:)"),
        ..knob("easing", "the four numbers of a cubic Bézier"),
        ..knob("zoom", "how many times life size the zoom starts at"),
        ..knob("push", "how far slide and rise travel; negative goes the other way"),
        ..knob("fit", "\"none\" draws both images at their own size instead of stretching them into the box"),
        ..knob("anchor", "the corner they are pinned to when fit is none"),
      )),
      when: [A setting is a variable `deck.css` reads, so a typo is a compile error. Deck, slide and mark all take the same dictionary.],
    )
  ]

  // ── 13. layers, fit and anchor ─────────────────────────────────────
  let commutative-diagram(body) = {
    set text(size: 22pt, fill: bright)
    diagram(cell-size: 26mm, edge-stroke: 1pt + rgb("#d5d9e2"), node-inset: 7pt, body)
  }
  slide(
    title: "Assemblies: layers",
    note: [When X's layer arrives the square glides over as one picture, because it *is* one picture: its own layer, laid out as the whole diagram with X hidden, so it sits exactly where the whole diagram puts it. While its box grows around it, it is held by the first thing fletcher draws for it, which the deck anchors on its own, and the PDF shows the same diagram.],
    ..reveal(3, (step, at) => lesson(
      "Assemblies: layers",
      [A group interpolates its *box* and cross-fades its two *pictures*. What is inside them is never moved. So what moves has to be one picture.],
      source(```typ
      #layers("pb", draw: parts => commutative-diagram(parts.join()),
        hide: fletcher.hide,
        {                        // the square
          node((1, 0), $B$); node((1, 1), $D$)
          node((0, 0), at(2, mark("pbA", transition: "zoom")[$A$]))
          edge((0, 0), (1, 0), at(2, $p$), "->",
               stroke: at(2, 1pt + grey))
        },
        if step >= 3 {           // X, a layer of its own
          node((-1, -1), mark("pbX", transition: "rise")[$X$])
          edge((-1, -1), (1, 0), "->", bend: 30deg)
        },
      )
      ```),
      screen(align(center + horizon, layers(
        "pb",
        draw: parts => commutative-diagram(parts.join()),
        hide: fletcher.hide,
        {
          node((1, 0), $B$)
          node((1, 1), $D$)
          node((0, 1), $C$)
          edge((1, 0), (1, 1), $f$, "->")
          edge((0, 1), (1, 1), $g$, "->")
          node((0, 0), at(2, mark("pbA", transition: "zoom")[$A$]))
          edge((0, 0), (1, 0), at(2, $p$), "->", stroke: at(2, 1pt + rgb("#d5d9e2")))
          edge((0, 0), (0, 1), at(2, $q$), "->", stroke: at(2, 1pt + rgb("#d5d9e2")))
        },
        if step >= 3 {
          node((-1, -1), mark("pbX", transition: "rise")[$X$])
          edge((-1, -1), (1, 0), "->", bend: 30deg)
          edge((-1, -1), (0, 1), "->", bend: -30deg)
          edge((-1, -1), (0, 0), mark("pbU", transition: "wipe-right")[$exists!$], "-->")
        },
      ))),
      when: [`reveal` keeps a picture from being re-laid-out; `layers` is for what arrives *outside* it. The layers are parts of one drawing; a layer that stays is held by an anchor the deck finds itself.],
    )),
  )
}
