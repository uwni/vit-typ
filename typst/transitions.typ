// What a transition is: the effects and their names, a transition as a pair
// of sides with settings, and the stylesheet the effects and the settings
// become. Nothing here lays anything out; the elements carry what is resolved
// here, and the player writes the rules.

/// Effect names. One is an effect for both sides of a transition; a pair
/// `(enter:, leave:)` names the two sides separately. `"fade"` cross-fades;
/// `"slide"` pushes horizontally (forward, the new page comes in from the
/// right and the old one leaves to the left); `"rise"` pushes vertically (in
/// from the bottom). A page is pushed by the width or height of the screen
/// and is gone when it arrives; a mark is pushed by its own size, so it fades as
/// it travels instead of vanishing beside where it started. `"zoom"` scales
/// about the centre (the new one shrinks
/// into place from three times its size, fading in, the old one grows away,
/// fading out) with the screen as the focal plane: whichever is larger than
/// life is nearer than the focus, and a lens a quarter of the stage wide
/// spreads each of its points over a circle that grows with the
/// magnification, so a stroke thinner than the circle casts only a diluted
/// shadow, and text arrives as a haze that condenses as it lands.
/// `"wipe-left"` / `"wipe-right"` / `"wipe-up"` / `"wipe-down"`
/// reveal, named by the direction the front travels (`wipe-up`
/// sweeps up from the bottom edge: the new page appears, the old one is
/// covered); `"none"` switches at once. Going back always replays in reverse.
///
/// Wherever a transition is given (`deck`, `slide`, `mark`), the dictionary
/// may also carry settings for that one transition, next to the effects:
///
/// ```typ
/// transition: (effect: "zoom", duration: 400, zoom: 6)
/// transition: (enter: "slide", leave: "fade", duration: 250, push: -100%)
/// transition: (enter: (effect: "slide", duration: 200), leave: (effect: "fade", duration: 900))
/// ```
///
/// `effect` names one effect for both sides, `enter` and `leave` the two sides
/// separately; a side may be a name or `(effect: name, …settings)`. Settings
/// beside the effects belong to the whole transition: both sides and, on a
/// paired mark, the group that carries it across. Settings inside a side belong
/// to that side alone and beat the shared ones, because they land on that
/// image. Going back the two sides swap images, so the side that comes in
/// always runs the enter side's settings. `duration` is milliseconds, as in
/// `deck(duration:)`; `easing` is four numbers, as in `deck(easing:)`; the rest
/// are the effects' own knobs: `zoom`, how many times life size the zoom
/// starts at, and `push`, how far slide and rise travel (negative sends them
/// the other way).
///
/// `fit` and `anchor` are for a mark that is a whole assembly. A group
/// interpolates as a box, and each of its two images is drawn into that box,
/// stretched to fill it: right for something that keeps its shape, wrong for
/// something that grows on one side, which smears while the box grows.
/// `fit: "none"` draws both images at their own size instead, and `anchor`
/// (a Typst alignment, or the CSS pair) is the corner they are pinned to, the
/// corner that does not move. That way a diagram keeps what it already had
/// where it had it, while the rest arrives around it.
///
/// A setting is a variable deck.css reads, so the stylesheet defines the names
/// for both halves and a typo is a compile error. The Typst side
/// turns each bundle into one CSS rule and names it after what it holds; the
/// name travels as a view transition type on the page's frames and as a
/// `view-transition-class` on a mark. The presenter's speed keys still divide
/// every duration, whoever wrote it.
/// -> array
#let transitions = ("fade", "slide", "rise", "zoom", "wipe-left", "wipe-right", "wipe-up", "wipe-down", "none")

/// ── a transition is a pair of effects ────────────────────────────────
/// Every effect is four rules by role and direction: the enter effect names
/// the new side forward and the old side back, the leave effect the other two.
/// That is a lot of selectors to keep straight by hand, so they are generated
/// here, next to the list of effect names, and a name cannot be in one and
/// missing from the other.

/// `html` carrying the transition types given, in order.
#let _type(..names) = "html" + names.pos().map(name => ":active-view-transition-type(" + name + ")").join()

