// vit: the tutorial deck. Every page teaches one part of the API: the
// left column is what you write, the right column is what it does, and the
// line under it says when to reach for it and when not to.
//
// One compile per format with (TYPST_PACKAGE_PATH=..) for the tween: the PDF,
// and the deck for the browser, a bundle (index.html and one SVG per frame),
// opened locally or on a static site. The PDF goes beside the page, where its download button
// looks for it.
//
//   typst compile --root . examples/tutorial.typ examples/tutorial/index.pdf
//   typst compile --root . --features bundle,html -f bundle examples/tutorial.typ examples/tutorial
//
// Once published, replace the next line with #import "@preview/vit:0.1.0": *
// The package includes its browser files and can be imported directly.
#import "../typst/lib.typ": *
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

#show: show-theorion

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

#let body = {
  // ── 1. title ───────────────────────────────────────────────────────
  slide(
    title: "vit",
    note: [
      The deck opens on the desk: thumbnails on the left, the page beside them, these notes underneath.
      #key[Enter] presents, #key[Esc] comes back, #key[?] lists every key.

      →: the title shrinks into the corner and stays there for the rest of the deck. One `mark` is one object.
    ],
  )[
    #set align(center + horizon)
    #mark("title")[#text(size: 76pt, weight: 700, fill: bright)[vit]]

    #v(12pt)
    #mark("sub")[#text(size: 26pt, fill: muted)[Typst slides with View Transitions]]

    #v(46pt)
    #text(size: 20pt, fill: muted.darken(15%))[a tutorial · press #key[→]]
  ]

  // ── 2. the smallest deck ───────────────────────────────────────────
  let hello(frame) = screen(if frame == 1 [
    #set align(center + horizon)
    #mark("hi")[#text(size: 52pt, weight: 700, fill: bright)[Hello]]
  ] else [
    #mark("hi")[#text(size: 24pt, weight: 700, fill: bright)[Hello]]
    #v(10pt)
    #text(size: 21pt, fill: muted)[
      The rest of the page arrives around it. Two ordinary Typst
      pages; the only addition is the name on the word that should travel.
    ]
  ])
  let deck-code = source(```typ
  #import "@preview/vit:0.1.0": *

  #deck(title: "My talk")[
    #slide[
      #set align(center + horizon)
      #mark("hi")[#text(size: 52pt)[Hello]]
    ]
    #slide[
      #mark("hi")[#text(size: 24pt)[Hello]]
      The rest of the page arrives around it.
    ]
  ]
  ```)
  slide(
    title: "A deck in ten lines",
    note: [`#show: deck.with(title: "…")` at the top of a file, with the slides below, is the same thing written the other way round. The PDF and the HTML come out of the same source and are compared pixel by pixel by `tools/verify.mjs`.],
    ..range(1, 3).map(frame => {
      lesson(
        "A deck in ten lines",
        [`deck` is the document, `slide` is a page, `mark` names what should travel. Everything else is ordinary Typst.],
        stack(
          spacing: 14pt,
          deck-code,
          source(```sh
          typst compile --root . talk.typ talk/index.pdf
          typst compile --root . --features bundle,html \
            -f bundle talk.typ talk
          ```),
        ),
        hello(frame),
        when: [One source, two compiles: the PDF is the handout, the bundle (a page and one SVG per frame, served over HTTP) is the deck, pixel for pixel.],
      )
    }),
  )

  // ── 3. the three words, and which API each one is ──────────────────
  let card(name, question, api, engine, hue) = block(
    width: 100%,
    height: 400pt,
    inset: 16pt,
    radius: 6pt,
    fill: hue.transparentize(90%),
    stroke: (left: 3pt + hue),
    stack(
      spacing: 12pt,
      text(size: 24pt, weight: 700, fill: bright, name),
      text(size: 19pt, fill: muted, question),
      text(size: 17pt, fill: hue, raw(api)),
      text(size: 17pt, fill: muted.darken(10%), engine),
    ),
  )
  slide(
    title: "One question, three answers",
    note: [Everything in this deck is one of these three. The test is a single sentence, and it decides which API you are looking for.],
    ..reveal(3, (step, at) => [
      #head[One question, three answers]

      #v(4pt)
      #text(size: 21pt, fill: muted)[
        *Did the layout change, or is one object moving?* The answer picks the API.
      ]

      #v(16pt)
      #grid(
        columns: (1fr, 1fr, 1fr),
        column-gutter: 22pt,
        at(1, mark("w-tr", transition: "rise", card(
          "Transition",
          "The layout changed: another page, or the next frame of this one.",
          "slide(..frames)\nmark(\"key\")[…]\ndeck/slide/mark(transition:)",
          "View Transitions: the browser pairs marks by key.",
          blue,
        ))),
        at(2, mark("w-el", transition: "rise", card(
          "Element animation",
          "One object varies with a parameter: the wave at its next phase.",
          "mark(\"key\", state-1, state-2, …)",
          "Web Animations, on the SVG nodes; stepped with → and ←.",
          amber,
        ))),
        at(3, mark("w-co", transition: "rise", card(
          "Continuous animation",
          "Something moving on its own, with nobody pressing anything.",
          "tween(play: …) · waapi.animate",
          "Web Animations, running while the page rests here.",
          green,
        ))),
      )
    ]),
  )

  // ── 4. mark: identity ──────────────────────────────────────────────
  let chip(hue, size) = box(
    fill: hue.transparentize(75%),
    stroke: 2pt + hue,
    inset: (x: size * 0.5, y: size * 0.3),
    radius: 6pt,
    text(size: size, weight: 700, fill: hue)[chip],
  )
  let chips(frame) = screen({
    let placements = ((20pt, 20pt, 22pt, amber), (170pt, 130pt, 34pt, gold), (330pt, 250pt, 26pt, cyan))
    let (x, y, size, hue) = placements.at(frame - 1)
    place(dx: x, dy: y, mark("chip")[#chip(hue, size)])
  })
  slide(
    title: "mark: one name, one object",
    note: [Press → twice: the chip does not disappear and reappear, it goes. Position, size and colour are all interpolated, because the browser is given two boxes with one name. Keys are letters, digits, `_` and `-`; nothing is inferred from what is inside.],
    ..range(1, 4).map(frame => lesson(
      "mark: one name, one object",
      [The same key on two adjacent frames or pages is *one object*. The browser pairs the boxes by name and interpolates position, size and colour.],
      source(```typ
      #slide(
        title: "Chips",
        [#place(dx: 20pt, dy: 20pt,
           mark("chip")[#chip(amber, 22pt)])],
        [#place(dx: 170pt, dy: 130pt,
           mark("chip")[#chip(gold, 34pt)])],
        [#place(dx: 330pt, dy: 250pt,
           mark("chip")[#chip(cyan, 26pt)])],
      )
      ```),
      chips(frame),
      when: [Identity is the key and only the key. Nothing is inferred from the content.],
    )),
  )

  // ── 5. frames and positions ────────────────────────────────────────
  let thumbnail(label, on) = block(
    width: 160pt,
    height: 96pt,
    radius: 5pt,
    fill: if on { blue.transparentize(82%) } else { rgb("#141922") },
    stroke: 1pt + if on { blue } else { rgb("#2a3141") },
    inset: 8pt,
    align(center + horizon, text(size: 19pt, fill: if on { bright } else { muted }, label)),
  )
  slide(
    title: "Frames and positions",
    note: [The counter in the toolbar, the dots in the overview, the progress bar and the speaker view's "next step" all count positions, not pages.],
    ..range(1, 4).map(frame => lesson(
      "Frames and positions",
      [Several bodies in one `slide` are *frames of one page*: one thumbnail, one dot each, #raw("#5." + str(frame)) in the address bar, and one PDF page each.],
      source(```typ
      #let first = [ … ]
      #slide(
        title: "Frames",     // the thumbnail's caption
        note: [what to say], // the desk and the speaker view
        first,
        first + second,
        first + second + third,
      )
      ```),
      screen[
        #set align(center + horizon)
        #stack(
          dir: ltr,
          spacing: 20pt,
          ..range(1, 4).map(position => thumbnail("5." + str(position), position == frame)),
        )
        #v(24pt)
        #text(size: 19pt, fill: muted)[
          A frame and an animation step are the same press, so a page's
          *positions* are its frames and steps in one sequence.
        ]
      ],
      when: [Frames are for "one more line". The page cross-fades and the marks morph: never a page jump.],
    )),
  )

  // ── 6. build ───────────────────────────────────────────────────────
  let item(name, hue, what) = block(
    width: 100%,
    inset: 12pt,
    radius: 5pt,
    fill: hue.transparentize(88%),
    stroke: (left: 3pt + hue),
    text(size: 21pt, fill: bright)[*#name*#h(0.6em)#what],
  )
  slide(
    title: "build: frames that accumulate",
    note: [What stays on the page is written once; the source then reads as what each step adds.],
    ..build(
      item("record", blue, "every marked box, where the layout put it"),
      item("draw", amber, "each one again, in a frame placed by percentage"),
      item("pair", green, "old against new, by name; the browser does this itself"),
    ).map(items => lesson(
      "build: frames that accumulate",
      [`build(first, second, third)` is the three frames `first`, `first + second`, `first + second + third`. Content in, content out, so it builds the body of a drawing just as well.],
      source(```typ
      #slide(title: "How it works", ..build(
        item("record", blue, "every marked box, where the layout…"),
        item("draw", amber, "each one again, in a frame placed…"),
        item("pair", green, "old against new, by name…"),
      ))
      ```),
      screen(stack(spacing: 14pt, items)),
      when: [`build` when the later parts are *meant* to push the layout. When they must not, the next page.],
    )),
  )

  // ── 7. reveal ──────────────────────────────────────────────────────
  let four-cells(at) = {
    let cell(label) = block(
      width: 130pt,
      height: 90pt,
      radius: 5pt,
      fill: blue.transparentize(88%),
      stroke: 1.5pt + blue,
      inset: 8pt,
      align(center + horizon, text(size: 26pt, fill: bright, label)),
    )
    box(width: 390pt, height: 250pt, {
      place(dx: -12pt, dy: -12pt, rect(width: 414pt, height: 274pt, radius: 8pt, stroke: at(3, 1pt + amber)))
      place(dx: 0pt, dy: 0pt, cell[A])
      place(dx: 260pt, dy: 0pt, cell[B])
      place(dx: 0pt, dy: 160pt, cell[C])
      place(dx: 260pt, dy: 160pt, at(2, mark("rv-d", transition: "zoom", cell[D])))
      place(dx: 138pt, dy: 44pt, at(2, line(length: 114pt, stroke: 1.5pt + muted)))
    })
  }
  slide(
    title: "reveal: frames that stay put",
    note: [D arrives and nothing else moves, because D's space was already there. Identical layout on every frame is what lets the marks morph instead of the page reflowing under them. `build` stacks, `reveal` holds still.],
    ..reveal(3, (step, at) => lesson(
      "reveal: frames that stay put",
      [`reveal(count, (step, at) => …)` writes the frames once. `at(from, value)` is `value` from frame `from` on; before that it *keeps its space*, so the layout never moves.],
      source(```typ
      #slide(..reveal(3, (step, at) => box({
        place(dx: 0pt,   dy: 0pt,   cell[A])
        place(dx: 260pt, dy: 0pt,   cell[B])
        place(dx: 0pt,   dy: 160pt, cell[C])
        place(dx: 260pt, dy: 160pt,
          at(2, mark("d", transition: "zoom", cell[D])))
        place(dx: 138pt, dy: 44pt,       // holds its box
          at(2, line(length: 114pt)))
        rect(.., stroke: at(3, 1pt))     // else none
      })))
      ```),
      screen(align(center + horizon, four-cells(at))),
      when: [What has not arrived is `hide`n and holds its box; anything else is `none`, which switches a stroke off.],
    )),
  )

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

  // ── 14. element animation ──────────────────────────────────────────
  let wave = cetz.canvas(length: 1.25cm, {
    import cetz.draw: circle, content, line, rect
    let (states,) = tweened-cetz
    // the box and the axis are the canvas's own, drawn once
    rect((-0.5, -2.1), (8.5, 2.1), stroke: none)
    line((0, 0), (8, 0), stroke: .5pt + blue.darken(40%))
    states(
      ..range(0, 6).map(time => {
        let amplitude = 0.3 + 0.18 * time
        let height(x) = amplitude * calc.sin(1.2 * x - 0.5 * time)
        line(..range(0, 41).map(index => (index * 0.2, height(index * 0.2))), stroke: 1.5pt + blue)
        let x = 1.4 * time
        let hue = color.mix((green, 100% - time * 20%), (amber, time * 20%))
        circle((x, height(x)), radius: .25, stroke: none, fill: hue)
        content((4, -1.7), text(size: 30pt, fill: muted)[t = #time])
      }),
    )
  })
  slide(
    title: "Element animation",
    note: [→ steps through the six states and ← steps back; the page turns only once they are exhausted. Nothing here cross-fades: the curve bends, the ball slides, the colour blends. A transition would only cross-fade the two pictures.],
  )[
    #lesson(
      "Element animation",
      [Several bodies are the states of one drawing: `tween(state-1, state-2, …)`, or `states(…)` inside a canvas, where only what moves is a state. A drawing needs no `mark`: a mark is identity between pages, and this is motion inside one. `→` moves to the next, `←` back along the same path, and the browser interpolates the SVG nodes.],
      source(```typ
      #import "@preview/tween:0.1.0": compat
      #let tweened-cetz = compat.cetz.tweened(cetz)   // once, per file

      #let wave = cetz.canvas({
        import cetz.draw: circle, line, rect, content
        let (states,) = tweened-cetz
        rect((-0.5, -2.1), (8.5, 2.1), stroke: none)  // pin the box
        line((0, 0), (8, 0))                // the axis never moves
        states(..range(0, 6).map(time => {  // …these do
          let amplitude = 0.3 + 0.18 * time
          let height(x) = amplitude * calc.sin(1.2 * x - 0.5 * time)
          line(..range(0, 41).map(index => (index * .2, height(index * .2))))
          circle((1.4 * time, height(1.4 * time)), radius: .25, fill: …)
          content((4, -1.7), [t = #time])
        }))
      })

      #slide[#wave]
      ```),
      screen(align(center + horizon, wave)),
      when: [The states are *one drawing under different parameters*: write it as a function of `time`, feed it a few values.],
    )
  ]

  // ── 15. what interpolates ──────────────────────────────────────────
  let polygons = cetz.canvas(length: 0.9cm, {
    import cetz.draw: content, polygon, rect
    let (states,) = tweened-cetz
    rect((-2.6, -3.1), (2.6, 2.6), stroke: none)
    states(
      ..range(3, 9).map(sides => {
        polygon((0, 0), sides, radius: 2.2, fill: blue.transparentize(78%), stroke: 1.5pt + blue)
        content((0, -2.8), text(size: 26pt, fill: muted)[#sides sides])
      }),
    )
  })
  let walk = ((0, 0), (1.2, 1.4), (2.6, 0.6), (3.4, 2.2), (4.8, 1.0), (6.0, 2.6), (7.2, 1.2))
  let trail = cetz.canvas(length: 0.9cm, {
    import cetz.draw: circle, line, rect
    let (states,) = tweened-cetz
    rect((-0.4, -0.4), (7.6, 3.0), stroke: none)
    states(
      ..range(0, 6).map(leg => {
        line(..walk.slice(0, leg + 2), stroke: 2pt + green)
        // the dot is hollow at first and fills in: fill none against a colour fades
        circle(walk.at(leg + 1), radius: .18, fill: if leg == 0 { none } else { green }, stroke: 1pt + green)
      }),
    )
  })
  let bending = cetz.canvas(length: 0.9cm, {
    import cetz.draw: bezier, line, rect
    let (states,) = tweened-cetz
    rect((-0.3, -1.4), (4.3, 1.4), stroke: none)
    states(
      ..range(0, 3).map(bend => {
        if bend == 0 { line((0, 0), (4, 0), stroke: 2pt + gold) } else {
          bezier((0, 0), (4, 0), (1.3, 0.6 * bend), (2.7, -0.6 * bend), stroke: 2pt + gold)
        }
      }),
    )
  })
  slide(
    title: "What interpolates",
    note: [Nothing here is drawn specially: the polygon gains a side, the line a segment, the dot a fill, the straight line becomes a curve. The runtime rewrites the shorter or simpler path so the two are the same list of commands: `H`/`V` against `L`, `S`/`T` against `C`/`Q`, a line as the straight curve it is, and zero-length segments to make up the count.],
  )[
    #lesson(
      "What interpolates",
      [The states' SVG nodes are compared one by one, and every property that differs is handed to `el.animate()`. Paths that are not the same list of commands are reconciled first.],
      source(```typ
      // each is one canvas, and inside it one states(…)
      states(..range(3, 9).map(sides => polygon((0, 0), sides))) // more sides
      states(..range(0, 6).map(leg => line(..walk.slice(0, leg + 2))))
      states(..range(0, 3).map(bend =>                           // a line
        if bend == 0 { line((0, 0), (4, 0)) }                    // becomes
        else { bezier((0, 0), (4, 0), up(bend), down(bend)) }))  // a curve
      ```),
      screen[
        #place(dx: 10pt, dy: 30pt, polygons)
        #place(dx: 230pt, dy: 14pt, trail)
        #place(dx: 250pt, dy: 190pt, bending)
      ],
      when: [`none` against a colour becomes `transparent`. What has no in-between (text, an arc) cross-fades.],
    )
  ]

  // ── 16. designing the states ───────────────────────────────────────
  let counts = (6, 12, 24, 48, 96)
  let point-count = counts.last()
  let corners(stage, radius) = range(point-count).map(point => {
    let sides = counts.at(stage)
    let theta = 2 * calc.pi * calc.quo(point * sides, point-count) / sides - calc.pi / 2
    (radius * calc.cos(theta), radius * calc.sin(theta))
  })
  let interpolate(from, to, fraction) = (
    from.at(0) + fraction * (to.at(0) - from.at(0)),
    from.at(1) + fraction * (to.at(1) - from.at(1)),
  )
  let fixed(value) = {
    let digits = str(int(calc.round(value * 10000)))
    digits.slice(0, 1) + "." + digits.slice(1)
  }
  let exhaust = cetz.canvas(length: 1.12cm, {
    import cetz.draw: bezier, circle, content, merge-path, rect
    let (states,) = tweened-cetz
    rect((-3.6, -4.6), (3.6, 4.6), stroke: none)
    circle((0, 0), radius: 3, stroke: .6pt + muted)
    states(
      ..range(0, 5).map(stage => {
        let points = corners(stage, 3)
        merge-path(close: true, fill: blue.transparentize(78%), stroke: 1.5pt + blue, {
          for index in range(point-count) {
            let (from, to) = (points.at(index), points.at(calc.rem(index + 1, point-count)))
            bezier(from, to, interpolate(from, to, 1 / 3), interpolate(from, to, 2 / 3))
          }
        })
        content((0, 3.9), text(size: 22pt, fill: muted)[#(
          counts
            .enumerate()
            .map(((position, count)) => text(fill: if position == stage { bright } else { muted })[#count])
            .join[ · ]
        )])
        content((0, -3.9), text(
          size: 22pt,
          fill: bright,
        )[#sym.pi ≈ #fixed(counts.at(stage) * calc.sin(calc.pi / counts.at(stage)))])
      }),
    )
  })
  slide(
    title: "Designing the states",
    note: [Liu Hui's exhaustion, and a lesson in writing states: every state is 96 points, the spare ones stacked on the corners, so a step swings half of every stack forward and the polygon opens like a fan.],
  )[
    #lesson(
      "Designing the states",
      [Two paths interpolate point for point, so *you* choose where the new vertices come from: draw every state with the same points and stack the spare ones where they should start.],
      source(```typ
      #let counts = (6, 12, 24, 48, 96)
      #let point-count = counts.last()  // one budget for all states
      #let corners(stage, radius) = range(point-count).map(point => {
        let sides = counts.at(stage)    // each point on a corner,
        let theta = 2 * calc.pi * calc.quo(point * sides, point-count) / sides
        (radius * calc.cos(theta), radius * calc.sin(theta)) // spares stacked
      })
      // edges drawn as cubics: a zero-length *line* is dropped
      #states(..range(0, 5).map(exhaust))   // inside the canvas
      ```),
      screen(align(center + horizon, exhaust)),
      when: [Same for the labels: all five counts are drawn in every state, π keeps four decimals.],
    )
  ]

  // ── 17. dashes ─────────────────────────────────────────────────────
  let ring-radius = 1.35
  let circumference = 2 * calc.pi * ring-radius // the ring's length, in canvas units
  let ink-length = circumference / 4 // the ink on it
  let ring-unit = 1.25cm // the canvas's unit, as a length on the page
  let frame(closed) = rect(
    width: 190pt,
    height: 142pt,
    radius: 6pt,
    stroke: (
      paint: bright,
      thickness: 2.5pt,
      // the period stays 12pt, so every dash keeps its place and grows
      // forward into its own gap: the gaps close, the pattern does not slide
      dash: (array: (6pt + 6pt * closed, 6pt - 6pt * closed), phase: 0pt),
    ),
  )
  let ring = cetz.canvas(length: ring-unit, {
    import cetz.draw: rect
    let (circle, over) = tweened-cetz
    rect((-1.62, -1.62), (1.62, 1.62), stroke: none)
    circle((0, 0), radius: ring-radius, stroke: 0.8pt + muted.transparentize(55%))
    circle(
      (0, 0),
      radius: ring-radius,
      // an empty dash, a gap up to where the ink starts, the ink, then a gap
      // longer than the path: one run placed anywhere, moved by one number,
      // and that number is the only thing over() varies, so the ring itself is
      // one circle in one canvas from first state to last
      stroke: (
        paint: blue,
        thickness: 3pt,
        dash: (
          array: over(
            ..range(5).map(stage => (
              0pt,
              stage / 4 * (circumference - ink-length) * ring-unit,
              ink-length * ring-unit,
              2 * circumference * ring-unit,
            )),
          ),
          phase: 0pt,
        ),
      ),
    )
  })
  let caption(body) = text(size: 15pt, fill: muted, body)
  // The box is Typst's own rect, so its states are a mark's; the ring is one
  // canvas whose interior moves. Both are on the same frame, and the frame
  // steps everything on it together.
  let inked = grid(
    columns: 2,
    column-gutter: 40pt,
    align: horizon + center,
    // The captions are the same words in every state on purpose: a number
    // that changes changes its glyphs, the states then differ in structure,
    // and the whole mark falls back to a cross-fade.
    stack(spacing: 16pt, tween(..range(5).map(stage => frame(stage / 4))), caption[the gaps close]),
    stack(spacing: 16pt, ring, caption[the ink travels]),
  )
  slide(
    title: "Dashes",
    note: [Both of these are one property. Growing a line from its end needs no dash (pad the states with points and `paths.js` aligns them), but a pattern cannot be written in points at all, and a piece of ink sliding along a path would mean re-listing that path's vertices in every state, which is geometry in motion and judders at the state rate. Here the box and the ring are the same points in every state and only four numbers move.],
  )[
    #lesson(
      "Dashes",
      [`stroke-dasharray` interpolates like any other property. It is worth reaching for when what you want is *not* expressible as points: a pattern, or ink that moves along a path that stays still.],
      source(```typ
      // gaps close: the period stays 12pt, so the dashes grow
      // forward into their own gaps instead of sliding along
      #let frame(closed) = rect(..., stroke: (dash: (
        array: (6pt + 6pt * closed, 6pt - 6pt * closed), phase: 0pt)))

      // ink placed anywhere on the path: an empty dash, a gap
      // up to where it starts, the ink, a gap longer than the
      // path. Never `phase:`: Typst writes it to
      // stroke-dashoffset without flipping the sign, and the
      // PDF and the browser then disagree.
      #let ring = cetz.canvas(length: 1cm, {
        let (circle, over) = tweened-cetz
        circle((0, 0), radius: ring-radius, stroke: (dash: (
          array: over(..range(5).map(stage => (0pt,
            stage / 4 * (circumference - ink-length) * 1cm,
            ink-length * 1cm, 2 * circumference * 1cm))), phase: 0pt)))
      })

      #tween(..range(5).map(stage => frame(stage / 4)))
      #ring
      ```),
      screen(align(center + horizon, inked)),
      when: [Not for a line that simply grows from its end: give the states their points and let `paths.js` pad the shorter one. Reach for a dash when points cannot say it. Every state must carry the attribute (write the solid box as a zero gap, not as no dash), or the states differ in their attributes and the whole node cross-fades instead.],
    )
  ]

  // ── 18. continuous animation: keyframes ────────────────────────────
  let ball(index) = (
    keyframes: (
      (transform: "translateY(0) scale(1, 1)", transformOrigin: "50% 100%", easing: "cubic-bezier(.45, 0, 1, .55)"),
      (transform: "translateY(420%) scale(1, 1)", transformOrigin: "50% 100%", offset: .46, easing: "linear"),
      (transform: "translateY(420%) scale(1.3, .7)", transformOrigin: "50% 100%", offset: .5, easing: "linear"),
      (
        transform: "translateY(420%) scale(1, 1)",
        transformOrigin: "50% 100%",
        offset: .54,
        easing: "cubic-bezier(0, .45, .55, 1)",
      ),
      (transform: "translateY(0) scale(1, 1)", transformOrigin: "50% 100%"),
    ),
    duration: 1500,
    delay: index * 140,
  )
  let hues = (amber, gold, green, cyan, blue)
  slide(
    title: "Continuous animation",
    note: [Five marks, five keyframe animations: piecewise easing plays gravity, a scale squash lands them, a delay staggers them. Each ball says so itself; the page only starts them after the transition and pauses them when it is left.],
  )[
    #lesson(
      "Continuous animation",
      [`waapi.animate` is Web Animations from Typst: keyframes and options as the API takes them, handed to `el.animate()` as they are. There is no DSL of our own and no deck required, so it moves the same figure in a blog post.],
      source(```typ
      #let ball(index) = (
        keyframes: (
          (transform: "translateY(0)",
           easing: "cubic-bezier(.45, 0, 1, .55)"),
          (transform: "translateY(420%) scale(1.3, .7)",
           offset: .5, easing: "linear"),
          (transform: "translateY(0)"),
        ),
        duration: 1500, delay: index * 140,
      )
      #import "@preview/tween:0.1.0": waapi
      #for index in range(5) {
        place(…, waapi.animate(..ball(index))[…])
      }
      ```),
      screen[
        #for index in range(5) {
          place(
            dx: 40pt + index * 100pt,
            dy: 20pt,
            waapi.animate(..ball(index))[#std.circle(radius: 22pt, fill: hues.at(index))],
          )
        }
        #place(dx: 20pt, dy: 240pt, std.line(length: 500pt, stroke: 1pt + muted))
      ],
      when: [`duration`, `delay`, `easing`, `direction`, `iterations`; nothing plays under `prefers-reduced-motion`.],
    )
  ]

  // ── 19. follow ─────────────────────────────────────────────────────
  let lissajous = range(0, 121).map(sample => {
    let theta = sample / 120 * 2 * calc.pi
    (3.1 * calc.sin(2 * theta) + 3.3, 1.5 * calc.sin(3 * theta) + 1.7)
  })
  slide(
    title: "follow: an element along a path",
    note: [The track and the ball are independent of each other; the ball may be placed anywhere, because `offset-path` puts its centre on the track. `orient: true` turns it with the tangent. Neither is a mark: nothing here is about the page.],
  )[
    #lesson(
      "follow: an element along a path",
      [`waapi.track` names a path and `follow:` runs an element's centre along it, on the compositor. It is the one convenience in the binding.],
      source(```typ
      #place(dx: 20pt, dy: 30pt, waapi.track("orbit", cetz.canvas({
        import cetz.draw: line
        line(..lissajous, close: true)
      })))
      #place(dx: 20pt, dy: 30pt, waapi.animate(
        follow: "orbit", duration: 4000,
      )[#std.circle(radius: .3cm)])
      #place(dx: 430pt, dy: 120pt, waapi.animate(
        keyframes: ((transform: "rotate(0)"),
                    (transform: "rotate(1turn)")),
        duration: 6000,
      )[#std.rect(…)])
      ```),
      screen[
        #place(dx: 20pt, dy: 40pt, waapi.track("orbit", cetz.canvas(length: 1cm, {
          import cetz.draw: line
          line(..lissajous, close: true, stroke: 1.5pt + blue)
        })))
        #place(
          dx: 20pt,
          dy: 40pt,
          waapi.animate(follow: "orbit", duration: 4000)[
            #std.circle(radius: .26cm, fill: green)
          ],
        )
        #place(
          dx: 430pt,
          dy: 130pt,
          waapi.animate(
            keyframes: ((transform: "rotate(0)"), (transform: "rotate(1turn)")),
            duration: 6000,
          )[#std.rect(width: 70pt, height: 70pt, radius: 8pt, fill: amber)],
        )
      ],
      when: [Three sources of keyframes: `keyframes` for the mark itself, `follow` for a path, and (next page) the mark's own states.],
    )
  ]

  // ── 20. states played over time ────────────────────────────────────
  // A treble clef, outlined the way a handwriting tutorial draws one. It is not
  // the boundary of the filled glyph, which is four separate curves (the
  // silhouette and the three holes the stroke encloses), but the outline of the
  // *pen*: the
  // stroke's centreline offset to both sides by the local ink width, with a cap
  // at each end. Where the stroke crosses itself the two outlines simply cross,
  // so this is one closed curve by construction, sampled here at 128 points.
  // Being closed, its series is periodic: the turn closes and the loop needs no
  // `alternate`. (tools/clef.py derives it from the glyph.)
  let clef = (
    (-0.0264, -1.1348),
    (-0.1029, -1.1888),
    (-0.0056, -1.2455),
    (0.1104, -1.2291),
    (0.2035, -1.1588),
    (0.2447, -1.0493),
    (0.2419, -0.9314),
    (0.2209, -0.8151),
    (0.1961, -0.6995),
    (0.1721, -0.5837),
    (0.1491, -0.4677),
    (0.1259, -0.3517),
    (0.1027, -0.2358),
    (0.0794, -0.1198),
    (0.0561, -0.0039),
    (0.0328, 0.112),
    (0.0098, 0.228),
    (-0.0153, 0.3435),
    (-0.0397, 0.4592),
    (-0.0631, 0.5751),
    (-0.0865, 0.6911),
    (-0.1019, 0.8082),
    (-0.108, 0.9263),
    (-0.0975, 1.044),
    (-0.0691, 1.1586),
    (-0.0073, 1.2581),
    (0.0996, 1.3),
    (0.2036, 1.2487),
    (0.2611, 1.1474),
    (0.2758, 1.0302),
    (0.274, 0.9121),
    (0.2556, 0.7954),
    (0.2208, 0.6826),
    (0.1585, 0.5824),
    (0.0882, 0.4873),
    (0.0178, 0.3923),
    (-0.0588, 0.3024),
    (-0.1434, 0.2198),
    (-0.2251, 0.1342),
    (-0.295, 0.0391),
    (-0.3488, -0.0661),
    (-0.3727, -0.1813),
    (-0.3672, -0.2992),
    (-0.329, -0.4104),
    (-0.2566, -0.5034),
    (-0.1623, -0.5743),
    (-0.0522, -0.6161),
    (0.0652, -0.6268),
    (0.1794, -0.5987),
    (0.2873, -0.551),
    (0.3627, -0.4616),
    (0.3875, -0.3468),
    (0.3725, -0.2302),
    (0.3077, -0.1328),
    (0.1978, -0.0959),
    (0.0816, -0.0753),
    (-0.0244, -0.1234),
    (-0.0889, -0.2207),
    (-0.0833, -0.3373),
    (-0.0174, -0.4339),
    (-0.0134, -0.475),
    (-0.1073, -0.4044),
    (-0.1644, -0.3019),
    (-0.1766, -0.1852),
    (-0.138, -0.0742),
    (-0.0617, 0.0151),
    (0.0438, 0.0668),
    (0.1607, 0.0636),
    (0.2758, 0.0365),
    (0.3789, -0.0182),
    (0.4413, -0.1177),
    (0.4664, -0.2328),
    (0.4586, -0.3505),
    (0.4253, -0.4636),
    (0.357, -0.5592),
    (0.2568, -0.6202),
    (0.1439, -0.6553),
    (0.0266, -0.6649),
    (-0.0897, -0.6447),
    (-0.1976, -0.5971),
    (-0.2918, -0.526),
    (-0.3688, -0.4366),
    (-0.4224, -0.3315),
    (-0.453, -0.2174),
    (-0.4664, -0.1002),
    (-0.4498, 0.0166),
    (-0.4117, 0.1284),
    (-0.3576, 0.2335),
    (-0.2898, 0.3302),
    (-0.2132, 0.4203),
    (-0.1294, 0.5037),
    (-0.0443, 0.5859),
    (0.0409, 0.6678),
    (0.1227, 0.7529),
    (0.1803, 0.856),
    (0.2141, 0.9689),
    (0.2155, 1.0868),
    (0.1657, 1.1893),
    (0.062, 1.1722),
    (-0.003, 1.074),
    (-0.0403, 0.9621),
    (-0.0518, 0.8446),
    (-0.0447, 0.7266),
    (-0.0237, 0.6103),
    (-0.0015, 0.4941),
    (0.0206, 0.378),
    (0.0467, 0.2627),
    (0.0709, 0.1469),
    (0.0945, 0.031),
    (0.118, -0.0849),
    (0.1414, -0.2008),
    (0.1646, -0.3167),
    (0.1878, -0.4327),
    (0.2117, -0.5485),
    (0.2394, -0.6635),
    (0.2674, -0.7783),
    (0.2898, -0.8944),
    (0.2992, -1.0121),
    (0.2787, -1.128),
    (0.2135, -1.2254),
    (0.1122, -1.2846),
    (-0.0043, -1.3),
    (-0.1175, -1.2693),
    (-0.2013, -1.1876),
    (-0.2299, -1.0751),
    (-0.1948, -0.9657),
    (-0.0837, -0.9435),
    (-0.0039, -1.0236),
  )
  let harmonics = 45 // terms kept: the fastest turns 28 times a turn, under half the state count below
  let drawn-circles = 6 // epicycle circles drawn
  let state-count = 120 // states in one turn
  let sample-count = 360 // pen samples: the curve's own resolution
  let samples-per-piece = calc.quo(sample-count, state-count) // a piece is a little polyline
  let stride = calc.quo(sample-count, state-count) // a whole number: how many samples the pen moves per state
  let tail = 40 // pieces the light reaches back over: a third of the turn
  let pen-radius = 0.035
  // One piece per state: a piece spans exactly
  // what the pen travels between two states, so the piece the pen is crossing
  // can carry its own dash and the browser fills it from 0 to 1 over exactly the
  // keyframe in which the pen crosses it, so the ink ends on the pen at every
  // instant, not only on the states. Pieces shorter than that would be crossed
  // several per keyframe and would fill together, which is a comb, not a pen.
  // How finely a piece is *drawn* is a separate question: it is a polyline of
  // samples-per-piece samples, so the curve is as smooth as sample-count makes it
  // and the corners inside a piece are proper joins.

  // komet's fft is a WASM plugin: complex in, complex out, run at compile time.
  // Its "backward" normalisation puts no factor on the forward transform, so a
  // coefficient is the transform over N; an index past N/2 is a negative frequency.
  let series = {
    let count = clef.len()
    let out = ()
    for (index, bin) in komet.fft(clef).enumerate() {
      let (real, imaginary) = (bin.at(0) / count, bin.at(1) / count)
      out.push((
        frequency: if index * 2 <= count { index } else { index - count },
        real: real,
        imaginary: imaginary,
        radius: calc.sqrt(real * real + imaginary * imaginary),
      ))
    }
    out.sorted(key: term => -term.radius).slice(0, harmonics)
  }
  // the chain at a time: every term turns at its own frequency, and the end of
  // the chain is the pen
  let chain(time) = {
    let (x, y) = (0.0, 0.0)
    let out = ((0.0, 0.0),)
    for term in series {
      let (cosine, sine) = (calc.cos(term.frequency * time), calc.sin(term.frequency * time))
      x += term.real * cosine - term.imaginary * sine
      y += term.real * sine + term.imaginary * cosine
      out.push((x, y))
    }
    out
  }
  let chains = range(state-count).map(stage => chain(2 * calc.pi * stage / state-count))
  let pen = range(sample-count).map(sample => chain(2 * calc.pi * sample / sample-count).last())
  // each piece's own length on the page: the dash that fills it is measured in
  // absolute lengths, and the pieces are not equal: the pen is sampled in the
  // series' time, so it covers more ground on the straight runs
  let clef-unit = 4.20cm // one canvas unit
  let piece-lengths = range(state-count).map(piece => {
    let total = 0.0
    for sample in range(samples-per-piece) {
      let (from-x, from-y) = pen.at(calc.rem(piece * samples-per-piece + sample, sample-count))
      let (to-x, to-y) = pen.at(calc.rem(piece * samples-per-piece + sample + 1, sample-count))
      total += calc.sqrt(calc.pow(to-x - from-x, 2) + calc.pow(to-y - from-y, 2))
    }
    total * clef-unit
  })
  let clef = cetz.canvas(length: 4.20cm, {
    import cetz.draw: circle, line, rect
    let (states,) = tweened-cetz
    // the widest the circles ever reach, over every state: pin it, or the
    // origin moves from state to state
    rect((-0.83, -1.43), (0.83, 1.34), stroke: none)
    states(
      play: (duration: 6000),
      ..range(state-count + 1).map(index => {
        let stage = calc.rem(index, state-count) // the last state is the first: the turn closes
        let links = chains.at(stage)
        for circle-index in range(drawn-circles) {
          circle(
            links.at(circle-index),
            radius: series.at(circle-index).radius,
            stroke: 0.4pt + muted.transparentize(48%),
          )
        }
        line(..links, stroke: 0.5pt + bright.transparentize(30%))
        // The trail. The pieces never move (a piece is the same two points in every
        // state), so there is no geometry to interpolate; what the states move is
        // the light on each piece, and how much of it is inked. Both are numbers the
        // browser interpolates, so both are continuous in time. Gone, not removed:
        // the states of a mark must have the same nodes, so a dead piece stays in
        // the drawing at zero opacity and zero ink.
        for piece in range(state-count) {
          let age = calc.rem(stage - piece + state-count * 4, state-count)
          // ink only where the pen has already been, and only as far back as the
          // tail reaches: the piece ahead of the pen must be empty at the state, or
          // it would empty itself while it brightens and put ink in front of the pen
          let ink = if age >= 1 and age <= tail { 1.0 } else { 0.0 }
          let light = calc.max(0.0, 1 - calc.max(0.0, age - 1) / tail)
          let offset = piece * samples-per-piece
          line(
            ..range(samples-per-piece + 1).map(sample => pen.at(calc.rem(offset + sample, sample-count))),
            stroke: (
              paint: blue.transparentize(100% - 100% * light),
              thickness: (0.3 + 2.2 * light) * 1pt,
              // butt, so that two pieces meeting end to end do not paint the same
              // millimetre twice; with a translucent stroke that would bead at every
              // joint. The turn inside a piece is a proper join, and the turn at a
              // joint is small because the curve is sampled far finer than the pieces.
              cap: "butt",
              join: "round",
              dash: (array: (ink * piece-lengths.at(piece), 4 * piece-lengths.at(piece)), phase: 0pt),
            ),
          )
        }
        // The pen, at the end of the chain.
        circle(pen.at(stride * stage), radius: pen-radius, fill: green, stroke: none)
      }),
    )
  })
  slide(
    title: "States played over time",
    note: [
      A treble clef, outlined the way a handwriting tutorial draws one: the pen's own
      outline, crossing itself wherever the stroke does, so it is a single closed curve.
      Sampled at 128 points and turned into #harmonics rotating vectors by komet's FFT, a WASM
      plugin run at compile time, so the HTML carries only the states it produced. The
      end of the chain is the pen.

      One turn of the series is one period, so the last state *is* the first and the loop
      has no seam to hide: `direction` stays `normal`. The outline is cut into #state-count pieces
      that never move (one per state, so a piece spans exactly what the pen travels
      between two of them), and what the states move is the light on each piece and how
      much of it is inked. Nothing is displaced from one state to the next, so there is no
      geometry for the browser to interpolate; the first version of this page listed the
      trail's strokes relative to the pen, moved 180 vertices every state, and juddered at
      exactly the keyframe rate. The piece the pen is crossing carries its own dash, and
      the browser fills that dash over exactly the keyframe in which the pen crosses it,
      so the ink ends on the pen at every instant and not only on the states. How finely a
      piece is drawn is a separate question: each is a polyline of #samples-per-piece samples of the
      curve, so the outline is smooth and the corners inside a piece are proper joins.
    ],
  )[
    #lesson(
      "States played over time",
      [Give an object an `anim:` with neither `keyframes` nor `follow`, and the *states of the drawings inside it become the keyframes*: stepping turns into playing.],
      source(```typ
      #import "@preview/komet:0.2.0" as komet

      #let series = {            // the largest terms of the DFT
        let count = clef.len()
        let out = ()
        for (index, bin) in komet.fft(clef).enumerate() {
          let (real, imaginary) = (bin.at(0) / count, bin.at(1) / count)
          out.push((
            frequency: if index * 2 <= count { index } else { index - count },
            real: real, imaginary: imaginary,
            radius: calc.sqrt(real * real + imaginary * imaginary)))
        }
        out.sorted(key: term => -term.radius).slice(0, harmonics)
      }
      // epicycles(index) draws the chain at 2π · index / state-count
      // over the outline, whose pieces are lit by how far behind the
      // pen they lie and inked by how much of them the pen has crossed
      #let clef = cetz.canvas({
        let (states,) = tweened-cetz
        rect((-0.83, -1.43), (0.83, 1.34))   // pin the box
        states(play: (duration: 6000),
          ..range(state-count + 1).map(epicycles))
      })
      #clef
      ```),
      screen(align(center + horizon, clef)),
      when: [An object animated this way counts no steps. The states are a sampling rate, and between two of them every number moves at a constant rate: anything turning faster than `state-count / 2` is aliased, and geometry re-listed per state changes velocity at every keyframe. Hence #harmonics vectors, and a trail that is fixed pieces with moving light and moving ink.],
    )
  ]

  // ── 21. waves ──────────────────────────────────────────────────────
  let sea = cetz.canvas(length: 1.15cm, {
    import cetz.draw: circle, content, line, rect
    let (states,) = tweened-cetz
    // the box and the sun do not move, so they are the canvas's own
    rect((-0.2, -2.2), (14.2, 3.2), stroke: none)
    circle((11.8, 2.2), radius: .5, fill: gold, stroke: none)
    states(
      play: (duration: 4000),
      ..range(0, 25).map(stage => {
        let phi = stage / 24 * 2 * calc.pi
        let surface(amplitude, frequency, pace, level) = x => (
          level
            + amplitude * calc.sin(frequency * x + pace * phi)
            + amplitude * .35 * calc.sin(2.3 * frequency * x - 2 * pace * phi)
        )
        let layer(profile, paint) = line(
          ..range(0, 57).map(index => (index * .25, profile(index * .25))),
          (14, -2),
          (0, -2),
          close: true,
          fill: paint,
          stroke: none,
        )
        let front = surface(.35, 1.5, 1, -.1)
        layer(surface(.45, .9, 1, 1.1), rgb("#2b3a5c"))
        layer(surface(.4, 1.2, -1, .5), rgb("#3e5aa8"))
        layer(front, blue)
        let x = 4.5
        let y = front(x)
        let slope = (front(x + .05) - front(x - .05)) / .1
        content((x, y + .25), angle: calc.atan(slope), {
          set text(size: 22pt)
          box(baseline: -7pt, polygon(fill: gold, (0pt, 0pt), (30pt, 0pt), (25pt, 10pt), (5pt, 10pt)))
        })
      }),
    )
  })
  slide(
    title: "A seamless loop",
    note: [Three layers of summed sines, each with its own wavelength and speed, and a boat whose height and heading come from the front layer. The first and last state are equal, so the loop has no seam.],
  )[
    #lesson(
      "A seamless loop",
      [The same mechanism, twenty-five states, and one rule of composition: make the first state and the last state equal and the loop has nowhere to jump.],
      source(```typ
      #let sea = cetz.canvas({
        let (states,) = tweened-cetz
        rect(…)                             // box and sun stay put
        circle((11.8, 2.2), radius: .5, fill: gold)
        states(play: (duration: 4000), ..range(0, 25).map(stage => {
          let phi = stage / 24 * 2 * calc.pi    // 0 … 2π over 25 states
          let surface(amplitude, frequency, pace, level) = x => level
            + amplitude * calc.sin(frequency * x + pace * phi)
            + amplitude * .35 * calc.sin(2.3 * frequency * x - 2 * pace * phi)
          …three layers, then the boat on the front one…
        }))
      })

      #sea
      ```),
      screen(align(center + horizon, sea)),
      when: [`iterations` is infinite by default; animations pause when the frame is left.],
    )
  ]

  // ── 22. CeTZ ───────────────────────────────────────────────────────
  let drawing(radius) = cetz.canvas(length: 1.3cm, {
    import cetz.draw: circle, content, line, rect
    circle((0, 0), radius: radius, fill: amber, stroke: none)
    line((-2, 0), (2, 0), stroke: 2pt + blue)
    rect((-1, -1), (1, 1), stroke: 1.5pt + bright)
    content((0, -1.7), text(size: 24pt, fill: bright)[cetz])
  })
  slide(
    title: "CeTZ",
    note: [One key for the whole canvas: the box interpolates, the picture cross-fades. Elements that must move apart from each other want a canvas and a key each.],
    ..range(1, 3).map(frame => lesson(
      "CeTZ",
      [`cetz.canvas` exports native SVG paths, so a canvas in a `mark` pairs by key exactly as text does, and its nodes are what an element animation interpolates.],
      source(```typ
      // CeTZ has a `mark` of its own (arrow heads), so
      // `import cetz.draw: *` shadows this one by name.
      #import "@preview/cetz:0.5.2"

      #let drawing(radius) = cetz.canvas({
        import cetz.draw: circle, rect, content
        circle((0, 0), radius: radius)   // cetz's circle here;
        rect((-1, -1), (1, 1))           // std.circle for Typst's
        content((0, -1.7), [cetz])
      })
      #slide(title: "CeTZ", [#mark("fig")[#drawing(0.6)]],
                            [#mark("fig")[#drawing(1.2)]])
      ```),
      screen(align(center + horizon, mark("fig")[#drawing(if frame == 1 { 0.6 } else { 1.2 })])),
      when: [The bounding box follows what is drawn: pin it with an invisible `rect(…, stroke: none)`.],
    )),
  )

  // ── 23. Third party packages ────────────────────────────────────
  let duo(reversed) = {
    set text(size: 24pt, fill: bright)
    let arrow(from, to, name) = if reversed { edge(to, from, name, "->") } else { edge(from, to, name, "->") }
    diagram(cell-size: 24mm, edge-stroke: 1pt + rgb("#d5d9e2"), node-inset: 7pt, {
      node((0, 0), $P$)
      node((1, 0), $B$)
      node((0, 1), $C$)
      node((1, 1), $D$)
      arrow((0, 0), (1, 0), $p$)
      arrow((0, 0), (0, 1), $q$)
      arrow((1, 0), (1, 1), $f$)
      arrow((0, 1), (1, 1), $g$)
    })
  }
  slide(
    title: "Third party packages",
    note: [→ turns every arrow round. Both states are the same drawing, so the arrowheads slide along the arrows instead of fading. This is an element animation on someone else's diagram.],
  )[
    #lesson(
      "Third party packages",
      [Every frame is a page, laid out by Typst's *paged* target, so theorion and fletcher take their PDF branch and hand us a picture, which is what a mark can move.],
      source(```typ
      #import "@preview/theorion:0.6.0": *
      #import cosmos.simple: *
      #import "@preview/fletcher:0.5.8" as fletcher: diagram, node, edge

      #let duo(reversed) = diagram({
        let arrow(from, to, name) = if reversed { edge(to, from, name, "->") }
                                    else        { edge(from, to, name, "->") }
        node((0, 0), $P$); node((1, 0), $B$)
        node((0, 1), $C$); node((1, 1), $D$)
        arrow((0, 0), (1, 0), $p$); …
      })
      #slide[#tween(duo(false), duo(true))]
      ```),
      screen(align(center + horizon, tween(duo(false), duo(true)))),
      when: [Mark what the package takes as *content*; its arrows are drawn, so keep the geometry still.],
    )
  ]

  // ── 24. inside a formula ───────────────────────────────────────────
  let square-term = mark.with("sq")
  let right-side = mark.with("rhs")
  let half = mark.with("half", transition: "rise")
  let add = mark.with("add", transition: "rise")
  let equation(body) = align(center + horizon, text(size: 34pt, body))
  slide(
    title: "Inside a formula",
    note: [→ adds $(b/2)^2$ to both sides, then folds the left one up. The two left terms carry one key, so they converge into the square; the one added on the left leaves the way it came. What is left unmarked is the page's: `+` and `=` cross-fade, so a formula whose operators travel wants them marked too.],
    ..(
      equation($ #square-term($x^2$) + #square-term($b x$) = #right-side($c$) $),
      equation($ #square-term($x^2$) + #square-term($b x$) + #half($(b/2)^2$) = #right-side($c$) + #add($(b/2)^2$) $),
      equation($ #square-term($(x + b/2)^2$) = #right-side($c$) + #add($(b/2)^2$) $),
    ).map(formula => lesson(
      "Inside a formula",
      [A mark is content and a formula is made of content, so a term is marked where it stands, passed *as an equation*, not as bare math.],
      source(```typ
      #let square-term = mark.with("sq")
      #let right-side = mark.with("rhs")
      #let half = mark.with("half", transition: "rise")
      #let add = mark.with("add", transition: "rise")

      #slide(title: "Completing the square",
        $ #square-term($x^2$) + #square-term($b x$) = #right-side($c$) $,
        $ #square-term($x^2$) + #square-term($b x$) + #half($(b/2)^2$)
            = #right-side($c$) + #add($(b/2)^2$) $,
        $ #square-term($(x + b/2)^2$) = #right-side($c$) + #add($(b/2)^2$) $,
      )
      ```),
      screen(formula),
      when: [A box lays content out as markup, which would set `b x` upright; as an equation it is untouched.],
    )),
  )

  // ── 25. the deck ───────────────────────────────────────────────────
  let option(name, what) = (text(size: 17pt, fill: gold, raw(name)), text(size: 16pt, fill: muted, what))
  slide(
    title: "The deck",
    note: [Everything the player needs is decided here, on the Typst side: the runtime reads these and decides nothing of its own.],
  )[
    #lesson(
      "The deck",
      [`deck` is the document. Its arguments are the only global settings there are, and the PDF and the HTML both read them.],
      source(```typ
      #deck(
        title: "My talk",
        width: 1280pt, height: 720pt,
        pdf: auto,                  // the .pdf beside the .html
        duration: 700,              // milliseconds
        easing: (0.32, 0.72, 0, 1),
        transition: "fade",
        theme: auto,                // player chrome only
        fill: rgb("#111318"),
        font: ("DejaVu Sans", "Noto Sans CJK SC"),
        body,
      )

      #slide(title: "…", note: [speaker notes], …frames)
      ```),
      screen(grid(
        columns: (auto, 1fr), column-gutter: 14pt, row-gutter: 9pt, align: (top, top),
        ..option("title", "document title"),
        ..option("width / height", "layout size; the PDF page and the player's aspect ratio"),
        ..option("pdf", "the toolbar's download link; none removes the button"),
        ..option("duration", "default transition duration, in milliseconds"),
        ..option("easing", "the four numbers of a cubic Bézier"),
        ..option("transition", "default page-to-page effect"),
        ..option("theme", "light or dark player chrome"),
        ..option("fill", "layout background, painted the same in both formats"),
        ..option("font", "font stack, glyph-by-glyph fallback"),
        ..option("slide(title:)", "thumbnail caption; never in the layout"),
        ..option("slide(note:)", "speaker notes; HTML only"),
      )),
      when: [`title` and `note` are content, not just strings: paragraphs, lists and emphasis all render in the notes.],
    )
  ]

  // ── 26. presenting ─────────────────────────────────────────────────
  let key-row(keys, what) = (key(keys), text(size: 16pt, fill: muted, what))
  slide(
    title: "Presenting",
    note: [The deck opens on the desk, not in the show. Press #key[?] at any time for this table; #key[s] opens the speaker view, which you can drag to another screen.],
  )[
    #lesson(
      "Presenting",
      [The player is part of the deck: no server, no build step. Open the HTML file and it is a presentation.],
      source(```js
      window.vit
      // { go, next, prev, index, total,
      //   step, steps, speed, mode, deck }
      // step, speed and mode are writable;
      // mode is "desk" | "present" | "overview"

      const deck = document.querySelector('.vit-deck')
      // the deck is at the new position, and then
      // it has finished moving, one for one;
      // event.detail is { index, step } for both
      deck.addEventListener('vit:move-here', on)
      deck.addEventListener('vit:move-done', on)
      ```),
      screen(grid(
        columns: (auto, 1fr), column-gutter: 14pt, row-gutter: 6pt, align: (top, horizon),
        ..key-row[→ ↓ Space][next position: next step, next frame, next page],
        ..key-row[← ↑ ⌫][previous position],
        ..key-row[Home End][first / last page],
        ..key-row[1–9][jump to a page],
        ..key-row[Esc / Enter][desk ⇄ presenting],
        ..key-row[o / a][overview; a dot per position, hover to peek],
        ..key-row[l][laser pointer],
        ..key-row[b / .][black screen],
        ..key-row[− = 0][slower / faster / reset, kept in localStorage],
        ..key-row[s][speaker view: next page, notes, timer],
        ..key-row[f][full screen],
        ..key-row[?][this table],
      )),
      when: [The desk is what opens; its preview is a copy of this HTML at a hash, so it plays the real thing.],
    )
  ]

  // ── 27. choosing ───────────────────────────────────────────────────
  let pick(question, answer, hue) = (
    block(
      width: 100%,
      inset: (x: 10pt, y: 7pt),
      radius: 5pt,
      fill: hue.transparentize(90%),
      stroke: (left: 3pt + hue),
      text(size: 16pt, fill: bright, question),
    ),
    text(size: 15pt, fill: muted, answer),
  )
  slide(
    title: "Choosing",
    note: [The map: which question sends you to which call. Out of reach: a marked region is drawn over the page rather than in it, overflow is clipped silently, a view transition is a bitmap halfway through a large size change, and glyph-level morphing between two different pieces of text is not attempted.],
  )[
    #lesson(
      "Choosing",
      [Nine calls, and the question each of them answers. When two would do, the one that keeps the layout still is the one that morphs.],
      source(```typ
      mark("key")[…]                      // this thing is that thing
      tween(state-1, state-2, …)          // one drawing, N parameters
      mark(transition: …)                 // how this thing enters
      slide(first, second, third)         // frames, written out
      build(first, second, third)         // frames that accumulate
      reveal(count, (step, at) => …)      // frames that stay put
      layers(key, first, second, draw: …) // an assembly that grows
      mark(key, anim: …)                  // it moves on its own
      deck(transition:, duration:, …)     // how pages turn
      ```),
      screen(grid(
        columns: (300pt, 1fr), column-gutter: 14pt, row-gutter: 9pt, align: (top, horizon),
        ..pick("Something is in two places?", [`mark`, one key], blue),
        ..pick("A page grows a line at a time?", [`build`: the later parts push the layout], green),
        ..pick("Parts arrive but nothing may shift?", [`reveal`: what is to come holds its space], cyan),
        ..pick("A drawing gains something outside itself?", [`layers`: what was there glides as one picture], gold),
        ..pick("A curve must bend, a pose must change?", [`tween`: a transition only cross-fades], amber),
        ..pick("It must move with nobody pressing?", [`tween(play:)`, `waapi.animate`], rgb("#e599f7")),
      )),
      when: [Out of reach: z-order, silently clipped overflow, a bitmap halfway through a big size change.],
    )
  ]
}

#deck(title: "vit: a tutorial", remote: true, body)
