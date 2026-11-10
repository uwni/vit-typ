/// vit: lay out whole pages in Typst, `mark` what should morph, and let the
/// browser do the rest.
///
/// The identity channel is a *name*: the page records what it marked and where
/// the layout put it, and the deck draws each region again in a frame of its
/// own, on an element carrying `data-vit-key`. That element is the boundary,
/// and it is a CSS box, which is what the browser needs to morph it.
///
/// There are three kinds of motion. A *transition* is a change of layout state (page to page,
/// frame to frame) and runs on the View Transitions API. An *element animation*
/// is one object varying with a parameter (`mark` with several states, stepped
/// with `→`) and runs on Web Animations. A *continuous animation* is an object
/// moving on its own, without keys. Both of those are `tween`'s and are
/// imported from it; vit itself handles the first. To tell them apart, ask
/// whether the layout changed or one object is moving. Design trade-offs and
/// browser pitfalls are in the README.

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
// Once tween is published, replace the next line with #import "@preview/tween:0.1.0" as _tween
#import "@preview/elembic:1.1.1" as _elembic
#import "@local/tween:0.1.0" as _tween

// The player's own markup: everything the reader sees that is not the deck.
#import "chrome/bar.typ": bar as _bar, reach as _reach
#import "chrome/desk.typ": grip as _grip, notes as _notes, pane as _pane, rail as _rail
#import "chrome/help.typ": help as _help
#import "chrome/laser.typ": laser as _laser
#import "chrome/settings.typ": settings as _settings
#import "chrome/speaker.typ": speaker as _speaker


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

/// The package's version, read from the manifest so there is one place to bump
/// it. Not named `version`: that is a Typst built-in, and `import: *` would
/// shadow it.
/// -> str
#let version = version(toml("typst.toml").package.version.split(".").map(int))



/// A transition as the pair it is: how the new side enters, how the old side
/// leaves. A string is the same effect both ways; a dictionary
/// `(enter:, leave:)` names them separately (`in` would be the natural key,
/// but it is a keyword); `none` stays `none` (the caller says what that
/// means). Going back replays the pair in reverse.
/// -> none | dictionary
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

/// One frame of a page, as the deck lays it out: one picture. On paper it is a
/// page of its own. In the browser the deck's show rule (`player`) draws it: the
/// `html.frame`, from the deck's own size, and the elements its regions are
/// moved into. The frame's marker goes first either way: a record belongs to
/// the frame whose marker it falls after, and nothing is counted.
///
/// Private: a frame exists only as part of a `slide`, which is what the
/// runtime and the step counts walk. One written on its own would be a frame
/// no page owns.
#let _stage = _elembic.element.declare(
  "stage",
  prefix: "@preview/vit,v0.1.0",
  doc: "One frame of a page.",
  count: none,
  fields: (
    _elembic.field("body", content, required: true),
  ),
  display: it => {
    [#metadata(none)<vit-frame>]
    block(width: 100%, height: 100%, it.body)
    pagebreak(weak: true)
  },
)

/// One page. On the HTML side a whole-page `html.frame` (hence pixel-identical
/// to the PDF); on the PDF side a page.
///
/// Several bodies are *frames of the same page*: navigation walks them one by
/// one, the overview merges them into one thumbnail with dots for the
/// positions. Frames still transition with View Transitions, so "the second
/// frame has one more line" is an element-level interpolation, not a page
/// jump.
///
/// ```typ
/// #slide(title: "Two frames")[first][first + something added]
/// ```
///
/// An element (elembic): the frames are its positional arguments. Fields:
///
/// - `title`: the page's caption, for the rail and the speaker view.
/// - `note`: speaker notes, read by the runtime and never shown in the layout.
/// - `transition`: how this page comes in, a name from `transitions` or
///   `(enter:, leave:)` with settings; `none` takes the run's (`turn`).
/// - `turn`: how the pages of a run turn, for the pages that say nothing of
///   their own: `turning` sets it, `deck`/`player` set it for the whole deck.
/// - `inside`: there is a deck around this page. Only `player` sets it.
///
/// The layout a page is cut to is *not* a field, and nothing reads it back at
/// all: the deck builds every frame itself, from its own arguments (the show
/// rule in `player`). Read back from anywhere, a state or the style chain, it
/// would be the wrong number on the document's first pass, when every answer
/// is empty, and the whole frame with it; one pass more to settle, or none.
/// -> content
#let slide = _elembic.element.declare(
  "slide",
  prefix: "@preview/vit,v0.1.0",
  doc: "One page of the deck: its frames, its caption and its notes.",
  count: none,
  fields: (
    _elembic.field("frames", _elembic.types.array(content), required: true, named: true, doc: "The frames, in order."),
    _elembic.field("title", _elembic.types.option(_elembic.types.union(str, content)), default: none, doc: "The caption."),
    _elembic.field("note", _elembic.types.option(content), default: none, doc: "Speaker notes."),
    // A transition set for a scope is replaced by the one a page gives, as a
    // native field would be; elembic joins two dictionaries by default, which
    // would mix the settings of one into the other.
    _elembic.field("transition", _elembic.types.option(_elembic.types.union(str, dictionary)), default: none, folds: false, doc: "This page's own transition; none takes the run's."),
    _elembic.field("turn", _elembic.types.option(_elembic.types.union(str, dictionary)), default: "fade", folds: false, doc: "How the pages of this run turn."),
    _elembic.field("inside", bool, default: false, doc: "There is a deck around this page. Only `player` sets it."),
  ),
  // the frames are the positional arguments, as many as there are; a page
  // with none is one empty frame
  construct: original => (..arguments) => {
    assert(
      arguments.named().keys().all(name => name in ("title", "note", "transition")),
      message: "slide takes title, note and transition; the frames are positional",
    )
    let bodies = arguments.pos()
    if bodies.len() == 0 { bodies = ([],) }
    let _ = _pair(arguments.named().at("transition", default: none))
    original(frames: bodies, ..arguments.named())
  },
  display: it => context {
    let own = _checked(_pair(it.transition))
    let effects = if own == none { _checked(_pair(it.turn)) } else { own }
    // The layout a frame is cut to is the deck's, and the deck builds the frame
    // itself (the show rule in `player`). All a page needs to know is that
    // there is a deck at all, and that is a field a set rule filled, not an
    // answer.
    assert(
      it.inside or target() != "html",
      message: "a slide belongs to a deck: `deck` or `player` says what layout its frames are cut to",
    )
    if target() == "html" {
      let section = (class: "vit-slide")
      // every frame carries the types of the transition into it: the first
      // frame of the page the page's (none: no transition), the others the
      // frame-to-frame one
      let attributes(index) = (
        if index > 0 { section + ("data-transition": _types(_frame)) } else if effects == none { section } else {
          section + ("data-transition": _types(effects))
        }
      )
      html.elem(
        "div",
        attrs: (class: "vit-group"),
        {
          // the rules the settings need are the player's to write, once for the
          // deck (see `_sheet`)
          it.frames.enumerate().map(((index, body)) => html.elem("section", attrs: attributes(index), _stage(body))).join()
          // notes are hidden inside the group (CSS display:none); the runtime
          // reads innerHTML
          if it.note != none { html.elem("aside", attrs: (class: "vit-note"), it.note) }
        },
      )
    } else {
      for body in it.frames { _stage(body) }
    }
  },
)