/// The same role on a one-sided mark rather than on the page: the mark carries
/// the effect as a class, so the type is only the direction.
#let _enter-mark(effect) = (
  _type("fwd") + "::view-transition-new(.enter-" + effect + ")",
  _type("back") + "::view-transition-old(.enter-" + effect + ")",
)
#let _leave-mark(effect) = (
  _type("fwd") + "::view-transition-old(.leave-" + effect + ")",
  _type("back") + "::view-transition-new(.leave-" + effect + ")",
)

/// The side the pair's enter effect governs: the new side forward, the old side back.
#let _page = ("root", "vit-page")

#let _enter-side(effect) = (
  _page.map(name => (
    _type("fwd", "enter-" + effect) + "::view-transition-new(" + name + ")",
    _type("back", "enter-" + effect) + "::view-transition-old(" + name + ")",
  )).flatten()
    + _enter-mark(effect)
)

/// The side the pair's leave effect governs: the old side forward, the new side back.
#let _leave-side(effect) = (
  _page.map(name => (
    _type("fwd", "leave-" + effect) + "::view-transition-old(" + name + ")",
    _type("back", "leave-" + effect) + "::view-transition-new(" + name + ")",
  )).flatten()
    + _leave-mark(effect)
)

#let _css(selectors, ..declarations) = (
  selectors.join(",\n") + " {\n" + declarations.pos().map(declaration => "  " + declaration + ";\n").join() + "}\n"
)

/// Which way each wipe's front travels, as the clip at the far end: the
/// entering side starts there, the leaving side ends there.
#let _wipes = (
  "wipe-left": ("inset(0 0 0 100%)", "inset(0 100% 0 0)"),
  "wipe-right": ("inset(0 100% 0 0)", "inset(0 0 0 100%)"),
  "wipe-up": ("inset(100% 0 0 0)", "inset(0 0 100% 0)"),
  "wipe-down": ("inset(0 0 100% 0)", "inset(100% 0 0 0)"),
)

