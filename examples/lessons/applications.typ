#import "common.typ": *

#{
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