/// How the pages under it turn, for a run of them rather than the whole deck:
/// `#turning("slide")[ …slides… ]`, or `#show: turning("slide")` for the rest
/// of a scope. A page that says `transition:` itself is not affected. It is a
/// set rule on `slide`'s `turn` field (`elembic.set_(slide, turn: …)`), so it
/// is in scope for its body and gone after it.
///
/// Prefer the scoped form for a run in the middle of a deck. Until Typst has
/// custom elements of its own, an elembic set rule is a show rule, and
/// `#show: turning(…)` written before page after page nests them one inside
/// the next, which Typst stops at a depth of 64 — around twenty of them. The
/// scoped form and `transition:` on a page nest nothing.
/// -> content | function
#let turning(
  /// A name from `transitions`, or a dictionary naming the effects and their
  /// settings, as `slide(transition:)` takes it.
  /// -> none | str | dictionary
  transition,
  /// The run: with it, the pages it applies to; without it, the rule itself,
  /// for `#show:`.
  /// -> content
  ..scope,
) = {
  // what is wrong with it is said here, where it is written
  let _ = _checked(_pair(transition))
  assert(scope.named().len() == 0 and scope.pos().len() <= 1, message: "turning takes a transition and, optionally, the pages it applies to")
  // The rules its settings need are written by the player, from what each page
  // resolved to, so setting the field any other way
  // (`elembic.set_(slide, turn: …)`) is the same thing.
  let rule = _elembic.set_(slide, turn: transition)
  if scope.pos().len() == 0 { rule } else { rule(scope.pos().first()) }
}