/// The whole of the effects, as one stylesheet.
#let _effects = (
  /* ── a transition is a pair of effects ────────────────────────────────
  deck/slide/mark(transition: (enter:, leave:)): how the new side comes in,
  how the old side goes out; a string is the same effect both ways. The
  Typst side writes the pair as the transition's types on every frame
  (data-transition=\"enter-slide leave-fade\") and as a one-sided mark's
  view-transition-class (the runtime adds the side the mark has, vit-only-new
  or vit-only-old); the runtime adds fwd or back. Going back replays the pair in reverse: the new side comes in the
  way the old would have gone out, run backwards, and the old side goes out
  the way the new would have come in. So each effect has one rule per role
  (the enter effect's names the new side forward and the old side back,
  the leave effect's the old side forward and the new side back), and the
  value is the same in both directions: where the entering side starts is
  where the leaving side ends.

  Every side runs one animation, vit-enter from where the variables put it
  to rest, vit-leave from rest to where they put it: --vit-opacity,
  --vit-transform, --vit-clip (with --vit-clip-rest, the clip at rest; when
  unset, nothing is clipped; a clip at rest would cut the ink overflow the
  snapshots carry, so only the wipes set it), --vit-scale-away (the
  magnification away from rest, for the zoom's focus), --vit-timing. A side
  with nothing set holds. A rule that names root sets the variables on
  the root's own image, never on html: the marks' images would inherit
  them. Only an image that exists gets an animation: a one-sided mark's
  new image if it is entering, its old image if it is leaving: WebKit
  styles both images of every named element whether or not they exist, and
  an animation given to one that does not exist is never torn down and
  comes back finished the next time the name is used. */
  ```css
  ::view-transition-new(root),
  ::view-transition-new(vit-page),
  ::view-transition-new(.vit-only-new) {
    animation: vit-enter calc(var(--vit-duration) / var(--vit-speed)) var(--vit-timing, var(--vit-easing)) both;
  }
  ::view-transition-old(root),
  ::view-transition-old(vit-page),
  ::view-transition-old(.vit-only-old) {
    animation: vit-leave calc(var(--vit-duration) / var(--vit-speed)) var(--vit-timing, var(--vit-easing)) both;
  }
  ```.text,

  /* A paired mark morphs: the browser moves its group and cross-fades its two
  images itself (the old fading out under the new fading in), blended with
  plus-lighter, so what stays put never dims (the blending rides on the
  browser's own animation, which an animation of ours would replace). Only
  the pace is ours. */
  ```css
  ::view-transition-old(.vit-mo),
  ::view-transition-new(.vit-mo) {
    animation-timing-function: var(--vit-easing);
  }
  ```.text,

  /* A group interpolates as a box, and each of its two images is drawn into
  that box, stretched to fill it. That is right for a mark that keeps its
  shape and wrong for one that grows on one side: an assembly that gains a
  corner would smear while it grows. fit: "none" draws both images at their
  own size instead, anchored where the transition asks, so what was already
  there stays where it was and only the new part appears. The anchor is the
  corner that does not move. */
  ```css
  ::view-transition-old(.vit-mo),
  ::view-transition-new(.vit-mo),
  ::view-transition-old(.vit-only-old),
  ::view-transition-new(.vit-only-new) {
    object-fit: var(--vit-fit, fill);
    object-position: var(--vit-anchor, 50% 50%);
  }
  ```.text,

  /* opening or closing the overview: the deck fades into the grid while the page zooms */
  ```css
  html:active-view-transition-type(overview)::view-transition-new(root) {
    --vit-opacity: 0;
  }
  ```.text,

  /* fade. For root the old page is held beneath the new one fading in: both
  snapshots are opaque and page-sized, so this is a cross-fade with no dip,
  the same in both directions, and a frame on which both happen to be fully
  visible (the last one, when the animations end a frame before the
  pseudo-elements go) shows the new page, never the old. Paired with
  another entrance the old page fades out for real. */
  _css(_enter-side("fade") + _leave-side("fade"), "--vit-opacity: 0"),
  _css(
    _page.map(name => _type("enter-fade", "leave-fade") + "::view-transition-old(" + name + ")"),
    "--vit-opacity: 1",
  ),

  /* none: at once. The side jumps to its end state on the first frame. */
  _css(_enter-side("none") + _leave-side("none"), "--vit-opacity: 0", "--vit-timing: step-start"),

  /* slide / rise: push, by the width / height of the box. Forward the new one
  comes in from the right / bottom and the old one leaves to the left / top;
  back, the other way round; a transition can set how far with push (a
  negative distance sends them the other way). On a mark they also fade, for
  the reason given where that rule stands. zoom: the new one shrinks into place from
  three times its size, fading in, the old one grows away, fading out, the
  same both ways, with the screen as the focal plane. A side at
  magnification s sits at 1/s of the focal distance, and a lens of aperture
  A images each of its points as a circle of confusion c = A (s − 1) on the
  screen. That is what makes a near thing see-through: a stroke thinner
  than c shades only part of each point's cone of light, so its shadow is
  diluted over the circle, faint in proportion, the way a speck on your
  glasses is not seen at all. The lens is a quarter of the stage wide, so at three
  times life a point spreads over half the stage and the text is a haze
  that condenses as the side lands; a transition can set zoom to start
  nearer or further. The blur is the Gaussian with the
  disc's RMS radius, σ = c/4, and an image's filter is applied in its own
  pixels, before its transform, hence σ/s. --vit-scale is the magnification
  itself, registered so that it interpolates alongside the transform and
  the blur is recomputed from it every frame. */
  _css(_enter-side("slide"), "--vit-transform: translateX(var(--vit-push, 100%))"),
  _css(_leave-side("slide"), "--vit-transform: translateX(calc(-1 * var(--vit-push, 100%)))"),
  _css(_enter-side("rise"), "--vit-transform: translateY(var(--vit-push, 100%))"),
  _css(_leave-side("rise"), "--vit-transform: translateY(calc(-1 * var(--vit-push, 100%)))"),

  /* A page pushed by its own width is off the screen when it gets there, and
  that completes the effect. A mark is pushed by *its* width, so it
  arrives beside where it started, still on the page and still opaque, and
  then the image would suddenly disappear. So on a mark, and only there,
  the push fades. */
  _css(
    ("slide", "rise").map(_enter-mark).flatten() + ("slide", "rise").map(_leave-mark).flatten(),
    "--vit-opacity: 0",
  ),
  _css(
    _enter-side("zoom") + _leave-side("zoom"),
    "--vit-aperture: calc(var(--vit-box, var(--vit-stage)) / 4)",
    "--vit-opacity: 0",
    "--vit-transform: scale(var(--vit-zoom, 3))",
    "--vit-scale-away: var(--vit-zoom, 3)",
    "filter: blur(calc(var(--vit-aperture) / 4 * (var(--vit-scale) - 1) / var(--vit-scale)))",
  ),

  /* wipe-*: reveal, named by the direction the front travels (wipe-up sweeps
  up from the bottom edge): the new one appears from that edge while the old
  one is covered from the same edge, so at every instant the two tile the
  box; back runs the front the other way. */
  _wipes
    .pairs()
    .map(((wipe, ends)) => (
      _css(_enter-side(wipe), "--vit-clip: " + ends.first(), "--vit-clip-rest: inset(0)")
        + _css(_leave-side(wipe), "--vit-clip: " + ends.last(), "--vit-clip-rest: inset(0)")
    ))
    .join(),

  /* Opening/closing the overview is a whole-page zoom: the page interpolates as
  one group, and element-level morphs would tear it apart, so the marks' names
  are overridden first (an author !important beats the inline names the runtime
  wrote on the regions) and they fold back into root to zoom together. */
  ```css
  html:active-view-transition-type(overview) .vit-mark {
    view-transition-name: none !important;
  }
  @property --vit-scale {
    syntax: "<number>";
    inherits: false;
    initial-value: 1;
  }
  @keyframes vit-enter {
    from {
      opacity: var(--vit-opacity, 1);
      transform: var(--vit-transform, none);
      clip-path: var(--vit-clip, none);
      --vit-scale: var(--vit-scale-away, 1);
    }
    to {
      opacity: 1;
      transform: none;
      clip-path: var(--vit-clip-rest, none);
      --vit-scale: 1;
    }
  }
  @keyframes vit-leave {
    from {
      opacity: 1;
      transform: none;
      clip-path: var(--vit-clip-rest, none);
      --vit-scale: 1;
    }
    to {
      opacity: var(--vit-opacity, 1);
      transform: var(--vit-transform, none);
      clip-path: var(--vit-clip, none);
      --vit-scale: var(--vit-scale-away, 1);
    }
  }
  ```.text,
).join()

