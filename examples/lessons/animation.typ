#import "common.typ": *

#{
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
}