/// Give a piece of content a name: this is one object, and the same `key` on
/// two adjacent pages is the same object, which the browser pairs and
/// interpolates: position, size, colour, rotation. This is a *transition*:
/// the layout changed. A mark only gives identity between pages. Motion
/// *inside* it (N states of one drawing, or the drawing playing them over time)
/// belongs to `tween`, needs no mark, and is written where the drawing is.
///
/// *In a formula*, pass the term as an equation,
/// `$ #mark("sq")($x^2$) + #mark("lin")($b x$) = c $`, not as bare math: a
/// mark boxes what it is given, and a box lays its content out as markup,
/// which would set `b x` upright in the body font. An equation inside an
/// equation is transparent, so the term is typeset exactly as it would be
/// unmarked, and the operators around it keep their spacing. What is left
/// unmarked is the page's: `+` and `=` cross-fade with it, which is invisible
/// where they stay put and a double image where they move.
///
/// What has no in-between (text that changes, a path against an arc, states
/// whose element count differs) cross-fades. The PDF has no player and shows
/// the last state (the finished figure, like a handout). In the HTML the other
/// states are stacked on the first state's box (`place`, taking no layout
/// space) and hidden by the runtime as data.
///
/// With `tween(play:)` the same states are played over time instead of
/// stepped; the drawing says so itself and the deck only carries the word.
///
/// The inner `box` is required: what says where the region is and how big it is
/// is a pair of points placed in its two corners, and only something with
/// corners can hold them. Of everything that can stand in a paragraph that is
/// `box` and `block`; which of the two is `block:` below. Between them, `block`
/// is out as the default: it is block-level, and a mark has to work on a word
/// inside a sentence and on a term inside a formula; it is also breakable, and
/// a mark split over two lines has no single box to interpolate.
///
/// A box does wrap its content, like ordinary text. But it is atomic, so one
/// that does not fit the rest of the line moves to a line of its own: marking a
/// word, a title, a term or a figure costs nothing, while marking a whole
/// sentence in the middle of running prose reflows the paragraph around it.
///
/// An element (elembic): `mark(key, body)` constructs it, and what a document
/// wants for a run of marks it sets on the fields, `#show: elembic.set_(mark,
/// transition: "rise")`, the way `turning` does for pages. Fields:
///
/// - `key`: the name. Same name on two adjacent pages = one pair. Letters,
///   digits, `_` and `-` (it becomes a CSS `view-transition-name`).
/// - `body`: what the object is. Several states of one drawing are `tween`'s,
///   not a mark's: `mark(key, tween(state-1, state-2, …))`. To hide a mark, `veil` rather
///   than `hide`: the deck gives every marked region an element of its own, and
///   a bare `hide` leaves it giving one to a region the page meant to drop.
/// - `transition`: this object's own enter/leave effect: a name from
///   `transitions`, the same both ways, or `(enter: name, leave: name)`, where
///   `enter` is how it appears and `leave` how it disappears (going back replays
///   either in reverse). It applies only when the mark is one-sided in a
///   transition; a paired mark morphs regardless. `"wipe-up"` reveals from the
///   bottom edge up, `"slide"` pushes in from the right (by its own width,
///   fading as it goes), `"zoom"` shrinks into place, `"none"` appears at once.
///   Unset (`none`) folds the mark into the page: within a page it cross-fades
///   with the layout, between pages it pushes, wipes or fades with the whole
///   page. Definition, theorem and proof each revealed from a different edge is
///   three marks with one value each. One object has one effect: given on any
///   occurrence of the key, it holds for all of them, and two occurrences may
///   not disagree. Marks nest: one around an assembly is a group of its own, and
///   the marks inside it keep their own identity. The group carries what is
///   left once they are lifted out, which is how the first change's result
///   takes part in the next one as a whole (see `fit` and `anchor` in
///   `transitions`). Settings ride along in the same dictionary (`duration`,
///   `easing`, `zoom`, `push`; see `transitions`) and apply to this mark alone,
///   whatever pace the page keeps.
/// - `stack`: which stack of layers this is one of, as `layers` says: `(key,
///   index)`. A layer that is on two frames changes its box when the others
///   around it change, and the deck holds it by the anchor `layers` gave it
///   while it glides.
/// - `block`: how the identity is held: in a box (the default), or in a block.
///   A box is what lets a mark sit inside a sentence or a formula. But a box is
///   only as tall as the glyphs in it, where a line is as tall as the line. So
///   content that *is* a block in its own right (a title in a header band, a
///   figure, a column) measures differently boxed than it did unmarked, and
///   anything that lays it out by measuring it (fitting it to a width, centring
///   it on the horizon) moves. Marking such content with `block: true` holds
///   the identity in an unbreakable block instead, which measures exactly as
///   the content did, and the layout does not notice the mark at all. It is
///   block-level, so it is wrong inside a sentence, which is why it is not the
///   default.
/// -> content
#let mark = _elembic.element.declare(
  "mark",
  prefix: "@preview/vit,v0.1.0",
  doc: "One object, named, that the browser pairs across pages.",
  // an element's own counter is an element per instance, and nothing counts marks
  count: none,
  fields: (
    _elembic.field("key", str, required: true, doc: "The name: letters, digits, _ and -."),
    _elembic.field("body", content, required: true, doc: "What the object is."),
    // replaced, not joined, by the one a mark gives (see `slide`)
    _elembic.field("transition", _elembic.types.option(_elembic.types.union(str, dictionary)), default: none, folds: false, doc: "This object's own enter/leave effect; none folds it into the page."),
    _elembic.field("stack", _elembic.types.option(array), default: none, folds: false, doc: "Which stack of layers this is one of: (key, index)."),
    _elembic.field("block", bool, default: false, doc: "Hold the identity in an unbreakable block rather than a box."),
    // what the deck says, set for a scope like any field: never an argument
    _elembic.field("html", bool, default: false, doc: "The document is an HTML one. The deck sets it (`player`)."),
    _elembic.field("veiled", bool, default: false, doc: "Under a `veil`: keeps its place, shows nothing, gets no element."),
  ),
  // what is wrong is said where it is written, not when the page is laid out
  construct: original => (..arguments) => {
    assert(
      "html" not in arguments.named() and "veiled" not in arguments.named(),
      message: "html and veiled are set by the deck (player, veil), not given as arguments",
    )
    let key = arguments.pos().at(0, default: none)
    assert(
      type(key) == str and key.match(regex("^[A-Za-z0-9_-]+$")) != none,
      message: "a mark key is letters, digits, _ and -: " + repr(key),
    )
    let _ = _pair(arguments.named().at("transition", default: none))
    original(..arguments)
  },
  display: it => {
    let key = it.key
    let stack = it.stack
    let body = it.body
    let effects = _checked(_pair(it.transition))
    // `block` is the field here, so the element has to be named through `std`
    let hold = if it.block { std.block.with(breakable: false) } else { std.box }
    // whether this is inside a drawing's states is the drawing's own field
    // (`tween`'s `nested`, set by its `inner`), read off the style chain here
    _elembic.get(styles => if styles(_tween.tween).nested {
      // inside the states of a drawing: a node of that drawing, which the
      // runtime steps as a whole, and not an object of its own
      hold(body)
    } else if not it.html {
      // On paper the deck places nothing. These say what is nested in what,
      // for the one thing paper checks (that the layers of a stack are laid
      // out alike, see `layers`), and neither draws.
      hold({
        place(top + left, [#metadata((key: key, stack: stack, shown: not it.veiled))<vit-mark>])
        body
        place(bottom + right, [#metadata(none)<vit-mark-end>])
      })
    } else {
      // The region is laid out once, here, where the page put it. The SVG
      // export writes a group around a labelled box, and the browser lifts that
      // group into an element of its own, which is what a View Transition can
      // name and Web Animations can move (web/hoist.js). Where that element
      // goes is this record, placed in the box's own top left corner: in a
      // paragraph a position is a point on the baseline, and the corner is what
      // a box is placed by. It carries the effect as resolved here, set rule
      // and all, which is why `_marks` reads it rather than the element.
      let record = place(top + left, [#metadata((
        key: key,
        stack: stack,
        transition: if effects == none { none } else { _types(effects) },
        sets: if effects == none { () } else { _bundles(effects) },
        shown: not it.veiled,
      ))<vit-mark>])
      // and the far corner, so the element is as big as the box the page gave
      // the region. It goes after the body, so that what the body records sits
      // between the two and the deck can see what is nested in what.
      let ending = place(bottom + right, [#metadata(none)<vit-mark-end>])
      if it.veiled {
        // under a veil: the region keeps its place and shows nothing, so it
        // records where it is and gets no element
        hold({ record; body; ending })
      } else {
        [#hold({ record; body; ending })#label("vit:" + key)]
      }
    })
  },
)

/// `hide`, for content with marks in it. Hidden content keeps its place in the
/// layout and leaves no ink, so a mark inside it has a position and nothing to
/// show, and the deck must not give it an element of its own: an empty one
/// would still be named, and still morph. Typst cannot be asked whether
/// something is hidden, so this says so as it hides: a set rule on `mark`'s
/// `veiled` field, in scope for the body and gone after it.
/// -> content
#let veil(
  /// -> content
  body,
) = {
  show: _elembic.set_(mark, veiled: true)
  hide(body)
}

/// The point a layer of `layers` is held by while it glides: the corner
/// `body` starts at. The body is drawn as it is, in a box.
///
/// The deck anchors a layer on its own, at the corner of the first box, block
/// or mark in it, or at the first thing a drawing library lays out for it.
/// `anchor` is for choosing, in two cases. A layer whose own layout changes
/// when another arrives (a wide node in its column widens it) cannot glide as
/// one picture: the point it is held by stays put and the rest cross-fades
/// into place, and `anchor` says which part stays put. And a layer that is
/// running text has no such corner, since a point in running text moves with
/// whatever is in front of it on the line: it says so at compile time, and
/// `anchor` around a part of it, its first word say, is the answer.
///
/// ```typ
/// node((1, 1), anchor($D$))   // D stays put, the rest of the layer moves
/// layers("words", [#anchor[the] words that stay], if step >= 2 [new ones])
/// ```
///
/// An element (elembic), with one field, `body`.
/// -> content
#let anchor = _elembic.element.declare(
  "anchor",
  prefix: "@preview/vit,v0.1.0",
  doc: "The point a layer is held by while it glides: the corner its body starts at.",
  count: none,
  fields: (
    _elembic.field("body", content, required: true, doc: "What the point is the corner of."),
  ),
  // Under a veil the point is still where it is, and says so: in another
  // layer's copy the layer it is in is hidden, and its point is not this one's.
  display: it => _elembic.get(styles => std.box({
    place(top + left, [#metadata((shown: not styles(mark).veiled))<vit-anchor>])
    it.body
  })),
)

/// A stylesheet that arrives as it was written, with its prose in it: the
/// browser has no use for that, and every deck would otherwise carry a copy.
/// Comments go on the way out, and the blank lines they leave with them.
///
/// vit's own stylesheet does not come through here: the build minifies it, and
/// stripping what esbuild already stripped is work for nobody. This is for CSS
/// that comes from a package rather than from the build, which is `tween`'s.
/// -> str
#let _strip(
  /// -> str
  css,
) = {
  assert(
    css.matches(regex("\"[^\"\n]*\"")).all(match => not "/*" in match.text),
    message: "a CSS string holds /*, which stripping the comments would cut",
  )
  css.replace(regex("(?s)/\\*.*?\\*/"), "").replace(regex("\n[ \t]*(?:\n[ \t]*)+"), "\n")
}

/// The layout's constants, handed to deck.css as custom properties: it reads
/// them and never guesses at a size or a colour the document chose. One entry
/// here is one `--vit-` property there.
#let _tokens(tokens) = ":root{" + tokens.pairs().map(((name, value)) => "--vit-" + name + ":" + value + ";").join() + "}\n"

/// The pointer's own drawing, as a data URL. The viewBox stays 32 units
/// whatever the size, so the runtime can resize the dot by rewriting the width
/// and the height alone. The ink is written once for the same reason: it
/// recolours by substituting that one value, and a second colour in the
/// gradient would be left behind.
#let _laser-url(ink, size) = {
  // Written whole, then the two things that vary are put in, exactly as the
  // runtime does to this same string when the presenter picks others.
  let svg = "%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32' width='SIZE' height='SIZE'%3E%3Cdefs%3E%3CradialGradient id='g'%3E%3Cstop offset='0%25' stop-color='%23ffffff'/%3E%3Cstop offset='16%25' stop-color='%23ffffff'/%3E%3Cstop offset='34%25' stop-color='INK'/%3E%3Cstop offset='56%25' stop-color='INK' stop-opacity='0.45'/%3E%3Cstop offset='100%25' stop-color='INK' stop-opacity='0'/%3E%3C/radialGradient%3E%3C/defs%3E%3Ccircle cx='16' cy='16' r='16' fill='url(%23g)'/%3E%3C/svg%3E"
  let filled = svg.replace("SIZE", str(calc.round(size.pt()))).replace("INK", "%23" + ink.to-hex().slice(1, 7))
  "url(\"data:image/svg+xml," + filled + "\")"
}

/// How many steps every frame of the document has, in document order. A step
/// is one press: the drawings on a frame step together, so the frame's count
/// is the longest of them; a drawing that plays itself is not stepped, and one
/// inside another's states is a node, not a drawing. Said out here because a
/// frame's insides are an `html.frame`, which nothing but a label leaves.
#let _steps() = {
  let counts = ()
  for record in query(selector.or(<vit-frame>, <tween-steps>)) {
    if record.label == <vit-frame> {
      counts.push(0)
    } else if counts.len() > 0 and not record.value.plays and not record.value.nested {
      counts.at(counts.len() - 1) = calc.max(counts.at(counts.len() - 1), record.value.states - 1)
    }
  }
  counts
}

/// What the marks declared about themselves, by key: `(transition:)` for
/// now. Written into the HTML as a table for the runtime, which looks up and
/// never decides. Every occurrence of a key must say the same.
/// -> dictionary
#let _marks() = {
  let entries = (:)
  let sets = ()
  // Keys given two different transitions. Said by the caller, in a context of
  // its own that holds none of the marks: an assert here, inside the context
  // that wraps the deck, would empty the deck and with it the marks it read,
  // so it would fail only every other pass, and Typst would write the empty
  // deck with no error.
  let clash = ()
  for record in query(<vit-mark>) {
    let value = record.value
    // a mark that declared no transition says nothing about the key: it is the
    // occurrences that did which have to agree
    if value.transition == none { continue }
    if value.key in entries and entries.at(value.key).transition != value.transition {
      if value.key not in clash { clash.push(value.key) }
      continue
    }
    entries.insert(value.key, (transition: value.transition))
    for bundle in value.sets { if bundle not in sets { sets.push(bundle) } }
  }
  (table: entries, sets: sets, clash: clash)
}