/// The four numbers of a cubic Bézier, as `deck(easing:)` takes them.
#let _bezier(easing) = assert(
  type(easing) == array and easing.len() == 4 and easing.all(number => type(number) in (int, float)),
  message: "easing must be the four numbers of a cubic Bézier, like (0.32, 0.72, 0, 1)",
)

/// What a transition may set, read out of the stylesheet: the knobs are the
/// `--vit-` variables it reads, so the vocabulary is defined once, where the
/// effects are. `duration` and `easing` govern every effect; `zoom` is how
/// many times life size the zoom starts at, `push` how far slide and rise
/// travel (a negative distance sends them the other way).
/// -> dictionary
#let _knobs = {
  let knobs = (:)
  for match in (read("web/deck.css") + _effects).matches(regex("var\(\s*--vit-([a-z0-9-]+)")) {
    knobs.insert(match.captures.first(), true)
  }
  knobs
}

/// A setting as CSS writes it: a number is a number, and for `duration` the
/// milliseconds `deck(duration:)` counts; four numbers are a cubic Bézier, as
/// in `deck(easing:)`; a string is passed through, which is how a value CSS
/// has a syntax for and Typst has not (`-100%`, `120ms`) is written.
/// -> str
#let _css-value(
  /// -> str
  name,
  /// -> int | float | str | array | color | ratio | length | angle
  value,
) = {
  let kind = type(value)
  if kind == str { value } else if kind == alignment {
    // an anchor is a corner, and CSS writes a corner as two percentages
    let percentages = (
      left: "0%",
      center: "50%",
      right: "100%",
      top: "0%",
      horizon: "50%",
      bottom: "100%",
    )
    percentages.at(repr(value.x), default: "50%") + " " + percentages.at(repr(value.y), default: "50%")
  } else if kind in (int, float) {
    str(value) + if name == "duration" { "ms" }
  } else if kind == array {
    _bezier(value)
    "cubic-bezier(" + value.map(str).join(", ") + ")"
  } else if kind == color { value.to-hex() } else if kind in (ratio, length, angle) { repr(value) } else {
    panic(
      "a transition setting is a number, a string, a colour or the four numbers of a cubic Bézier; "
        + name
        + " is a "
        + str(kind),
    )
  }
}

