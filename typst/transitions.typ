// What a transition is: the effects and their names, a transition as a pair
// of sides with settings, and the structured setting bundles that the browser
// player turns into View Transition CSS rules. Static base effect rules live
// in web/effects.css (bundled into web/deck.css); compile-time validation
// reads the `--vit-*` knob names directly from web/deck.css so the two sides
// never drift out of sync.

/// Effect names. One is an effect for both sides of a transition; a pair
/// `(enter:, leave:)` names the two sides separately. `"fade"` cross-fades;
/// `"slide"` pushes horizontally (forward, the new page comes in from the
/// right and the old one leaves to the left); `"rise"` pushes vertically (in
/// from the bottom). A page is pushed by the width or height of the screen
/// and is gone when it arrives; a mark is pushed by its own size, so it fades as
/// it travels instead of vanishing beside where it started. `"zoom"` scales
/// about the centre (the new one shrinks
/// into place from three times its size, fading in, the old one grows away,
/// fading out) with the screen as the focal plane.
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
/// beside the effects belong to the whole transition; settings inside a side
/// belong to that side alone and beat the shared ones. `duration` is
/// milliseconds, `easing` is four numbers of a cubic Bézier, `zoom` sets the
/// starting scale, `push` sets travel distance, and `fit` / `anchor` control
/// assembly morph framing.
/// -> array
#let transitions = ("fade", "slide", "rise", "zoom", "wipe-left", "wipe-right", "wipe-up", "wipe-down", "none")

/// The four numbers of a cubic Bézier, as `deck(easing:)` takes them.
#let _bezier(easing) = assert(
  type(easing) == array and easing.len() == 4 and easing.all(number => type(number) in (int, float)),
  message: "easing must be the four numbers of a cubic Bézier, like (0.32, 0.72, 0, 1)",
)

/// What a transition may set, read out of the bundled stylesheet (which
/// imports layout.css and effects.css): the knobs are the `--vit-` variables
/// it reads, so the vocabulary is defined once, where the effects are.
/// -> dictionary
#let _knobs = {
  let knobs = (:)
  for match in read("web/deck.css").matches(regex("var\(\s*--vit-([a-z0-9-]+)")) {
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
/// `(enter:, leave:)` names them separately; `none` stays `none`.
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
/// frames, a `view-transition-class` on a mark.
/// -> str
#let _tag(
  /// -> none | str
  role,
  /// -> dictionary
  settings,
) = {
  (
    "set-"
      + if role != none { role + "-" }
      + settings.pairs().sorted(key: ((name, _)) => name).map(((name, value)) => name + "-" + value).join("-")
  )
    .replace(regex("[^A-Za-z0-9-]+"), "-")
    .trim("-", at: end)
}

/// Every bundle a transition carries: the settings of the whole and of each side.
/// -> array
#let _bundles(
  /// -> dictionary
  pair,
) = (
  (if pair.settings.len() > 0 { ((role: none, settings: pair.settings),) } else { () })
    + (if pair.enter.settings.len() > 0 { ((role: "enter", settings: pair.enter.settings),) } else { () })
    + (if pair.leave.settings.len() > 0 { ((role: "leave", settings: pair.leave.settings),) } else { () })
)

/// A transition as the words the browser keys its rules on: `enter-<effect>
/// leave-<effect>`, then the tag of each bundle of settings it carries.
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

/// Validate a transition pair where it is written so any mistake fails on
/// every pass rather than being delayed inside a query context.
/// -> none | dictionary
#let _checked(
  /// -> none | dictionary
  pair,
) = {
  if pair != none {
    for bundle in _bundles(pair) {
      let _ = _tag(bundle.role, bundle.settings)
    }
  }
  pair
}

/// Between frames of one page the layout stays put and changes incrementally,
/// so the page cross-fades and elements enter and leave by `mark(transition:)`.
/// -> dictionary
#let _frame = _pair("fade")
