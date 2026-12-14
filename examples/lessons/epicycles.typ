#import "common.typ": *

#{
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
}