/// A transition as the pair it is: how the new side enters, how the old side
/// leaves. A string is the same effect both ways; a dictionary
/// `(enter:, leave:)` names them separately (`in` would be the natural key,
/// but it is a keyword); `none` stays `none` (the caller says what that
/// means). Going back replays the pair in reverse.
/// -> none | dictionary
#let _pair(
  /// -> none | str | dictionary
  transition,
) = {
  let knob(name, value) = {
    assert(
      name in _knobs,
      message: "unknown transition setting "
        + repr(name)
        + "; the settings are the variables deck.css reads: "
        + repr(_knobs.keys().sorted()),
    )
    _css-value(name, value)
  }
  /// One side: a name, or a name with settings of its own.
  let side(given) = {
    if type(given) == str {
      assert(given in transitions, message: "a transition effect must be one of " + repr(transitions))
      return (effect: given, settings: (:))
    }
    assert(
      type(given) == dictionary and "effect" in given,
      message: "one side of a transition is an effect name, or (effect: name, …settings)",
    )
    assert(given.effect in transitions, message: "a transition effect must be one of " + repr(transitions))
    (
      effect: given.effect,
      settings: (:)
        + given
          .pairs()
          .filter(((name, value)) => name != "effect")
          .map(((name, value)) => (name, knob(name, value)))
          .to-dict(),
    )
  }
  if transition == none { return none }
  if type(transition) == str { return (enter: side(transition), leave: side(transition), settings: (:)) }
  assert(type(transition) == dictionary, message: "a transition is a name, or a dictionary naming its effects and settings")
  let named = transition.keys().filter(name => name in ("effect", "enter", "leave")).sorted()
  assert(
    named == ("effect",) or named == ("enter", "leave"),
    message: "a transition names its effects as effect: name (the same both ways) or enter: name, leave: name",
  )
  let pair = if named == ("effect",) { (enter: side(transition.effect), leave: side(transition.effect)) } else {
    (enter: side(transition.enter), leave: side(transition.leave))
  }
  let settings = (:)
  for (name, value) in transition {
    if name in ("effect", "enter", "leave") { continue }
    settings.insert(name, knob(name, value))
  }
  pair + (settings: settings)
}

/// The name a bundle of settings goes by: a view transition type on a page's
/// frames, a `view-transition-class` on a mark. It spells the settings out, so
/// the same settings always name the same rule, and names the side it belongs
/// to, because a side's rule is written differently from the whole
/// transition's.
/// -> str
#let _tag(
  /// -> none | str
  role,
  /// -> dictionary
  settings,
) = {
  // in the settings' own order, not the order they were written in: the same
  // settings are the same rule, and two occurrences of a mark that say the same
  // thing agree
  (
    "set-"
      + if role != none { role + "-" }
      + settings.pairs().sorted(key: ((name, _)) => name).map(((name, value)) => name + "-" + value).join("-")
  )
    .replace(regex("[^A-Za-z0-9-]+"), "-")
    .trim("-", at: end)
}

