// Marked regions, hiding them without dropping layout (`veil`), and anchoring
// gliding layers (`anchor`). Separated from slides/frames in `elements.typ`.

#import "@preview/elembic:1.1.1" as _elembic
// Once tween is published, replace the next line with #import "@preview/tween:0.1.0" as _tween
#import "@local/tween:0.1.0" as _tween
#import "transitions.typ": _bundles, _checked, _pair, _types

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
/// the last state (the finished figure, like a handout). In the browser the
/// other states are stacked on the first state's box (`place`, taking no layout
/// space) in the frame's drawing, and hidden by the runtime as data.
///
/// With `tween(play:)` the same states are played over time instead of
/// stepped; the drawing says so itself and the deck only carries the word.
///
/// The inner `box` is required: what says where the region is and how big it
/// is is a pair of points placed in its two corners, and only something with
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
  count: none,
  fields: (
    _elembic.field("key", str, required: true, doc: "The name: letters, digits, _ and -."),
    _elembic.field("body", content, required: true, doc: "What the object is."),
    _elembic.field("transition", _elembic.types.option(_elembic.types.union(str, dictionary)), default: none, folds: false, doc: "This object's own enter/leave effect; none folds it into the page."),
    _elembic.field("stack", _elembic.types.option(array), default: none, folds: false, doc: "Which stack of layers this is one of: (key, index)."),
    _elembic.field("block", bool, default: false, doc: "Hold the identity in an unbreakable block rather than a box."),
    _elembic.field("html", bool, default: false, doc: "The document is an HTML one. The deck sets it (`player`)."),
    _elembic.field("veiled", bool, default: false, doc: "Under a `veil`: keeps its place, shows nothing, gets no element."),
  ),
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
    let hold = if it.block { std.block.with(breakable: false) } else { std.box }
    _elembic.get(styles => if styles(_tween.tween).nested {
      hold(body)
    } else if not it.html {
      hold({
        place(top + left, [#metadata((key: key, stack: stack, shown: not it.veiled))<vit-mark>])
        body
        place(bottom + right, [#metadata(none)<vit-mark-end>])
      })
    } else {
      let record = place(top + left, [#metadata((
        key: key,
        stack: stack,
        transition: if effects == none { none } else { _types(effects) },
        sets: if effects == none { () } else { _bundles(effects) },
        shown: not it.veiled,
      ))<vit-mark>])
      let ending = place(bottom + right, [#metadata(none)<vit-mark-end>])
      if it.veiled {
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
  display: it => _elembic.get(styles => std.box({
    place(top + left, [#metadata((shown: not styles(mark).veiled))<vit-anchor>])
    it.body
  })),
)