/// The rules the transitions' settings need, one per distinct bundle, for the
/// whole deck: the bundles every page turns with, as its fields resolved them
/// (its own `transition`, or the run's `turn`, set rules and all), and the ones
/// the marks declared. Written once, with the stylesheet, and after deck.css,
/// so they are what the effects read.
///
/// The pages are read back with a query, which on the document's first pass
/// is empty. Nothing reads the stylesheet back, so that costs no pass.
/// -> str
#let _sheet(
  /// The marks' bundles, from `_marks`.
  /// -> array
  sets,
) = {
  let all = sets
  for fields in _elembic.query(slide).map(_elembic.fields) {
    let own = _pair(fields.transition)
    let effects = if own == none { _pair(fields.turn) } else { own }
    if effects != none { for bundle in _bundles(effects) { if bundle not in all { all.push(bundle) } } }
  }
  all.map(bundle => _rule(bundle.role, bundle.settings)).join("")
}

/// A layer of a stack, as the records between its mark's corners describe it:
/// where it starts and ends, and what it can be anchored by (see `layers`).
/// -> dictionary
#let _layer(
  /// The layer's `<vit-mark>` record, as `(label, value, at)`.
  /// -> dictionary
  record,
) = (
  key: record.value.stack.first(),
  index: record.value.stack.last(),
  from: record.at,
  to: none,
  library: false,
  written: none,
  boxed: none,
  drawn: none,
)

/// What a record inside a layer adds to what the layer can be anchored by.
/// An `anchor` someone wrote counts where it is drawn: in another layer's copy
/// the layer it is in is hidden, and its point is not this layer's. A corner
/// recorded inside a box or block counts where it says it is this layer's own.
/// -> dictionary
#let _noted(
  /// -> dictionary
  layer,
  /// `(label, value, at)`.
  /// -> dictionary
  record,
) = {
  let own = record.value.at("stack", default: none) == layer.key and record.value.at("layer", default: none) == layer.index
  if record.label == <vit-layer> and own {
    layer.library = record.value.library
  } else if record.label == <vit-anchor> and layer.written == none and record.value.shown {
    layer.written = record.at
  } else if record.label == <vit-box> and layer.boxed == none and own {
    layer.boxed = record.at
  } else if record.label == <vit-mark> and layer.boxed == none and record.value.shown {
    // A mark is a box too, with its own record in its corner, which is where
    // the corner of its box is recorded on paper. In the browser its box
    // carries the mark's label and is left alone (see `_cornered`), so its own
    // record stands for it, and both targets hold the layer at the same point.
    // Drawn, it is this layer's: another layer's is hidden, under a veil.
    layer.boxed = record.at
  } else if record.label == <vit-drawn> and layer.drawn == none {
    layer.drawn = record.at
  }
  layer
}

/// The point a layer is held by while it glides: an `anchor` written in it,
/// and otherwise, for content, the corner of its first box or block, and for
/// a drawing library's objects, the first thing the library laid out for it.
/// `none` where it has none.
/// -> dictionary | none
#let _anchor(
  /// -> dictionary
  layer,
) = if layer.written != none { layer.written } else if layer.library { layer.drawn } else { layer.boxed }