/// The rule a bundle of settings becomes. Without a role it is the whole
/// transition's: on the view-transition tree for independent effect settings,
/// and on the mark's own images if a mark carries the class. Bundles that also
/// affect the live document or depend on its variables stay on `html`. With one
/// it is that side's, and lands where deck.css puts that side's effect (the
/// enter side is the new image forward and the old image back, the leave side
/// the other two), so a side's own settings beat the transition's, being on
/// the image itself. An effect reads its knobs with `var(--vit-knob, default)`,
/// so providing one here is all it takes.
/// -> str
#let _rule(
  /// -> none | str
  role,
  /// -> dictionary
  settings,
) = {
  let tag = _tag(role, settings)
  // Keep context-dependent values and live-document knobs at their original
  // scope, as one bundle: a retained value may depend on another setting.
  let isolated = role == none and settings.pairs().all(((name, value)) => (
    name in ("duration", "easing", "zoom", "push", "fit", "anchor")
      and value.contains(regex("^[A-Za-z0-9 .,%()+*/-]+$"))
      and not value.contains("/*")
      and not value.contains(regex("(?i)(^|[^a-z-])(inherit|initial|unset|revert|revert-layer)([^a-z-]|$)|(var|env|attr)\\s*\\("))
  ))
  let selectors = if role == none {
    (
      "html:active-view-transition-type(" + tag + ")" + if isolated { "::view-transition" } else { "" },
      "::view-transition-group(." + tag + ")",
      "::view-transition-old(." + tag + ")",
      "::view-transition-new(." + tag + ")",
    )
  } else {
    let (forward, back) = if role == "enter" { ("new", "old") } else { ("old", "new") }
    let prefix(direction, side, what) = (
      "html:active-view-transition-type(" + direction + ")" + what + "::view-transition-" + side + "("
    )
    // Two expressions, not one split over two lines: in Typst a line that
    // starts with `+` is a new expression, a unary plus on an array.
    let pages = _page.map(name => (
      prefix("fwd", forward, ":active-view-transition-type(" + tag + ")") + name + ")",
      prefix("back", back, ":active-view-transition-type(" + tag + ")") + name + ")",
    )).flatten()
    let marks = (
      prefix("fwd", forward, "") + "." + tag + ")",
      prefix("back", back, "") + "." + tag + ")",
    )
    pages + marks
  }
  (
    selectors.join(",\n")
      + " {\n"
      + settings.pairs().map(((name, value)) => "  --vit-" + name + ": " + value + ";\n").join()
      + "}\n"
  )
}

/// Every bundle a transition carries, as the words that name its rules: the
/// pair's effects, then the settings of the whole and of each side.
/// -> array
#let _bundles(
  /// -> dictionary
  pair,
) = (
  (if pair.settings.len() > 0 { ((role: none, settings: pair.settings),) } else { () })
    + (if pair.enter.settings.len() > 0 { ((role: "enter", settings: pair.enter.settings),) } else { () })
    + (if pair.leave.settings.len() > 0 { ((role: "leave", settings: pair.leave.settings),) } else { () })
)

/// A transition as the words deck.css keys its rules on: `enter-<effect>
/// leave-<effect>`, then the name of each bundle of settings it carries. These
/// are the types of a page transition, or the classes of a one-sided mark. The runtime
/// adds the direction and nothing else.
/// -> str
#let _types(
  /// -> dictionary
  pair,
) = (
  "enter-"
    + pair.enter.effect
    + " leave-"
    + pair.leave.effect
    + _bundles(pair).map(bundle => " " + _tag(bundle.role, bundle.settings)).join()
)

/// A transition, with every rule its settings need worked out where it is
/// written. The rules themselves are written once, by the player, from a query
/// (`_sheet`), and an error there happens only on the passes that have an
/// answer: Typst would retry it, find it gone on the next pass, and write a
/// deck with nothing in it. Worked out here, a mistake fails on every pass, and
/// so fails the compile.
/// -> none | dictionary
#let _checked(
  /// -> none | dictionary
  pair,
) = {
  if pair != none { for bundle in _bundles(pair) { let _ = _rule(bundle.role, bundle.settings) } }
  pair
}

/// Between frames of one page the layout stays put and changes incrementally,
/// so the page cross-fades (what is the same stays, what was added fades in),
/// and elements enter and leave by their own `mark(transition:)`.
/// -> dictionary
#let _frame = _pair("fade")
