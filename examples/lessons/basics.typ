#import "common.typ": *

#{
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
}