/// What is wrong with the stacks in some records. Each record is `(label,
/// value, at)`, in the order the layout put them down, so what is nested in
/// what is which records fall between a mark's two corners.
///
/// Two things can be. The copies of a stack not laid out alike: each layer is
/// the whole drawing with the others hidden, which is one layout only if
/// hiding keeps the layout exactly, and a hide that does not would draw a
/// picture that is not the drawing. And a layer the deck cannot anchor by
/// itself: content with no box or block in it, running text, where a point
/// moves with whatever is in front of it on the line.
///
/// Returns the errors, the caller's to raise from a context that holds none
/// of these records (see `_marks`).
/// -> array
#let _stacks(
  /// -> array
  records,
) = {
  // for each mark open at this record, which layer it is (an index into
  // `layers`), or none for a mark that is not a layer
  let open = ()
  let layers = ()
  for record in records {
    if record.label == <vit-mark> {
      for index in open { if index != none { layers.at(index) = _noted(layers.at(index), record) } }
      if record.value.stack == none { open.push(none) } else {
        open.push(layers.len())
        layers.push(_layer(record))
      }
    } else if record.label == <vit-mark-end> {
      let index = open.pop()
      if index != none { layers.at(index).to = record.at }
    } else {
      for index in open { if index != none { layers.at(index) = _noted(layers.at(index), record) } }
    }
  }
  let errors = ()
  let size(layer) = repr(layer.to.x - layer.from.x) + " × " + repr(layer.to.y - layer.from.y)
  for layer in layers {
    let first = layers.filter(other => other.key == layer.key).first()
    if layer.from != first.from or layer.to != first.to {
      errors.push("layers(\"" + layer.key + "\"): layer " + str(layer.index + 1) + " is laid out as " + size(layer)
        + " and layer " + str(first.index + 1) + " as " + size(first)
        + ". Each layer is the whole drawing with the others hidden, so hiding has to keep the layout exactly: a drawing library's objects want its own (hide: fletcher.hide).")
    }
    if not layer.library and _anchor(layer) == none {
      errors.push("layers(\"" + layer.key + "\"): layer " + str(layer.index + 1)
        + " has nothing the deck can hold it by while it glides. It holds a layer by the corner of a box, a block or a mark in it, or by the first thing a drawing library lays out for it, and this layer has neither: a point in running text moves with whatever is in front of it on the line. Tip: wrap a part of it in anchor(…), its first word say, and it glides held there.")
    }
  }
  errors
}

/// One element per region of the frame just laid out, empty, placed and sized
/// where the page put the region. View Transitions ignore a
/// `view-transition-name` on an SVG child and Web Animations keyframes are CSS,
/// so a region that has to morph or move has to be a CSS box of its own. The
/// browser moves the group the SVG export wrote for the region into this
/// element (web/hoist.js): the region is laid out once, by the page, and moved,
/// never drawn again. Laid out a second time it would be in the document a
/// second time, stepping every counter in it again and taking the document a
/// pass longer to settle.
///
/// The element is placed and sized in percent of the page, so it follows the
/// stage; the corner and the size in the page's own units ride along for the
/// browser, which puts them on the `viewBox`.
/// -> content
#let _hosts(
  /// -> dictionary
  geometry,
  /// Where this frame's records start: the location of the context the deck
  /// opened just before the frame.
  /// -> location
  start,
) = context {
  let percent(part, whole) = str(part / whole * 100) + "%"

  /// One walk over what the frames recorded: what is nested in what, and where
  /// it landed. A region's corner is where the page put it, a layer of a stack
  /// too (its copies are laid out at one origin, see `layers`), and a layer
  /// carries where its anchor landed, for the browser to hold it by when it
  /// glides.
  ///
  /// Which of these belong to this frame is not a number anyone counted: they
  /// are the ones between where the frame starts and here, which runs right
  /// after it. A number would have to come from a counter, and a counter is an
  /// answer: on the first pass of the document every answer is empty, so the
  /// page would be built wrong once and the document would take a pass longer
  /// to settle. Only this frame's records are asked for: a walk from the start
  /// of the document on every frame makes a deck's compile grow with the
  /// square of its length.
  let mine = ()
  let open = ()
  // The declarations whose box is open, as their places in `mine`: a mark or
  // another declaration inside the box is pushed before the box's far corner
  // comes, so the corners go to the entry they were put down for, not to the
  // last one.
  let boxes = ()
  let records = query(selector.or(
    <vit-mark>, <vit-mark-end>, <vit-layer>, <vit-anchor>, <vit-box>, <vit-drawn>,
    <waapi-decl>, <waapi-at>, <waapi-end>,
  ).after(start).before(here()))
  for record in records {
    if record.label == <vit-mark> {
      let at = record.location().position()
      let value = record.value
      let noted = (label: record.label, value: value, at: at)
      // a mark inside a layer is a box of it (see `_noted`)
      for index in range(open.len()) {
        if open.at(index).layer != none { open.at(index).layer = _noted(open.at(index).layer, noted) }
      }
      let layer = if value.stack == none { none } else { _layer(noted) }
      open.push((value: value, at: at, layer: layer))
    } else if record.label in (<vit-layer>, <vit-anchor>, <vit-box>, <vit-drawn>) {
      // what a layer can be held by, while it glides (see `layers`)
      let noted = (label: record.label, value: record.value, at: record.location().position())
      for index in range(open.len()) {
        if open.at(index).layer != none { open.at(index).layer = _noted(open.at(index).layer, noted) }
      }
    } else if record.label == <vit-mark-end> {
      let region = open.pop()
      // a veiled region keeps its place and shows nothing, and gets no element
      if region.value.shown {
        let to = record.location().position()
        mine.push((
          kind: "mark",
          value: region.value,
          at: region.at,
          size: (width: to.x - region.at.x, height: to.y - region.at.y),
          anchor: if region.layer == none { none } else { _anchor(region.layer) },
        ))
      }
    } else if record.label == <waapi-decl> and record.value.placed {
      boxes.push(mine.len())
      mine.push((
        kind: "declaration",
        value: record.value,
        at: none,
        size: none,
      ))
    } else if record.label == <waapi-at> and boxes.len() > 0 {
      // the corner of the declaration just recorded: it comes right after it
      mine.at(boxes.last()).at = record.location().position()
    } else if record.label == <waapi-end> and boxes.len() > 0 {
      // and its far corner, after the body and whatever was recorded in it
      let index = boxes.pop()
      let to = record.location().position()
      let at = mine.at(index).at
      mine.at(index).size = (width: to.x - at.x, height: to.y - at.y)
    }
  }

  for host in mine {
    let value = host.value
    let corner = host.at
    let where = (
      "left:" + percent(corner.x, geometry.width),
      "top:" + percent(corner.y, geometry.height),
      "width:" + percent(host.size.width, geometry.width),
      "height:" + percent(host.size.height, geometry.height),
    ).join(";")
    // Two boxes in the page's own units, where the page drew the region:
    // `data-vit-at`, its corner, is where the rail draws it into a thumbnail,
    // and `data-vit-box`, corner and size, is what the browser writes on the
    // element's `viewBox`, which cuts the region's ink out of the page's
    // coordinates, so the ink is drawn once, where it is.
    let at = (corner.x, corner.y).map(coordinate => str(coordinate.pt())).join(" ")
    let box = (host.at.x, host.at.y, host.size.width, host.size.height).map(distance => str(distance.pt())).join(" ")
    if host.kind == "mark" {
      html.elem(
        "div",
        attrs: (class: "vit-mark", "data-vit-key": value.key, "data-vit-at": at, "data-vit-box": box, style: where)
          + if value.stack != none and host.anchor != none {
            ("data-vit-anchor": str(host.anchor.x.pt()) + " " + str(host.anchor.y.pt()))
          },
      )
    } else {
      // the declaration's own element: it is the box the keyframes move, and it
      // starts itself once the browser has moved the box into it
      html.elem(
        value.tag,
        attrs: (
          class: "vit-mark",
          "data-spec": json.encode(value.spec, pretty: false),
          "data-vit-at": at,
          "data-vit-box": box,
          style: where,
        ),
      )
    }
  }
}

/// The player: the stylesheet, the runtime and the chrome (the toolbar, the
/// overview, the speaker view, the laser) around pages that are already laid
/// out. This is all of vit's side of a deck. What a page is made of,
/// how big it is and what colour it sits on are the document's, and the player
/// reads them off the page it is on rather than being told twice.
///
/// `deck` is a document that is nothing but a vit deck: it sets the page, the
/// text and the title, and then calls this. A package that already is the
/// document (one that lays out its own pages, with its own margins, header and
/// footer) sets its page as it always did and calls this directly. Either way
/// there is one page, set once, and `slide` cuts its frames to it.
/// -> content
#let player(
  /// Layout width, the size of a page. The PDF's page is this wide and so is
  /// every frame's `html.frame`, and the player's aspect ratio follows.
  /// -> length
  width: 1280pt,
  /// Layout height.
  /// -> length
  height: 720pt,
  /// How far the layout is held off the edge of a page. `slide` reads it back as
  /// the inset of every frame, so a document that composes its own margins
  /// inside the pages it hands over sets `0pt` here and is framed exactly.
  /// -> length | dictionary
  margin: 60pt,
  /// Layout background. `html.frame` carries no page background, so this opens
  /// the stylesheet as `--vit-page` and is painted under the slides and the
  /// thumbnails; on the PDF side `deck` gives the same value to `page(fill:)`,
  /// so the two sides match.
  /// -> color
  fill: rgb("#111318"),
  /// Content behind each frame. On the PDF side this is the page background;
  /// on the HTML side it is placed behind every `html.frame`.
  /// -> none | content
  background: none,
  /// Target of the toolbar's PDF download link. `auto` = the `.pdf` with the
  /// HTML's name, `none` = no button, a string is used as is.
  /// -> auto | none | str
  pdf: auto,
  /// Transition duration in milliseconds. Adjustable live with `-` / `=` / `0`.
  /// -> int
  duration: 700,
  /// Transition easing: the two control points of a cubic Bézier, as in CSS
  /// `cubic-bezier(x1, y1, x2, y2)`. `(0, 0, 1, 1)` is linear. Used for page
  /// transitions and element-animation steps alike.
  /// -> array
  easing: (0.32, 0.72, 0, 1),
  /// The default *page-to-page* transition: how unmarked content enters and
  /// leaves when turning to another page: a name from `transitions`, the same
  /// both ways, or `(enter: name, leave: name)`, with `enter` for the page being
  /// entered `leave` for the page being left. Paired marks morph regardless;
  /// one-sided marks without an effect of their own fold into the page. The
  /// effect `"none"` switches that side at once while the transition runs (so
  /// marks still morph); `none` runs no transition between pages at all. Not
  /// used between frames of one page: there the layout stays put and only
  /// changes incrementally, so root cross-fades and elements enter and leave
  /// by `mark(transition:)`. A single page can override it with
  /// `slide(transition:)`. The dictionary may carry settings for this
  /// transition as well (`duration`, `easing`, `zoom`, `push`); see
  /// `transitions`.
  /// -> none | str | dictionary
  transition: "fade",
  /// Light/dark theme of the player chrome (toolbar, overview, speaker view).
  /// `auto` follows the system, `"dark"` / `"light"` fix it. Chrome only; the
  /// layout's colours are Typst's.
  /// -> auto | str
  theme: auto,
  /// What the laser pointer is when a deck is opened: `ink`, the colour of the
  /// dot and of the tracer behind it, `size`, how wide the dot is, and `trail`,
  /// how long the tracer lasts, in milliseconds (`0` for none). The presenter can change all
  /// three from the settings panel (`,`) and their browser remembers what they
  /// chose. This only sets where a deck starts.
  /// -> dictionary
  laser: (ink: rgb("#ff3c3c"), size: 32pt, trail: 400),
  /// The pages.
  /// -> content
  body,
) = {
  let _ = _checked(_pair(transition))
  _bezier(easing)
  assert(theme in (auto, "dark", "light"), message: "theme must be auto, \"dark\" or \"light\"")
  context {
    // Both at once: how the pages under this deck turn, and the layout they
    // are cut to. An HTML export has no pages (a page set rule there is
    // ignored, and the compiler warns about it), so the layout is not read off
    // `page`; `deck` sets its own page from the same numbers, for the PDF.
    show: turning(transition)
    show: _elembic.set_(slide, inside: true)
    if target() == "html" {
      let marks = _marks()
      html.elem(
        "style",
        attrs: (id: "vit-style"),
        _tokens((
          "page": fill.to-hex(),
          "width": str(width.pt()),
          "height": str(height.pt()),
          "duration": str(duration) + "ms",
          "easing": "cubic-bezier(" + easing.map(str).join(", ") + ")",
          "laser-ink": laser.ink.to-hex().slice(0, 7),
          "laser-size": str(calc.round(laser.size.pt())) + "px",
          "laser-hot": str(calc.round(laser.size.pt() / 2)),
          "laser": _laser-url(laser.ink, laser.size),
          "laser-trail": str(laser.trail) + "ms",
        ))
          + _strip(_tween.css)
          + read("web/deck.css")
          + _effects
          + _sheet(marks.sets),
      )
      // the marks and the drawings under this deck are in an HTML document, and
      // the deck gives a declaration that needs a CSS box an element of its own:
      // one field each, set here for the whole deck (two rules, consecutive, so
      // elembic makes them one)
      show: _elembic.set_(mark, html: true)
      show: _tween.hosting(places: true)
      // Every page's own drawing, and the elements its regions are moved into.
      // The deck builds them, not the page: the size of a frame is where every
      // position inside it comes from, and on the document's first pass every
      // answer is empty, so a page that read the size back would be laid out
      // wrong once and the document would need a pass more to settle. Here it
      // is this function's own argument, right from the first pass.
      let geometry = (width: width, height: height, margin: margin)
      show: _elembic.show_(_stage, it => {
        let body = _elembic.fields(it).body
        [#metadata(none)<vit-frame>]
        // A context only to know where the frame's records start: `here()`
        // reads its own location and asks nothing of the document.
        context html.elem("div", attrs: (class: "vit-page"), {
          let start = here()
          html.frame(block(width: width, height: height, {
            if background != none {
              place(top + left, background)
            }
            block(width: 100%, height: 100%, inset: margin, {
              body
              // The two corners of a box this knows the size of: what says
              // whether the compiler resolves a position inside a frame at all
              // (see the check below). Every frame asks; the check reads the
              // first pair.
              place(top + left, [#metadata(none)<vit-probe>])
              place(bottom + right, [#metadata(none)<vit-probe>])
            })
          }))
          _hosts(geometry, start)
        })
      })
      // How many steps every frame of the document has, in document order. Said
      // once, here, rather than on each frame: a page that stated its own
      // frames' counts would be putting the answer to a query into something
      // the deck's own queries read back, which costs the document a pass.
      // Nothing reads this attribute back.
      let all = _steps()
      // A key given two different transitions stops the compile, from a
      // context of its own that holds none of the marks (see `_marks`).
      context {
        let clash = _marks().clash
        assert(clash.len() == 0, message: "mark \"" + clash.at(0, default: "") + "\" is given two different transitions; one object has one")
      }
      _pane(html.elem(
        "div",
        attrs: (
          class: "vit-deck",
          // empty on the first pass, before the query has anything to say
          "data-steps": if all.len() == 0 { "" } else { all.map(str).join(" ") },
          "data-duration": str(duration),
          "data-easing": easing.map(str).join(" "),
          "data-theme": if theme == auto { "auto" } else { theme },
          "data-version": str(version),
        ),
        {
          body
          // Every region is placed by where the layout put it, which is a
          // position read inside an `html.frame`. A compiler without typst#8832
          // answers zero to all of them and says nothing, and the deck comes out
          // stacked in the corner. The page's own two corners are a distance
          // this knows is not zero, so ask them once.
          context {
            let probes = query(<vit-probe>)
            assert(
              probes.len() < 2 or probes.at(1).location().position().x > probes.at(0).location().position().x,
              message: "this typst does not resolve a position inside html.frame (typst#8832), so every marked region would be placed in the top left corner. Build typst from main, or use the first release that carries the fix.",
            )
          }
          // last, so it is over the pages; a child of the deck, so a press on it
          // is a press on the page
          _reach()
        },
      ))
      // The rail beside the deck, and the notes under it. Both are the deck's
      // to emit: a thumbnail is one page's caption and dots, and only here is
      // every page's known at once.
      // each page's caption, and the step counts of its own frames cut out of
      // the document-wide list by how many frames the page says it has
      {
        let at = 0
        let pages = ()
        for fields in _elembic.query(slide).map(_elembic.fields) {
          pages.push((title: fields.title, steps: all.slice(at, calc.min(at + fields.frames.len(), all.len()))))
          at += fields.frames.len()
        }
        _rail(pages)
      }
      _grip("rail")
      _grip("notes")
      _notes()
      let download = if pdf == none { none } else if pdf == auto { auto } else { pdf }
      _bar(pdf: download)
      _laser(trail: laser.trail)
      _help(version: version, build: datetime.today().display())
      _settings()
      _speaker(pdf: download)
      html.elem("script", "const vitMarks = " + json.encode(marks.table) + ";")
      // what the drawings declared about themselves, carried back out of the
      // frames they were written in: the deck emits them, and never reads them
      _tween.declarations()
      // the paths are the package's: build.mjs (`npm run build`) puts web/
      // minified beside this file in dist/<version>/, and this file compiles
      // only from there
      // First, and before the drawings' own elements upgrade: it moves every
      // region into the element placed for it, a move and not a measurement,
      // so it runs while the document is still being parsed and nothing has
      // been painted.
      html.script(read("web/hoist.min.js"))
      html.script(_tween.js)
      html.script(read("web/runtime.min.js"))
      // the player's own chrome, written against the deck's surface alone
      html.script(id: "vit-chrome", read("web/chrome.min.js"))
    } else { body }
  }
}

/// A document that is a deck: the page it is laid out on, the text it is set
/// in, the title it goes by, and then the player around it. One compile gives
/// the PDF, one with `--features html` the HTML; side by side under one name,
/// the toolbar's download link finds the PDF.
///
/// `#show: deck.with(title: "…")`. Everything the player takes may be named
/// here too and is passed straight on. The arguments only `deck` takes are the
/// ones that make it a document rather than a player.
/// -> content
#let deck(
  /// Document title.
  /// -> str
  title: "vit",
  /// Layout width. The page's size on the PDF side, and the player's layout on
  /// the HTML side: one figure, given once, and both sides take it from here.
  /// -> length
  width: 1280pt,
  /// Layout height.
  /// -> length
  height: 720pt,
  /// How far the layout is held off the edge of the page: the PDF's page margin
  /// and every frame's inset alike, from this one figure.
  /// -> length | dictionary
  margin: 60pt,
  /// Layout background: `page(fill:)` on the PDF side, and the ground the
  /// stylesheet paints under the slides and thumbnails on the HTML side:
  /// identical on both, and independent of the chrome theme.
  /// -> color
  fill: rgb("#111318"),
  /// Content behind the page. Forwarded to `page(background:)` on the PDF
  /// side, and placed behind each `html.frame` on the HTML side.
  /// -> none | content
  background: none,
  /// Font stack, glyph-by-glyph fallback in order. The default carries a CJK
  /// family for a reason: with a Latin family alone, CJK text falls back glyph
  /// by glyph to whatever system family has the glyph, and weights differ
  /// within one line.
  /// -> array
  font: ("DejaVu Sans", "Noto Sans CJK SC"),
  /// The player's settings, handed on untouched.
  /// -> arguments
  ..rest,
  /// The pages.
  /// -> content
  body,
) = {
  assert(rest.pos().len() == 0, message: "deck takes the pages as its body, not as positional arguments")
  set document(title: title)
  set text(size: 26pt, fill: rgb("#d5d9e2"), font: font)
  context {
    // The page is the paged target's alone: an HTML export has none, ignores the
    // rule and says so, and the player is told the same numbers either way.
    set page(width: width, height: height, margin: margin, fill: fill, background: background) if target() != "html"
    player(width: width, height: height, margin: margin, fill: fill, background: background, ..rest.named(), body)
  }
}

/// Frames from one description, written once. `reveal(3, (step, at) => …)`
/// renders the body once per frame (`step` is which frame it is, 1 to
/// `count`), and `at(from, value)` is `value` from frame `from` on. Before then
/// it holds `value`'s space if `value` is content, so the layout never moves
/// and nothing jumps, and is `none` otherwise, which is how a stroke or a fill
/// is switched off:
///
/// ```typ
/// slide(..reveal(2, (step, at) => diagram({
///   node((0, 0), $A$)
///   node((1, 0), at(2, mark("b", transition: "zoom")[$B$]))
///   edge((0, 0), (1, 0), at(2, $f$), "->", stroke: at(2, 1pt))
/// })))
/// ```
///
/// Everything is written where it belongs, each part says when it arrives, and
/// because what has not arrived still takes its space, every frame is laid out
/// identically. That is what lets the marks morph instead of the page
/// re-flowing under them.
/// -> array
#let reveal(
  /// How many frames.
  /// -> int
  count,
  /// Called once per frame with the frame's number and `at`.
  /// -> function
  body,
) = range(1, count + 1).map(step => body(step, (from, value) => {
  if step >= from { value } else if type(value) == content { veil(value) } else { none }
}))

/// Whether a layer is a drawing library's objects rather than content that is
/// laid out as it is: not content at all (a CeTZ body is code), or content
/// that starts with metadata, which is what fletcher's `node` and `edge` are.
/// A library reads its objects out of its body, so nothing can be put among
/// them (fletcher refuses what is not a node or an edge), and the layer is
/// anchored by what the library lays out for it instead.
/// -> bool
#let _library(
  /// -> any
  layer,
) = {
  if type(layer) != content { return true }
  let first = layer
  while true {
    let kind = repr(first.func())
    if kind == "sequence" {
      let children = first.children.filter(child => repr(child.func()) not in ("space", "linebreak", "parbreak"))
      if children.len() == 0 { return false }
      first = children.first()
    } else if kind == "styled" {
      first = first.child
    } else {
      break
    }
  }
  first.func() == metadata
}

/// A layer that is content, with the corner of every box and block in it
/// recorded from inside it, as this layer's own. A point placed in a box is in
/// the box's own frame, wherever the line puts the box; a point put down in
/// the line itself is not: at the start of a paragraph Typst takes it out of
/// the line to the top, and anywhere else it is on the baseline, so the same
/// point would land in two places on two frames. The box is rebuilt with the
/// fields it was given and a placed record in front of its body, which takes
/// no room; a box with a label (a mark's, or one rebuilt already) is left as
/// it is. Measured not to move a glyph or a path.
/// -> content
#let _cornered(
  /// The stack's key.
  /// -> str
  key,
  /// The layer's place in the stack.
  /// -> int
  index,
  /// -> content
  body,
) = {
  let rebuild(element, it) = {
    let fields = it.fields()
    if "label" in fields { return it }
    let inside = fields.remove("body", default: none)
    let corner = place(top + left, [#metadata((stack: key, layer: index))<vit-box>])
    [#element(..fields, { corner; inside })<vit-cornered>]
  }
  show box: it => rebuild(box, it)
  show block: it => rebuild(block, it)
  body
}

/// Where what a drawing library lays out for a layer lands: a record at every
/// shape, image and equation in `body`. A library places each thing it draws
/// on its own (CeTZ puts each in a `place` of its own), so a record in front
/// of one is where that thing is, on every frame. Text is left alone: a record
/// between two runs of text splits them, and they are set differently. What is
/// recorded here was measured not to move a glyph or a path, and it is
/// recorded on paper as in the browser, so both lay out the same thing.
/// -> content
#let _drawn(
  /// -> content
  body,
) = {
  let record(kind, it) = [#metadata((kind: kind))<vit-drawn>#it]
  show curve: it => record("curve", it)
  show line: it => record("line", it)
  show rect: it => record("rect", it)
  show square: it => record("square", it)
  show circle: it => record("circle", it)
  show ellipse: it => record("ellipse", it)
  show polygon: it => record("polygon", it)
  show image: it => record("image", it)
  show math.equation: it => record("equation", it)
  body
}

/// Layers of one drawing. Each layer is a part of it (the nodes and edges of
/// a diagram that arrive together, say), `none` until it arrives, and `draw`
/// makes the drawing out of all of them. What the page shows is the drawing as
/// a whole, laid out as a whole: the same on paper and in the browser, and the
/// same as it would be without layers.
///
/// ```typ
/// layers("pb", draw: parts => diagram(parts.join()), hide: fletcher.hide,
///   square,
///   if step >= 3 { cone },
/// )
/// ```
///
/// Each layer is a mark of its own (`key-1`, `key-2`, …), so it keeps its
/// identity from frame to frame: when the cone arrives, the square that was
/// there glides to where it now sits as one picture, and the cone comes in as
/// another. A mark of its own is a picture of its own, so each layer is laid
/// out as the whole drawing with the other layers hidden, and the copies are
/// stacked at one origin. Every copy is the same layout, so each part is drawn
/// once, where the drawing puts it, and nothing is moved or read back.
///
/// A layer on two frames has a different box on each when the drawing around
/// it grew or shrank, and the deck holds it by an anchor while it glides. The
/// deck finds one itself: the corner of the first box, block or mark in a layer
/// that is content, and the first thing a drawing library lays out for a layer
/// of its objects. Each layer has its own, so layers may arrive and leave in
/// any order. `anchor` chooses it instead: where the layer's own layout
/// changes and only the point it is held by can stay put, and for a layer
/// that is running text, which has no corner to be held by and says so at
/// compile time. Copies not laid out alike stop the compile too.
/// -> content
#let layers(
  /// Names the stack; each layer's mark key is this and its place in it.
  /// -> str
  key,
  /// The layers, back to front: parts of one drawing, `none` for one that has
  /// not arrived.
  /// -> content | none
  ..parts,
  /// Makes the drawing out of the layers, given as an array in the order they
  /// were given (`none` where one has not arrived). It draws nothing of its
  /// own, since whatever it draws is in every copy.
  /// -> function
  draw: parts => parts.join(),
  /// Hides a layer in the other layers' copies. It has to keep the layout
  /// exactly and leave no ink: `veil` for content, and for the objects of a
  /// drawing library, which it reads out of its body, the library's own
  /// (`fletcher.hide`).
  /// -> function
  hide: veil,
) = {
  let given = parts.pos()
  let library = given.map(layer => layer != none and _library(layer))
  let prepared = given.enumerate().map(((index, layer)) => {
    if layer == none or library.at(index) { layer } else { _cornered(key, index, layer) }
  })
  // where, in the order given, the layers that have arrived are
  let arrived = given.enumerate().filter(((_, layer)) => layer != none).map(((index, _)) => index)
  if arrived.len() == 0 { return }
  let name(index) = key + "-" + str(index + 1)
  // One layer's copy: the whole drawing, every other layer hidden, and first
  // what the layer is, for the deck to know how to anchor it.
  let copy(index) = {
    [#metadata((stack: key, layer: index, library: library.at(index)))<vit-layer>]
    let drawing = draw(prepared.enumerate().map(((other, layer)) => {
      if layer == none or other == index { layer } else { hide(layer) }
    }))
    if library.at(index) { _drawn(drawing) } else { drawing }
  }
  context {
    let start = here()
    box({
      for index in arrived.slice(0, -1) {
        place(top + left, mark(name(index), stack: (key, index), copy(index)))
      }
      mark(name(arrived.last()), stack: (key, arrived.last()), copy(arrived.last()))
    })
    // What is wrong with the stack stops the compile, from a context of its
    // own that holds none of the records it reads (see `_marks`).
    if arrived.len() > 1 {
      context {
        let records = query(selector.or(
          <vit-mark>, <vit-mark-end>, <vit-layer>, <vit-anchor>, <vit-box>, <vit-drawn>,
        ).after(start).before(here()))
        let errors = _stacks(records.map(record => (
          label: record.label,
          value: record.value,
          at: record.location().position(),
        )))
        assert(errors.len() == 0, message: errors.at(0, default: ""))
      }
    }
  }
}

/// Frames that accumulate. `build(first, second, third)` is three frames
/// (`first`, then `first` and `second`, then all three), so what stays on the
/// page is written once and the source reads as what each step adds:
///
/// ```typ
/// slide(title: "Cauchy sequences", ..build(
///   definition,
///   [#v(14pt) #theorem],
///   [#v(14pt) #proof],
/// ))
/// ```
///
/// Content in, content out, so it builds the body of a drawing just as well:
/// `..build(cospan, square, cone).map(diagram)`.
/// -> array
#let build(
  /// The parts, in the order they appear.
  /// -> content
  ..parts,
) = {
  let accumulated = []
  let frames = ()
  for part in parts.pos() {
    accumulated += part
    frames.push(accumulated)
  }
  frames
}
