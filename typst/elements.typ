// What a document writes: the pages and their frames, the marked regions,
// and what hides or anchors them. Each is an elembic element; what a frame is
// in the browser (a document of the bundle) and on paper (a page) is decided
// here, where the frame is displayed.

#import "@preview/elembic:1.1.1" as _elembic
// Once tween is published, replace the next line with #import "@preview/tween:0.1.0" as _tween
#import "@local/tween:0.1.0" as _tween
#import "transitions.typ": _bundles, _checked, _frame, _pair, _types

/// One frame of a page, as the deck lays it out: one picture, and one page,
/// laid out by Typst's own page layout under the document's `set page`. On
/// paper it is a page of the PDF; in a bundle it is the only page of an SVG
/// document of its own (see `slide`), which the browser loads into the deck.
/// The frame's marker goes first either way: a record belongs to the frame
/// whose marker it falls after, and nothing is counted.
///
/// Where it is drawn is a field, `browser`: inside a frame `target()` says
/// paged on both, since a frame is a page wherever it goes, so the deck says
/// which, for every frame of a bundle at once (`player`), and `medium` reads
/// it.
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
    _elembic.field("browser", bool, default: false, doc: "Drawn for the browser: a document of the bundle, not a page of the PDF. Only `player` sets it."),
  ),
  display: it => {
    [#metadata(none)<vit-frame>]
    block(width: 100%, height: 100%, it.body)
    pagebreak(weak: true)
  },
)

/// What differs between the browser and paper: `browser` in the browser deck
/// (every frame of the bundle, and the notes and captions around them),
/// `paper` in the PDF.
///
/// ```typ
/// #medium(browser: [Press → to go on.], paper: [Turn the page.])
/// ```
///
/// Inside a frame `target()` says paged on both, since a frame is a page
/// wherever it goes; the deck knows where the frame is drawn, and says so as a
/// field of the frame, set for all of them at once. A field set for a scope is
/// a style, there on the document's first pass as on its last, so asking costs
/// no pass, where a state would answer only from the second.
/// -> content
#let medium(
  /// What the browser deck shows.
  /// -> content
  browser: none,
  /// What the PDF shows.
  /// -> content
  paper: none,
) = _elembic.get(get => if target() == "html" or get(_stage).browser { browser } else { paper })

/// A picture passed through to the browser as a file of its own. Its bytes go
/// into the bundle as they are, as `assets/<name>` beside `frames/`, once
/// however many frames show it, and the browser puts the text into each
/// frame's drawing where the picture stands. The frame holds only an empty box
/// of the picture's size: an `image` in a frame is written into the frame's
/// file as base64, once for every frame it is on.
///
/// ```typ
/// #passthrough("field.svg", read("field.svg", encoding: none), paper: image("field.pdf"))
/// ```
///
/// The picture is its own size, as an `image` of it is (`scale` it to have it
/// smaller): the browser puts the text in at the box's corner, and what is
/// above the box in the drawing places and scales it there. It goes in as SVG
/// of the drawing's own, so what it animates runs, and its elements can be
/// inspected and styled; so it is an SVG, which says its size (`width` and
/// `height`). The deck reads the file and passes its bytes: a package cannot
/// read a document's files. On paper, and in the notes, it is `paper`, by
/// default the same picture as an `image`.
/// -> content
#let passthrough(
  /// The file's name under `assets/`, ending in `.svg`: one name, one file.
  /// -> str
  name,
  /// The SVG, as `read(…, encoding: none)` gives it.
  /// -> bytes
  data,
  /// What the PDF shows; `auto` is the picture itself as an `image`.
  /// -> auto | content
  paper: auto,
) = {
  assert(
    type(name) == str and name.match(regex("^[A-Za-z0-9_][A-Za-z0-9_.-]*\.svg$")) != none,
    message: "passthrough: the name is a file name ending in .svg, of letters, digits, _, . and -: " + repr(name),
  )
  assert(type(data) == bytes, message: "passthrough: the picture is its bytes, as read(…, encoding: none) gives them")
  let picture = image(data, format: "svg")
  let still = if paper == auto { picture } else { paper }
  _elembic.get(get => if target() != "html" and get(_stage).browser {
    // Nothing is drawn: the box is the picture's own, hidden, and its label
    // names the file the browser puts into it. The bytes ride on a record,
    // which only the player reads, to write each file once (`player`); the
    // name rides on another, which says which frames show it (`_regions`).
    [#metadata((name: name, data: data))<vit-asset-data>#metadata(name)<vit-asset>#box(hide(picture))#label("vit-asset:" + name)]
  } else { still })
}

/// Where a frame's drawing is in the bundle: `frames/<page>.<frame>.svg`, the
/// page's place in the deck and the frame's in the page, both from 1. One
/// function, for the document that writes the file and for the section that
/// loads it.
/// -> str
#let _file(
  /// -> int
  page,
  /// -> int
  frame,
) = "frames/" + str(page) + "." + str(frame) + ".svg"

/// The pages before this one, counted where the deck is laid out: once where
/// the frames are (among the bundle's documents, where each frame is filed,
/// or on paper), and once in the HTML, where each frame is loaded. Two
/// counters, because the bundle lays the deck out twice (see `player`) and
/// each layout counts its own pages; they count the same pages in the same
/// order. The first is also how many pages the deck has (`page-count`).
///
/// What they say is read, by Typst: a frame's file is its document, which a
/// link to an element on the frame resolves to and whose pages a page number
/// counts, and a document counts its own pages, so each frame's page counter
/// is set to its page's number (see `frame-number`). On the document's first pass every
/// count is empty (every page named the first, every page counter starting
/// at 1), so a deck that links to an element on another page, or shows a page
/// number, settles a pass after one that does neither.
#let _filed = counter("vit-filed-pages")
#let _loaded = counter("vit-loaded-pages")

/// A frame's place on its page, counted beside the page counter (which Typst
/// keeps to one level): m for the m-th of a page's frames, 0 on a page that
/// has one. Set before each frame is drawn, on paper as in the browser.
#let _placed = counter("vit-frame")

/// The number of the frame being laid out: `(n,)` on a page of one frame,
/// `(n, m)` for the m-th frame of the n-th page. A frame is not a page:
/// `counter(page)` counts pages, on paper as in the browser, and the frame's
/// place on its page is counted beside it, so the PDF and the deck give a
/// frame the same number. `numbering("1.1", ..frame-number())` writes it.
/// Needs context.
/// -> array
#let frame-number() = {
  let n = counter(page).get().first()
  let m = _placed.get().first()
  if m > 0 { (n, m) } else { (n,) }
}

/// How many pages the deck has, the same on paper and in the browser, where
/// `counter(page).final()` is the frame's own number: each frame is a document
/// of its own there, and a document counts its own pages. Counted as the
/// pages are laid out, not read off a page, so what shows it waits for
/// nothing but the count, which settles with the deck's own answers: it costs
/// the browser no pass, and paper no more than Typst's own page total does.
/// Needs context.
/// -> int
#let page-count() = _filed.final().first()

/// One page. In the browser each frame is a page of its own, exported as an
/// SVG document of the bundle (hence pixel-identical to the PDF); on the PDF
/// side a page.
///
/// Several bodies are *frames of the same page*: navigation walks them one by
/// one, the overview merges them into one thumbnail with dots for the
/// positions. Frames still transition with View Transitions, so "the second
/// frame has one more line" is an element-level interpolation, not a page
/// jump. Nor is a frame a page to count: the m-th frame of the n-th page is
/// numbered n.m, on paper as in the browser (see `frame-number`).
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
/// The layout a page is cut to is *not* a field: it is the document's page
/// (`set page`, which `deck` writes), and every frame is laid out as that page
/// by Typst itself. Nothing reads it back as an answer: a state or a query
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
    // The layout a frame is cut to is the document's page. All a page needs to
    // know is that there is a deck at all, and that is a field a set rule
    // filled, not an answer.
    assert(
      it.inside or target() == "paged",
      message: "a slide belongs to a deck: `deck` or `player` turns its frames into the bundle's drawings and the player around them",
    )
    if target() == "bundle" {
      // Each frame is a document of the bundle: a page of its own, exported as
      // an SVG. The page is the frame's one layout; the HTML loads the file.
      // A document counts its own pages, so each frame's page counter is set
      // to its page's number, and its place on the page beside it, before
      // anything on it is drawn (see `frame-number`).
      let number = _filed.get().first() + 1
      let count = it.frames.len()
      for (index, body) in it.frames.enumerate() {
        document(_file(number, index + 1), {
          counter(page).update(number)
          _placed.update(if count > 1 { index + 1 } else { 0 })
          _stage(body)
        })
      }
      _filed.step()
    } else if target() == "html" {
      let page = _loaded.get().first() + 1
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
          // deck (see `_sheet`). The page is empty here: its drawing is the
          // frame's own file, which the browser puts into it (web/frames.js).
          it
            .frames
            .enumerate()
            .map(((index, _)) => html.elem(
              "section",
              attrs: attributes(index),
              html.elem("div", attrs: (class: "vit-page", "data-src": _file(page, index + 1))),
            ))
            .join()
          // notes are hidden inside the group (CSS display:none); the runtime
          // reads innerHTML
          if it.note != none { html.elem("aside", attrs: (class: "vit-note"), it.note) }
        },
      )
      _loaded.step()
    } else {
      // The page counted where its frames are laid out (see `_filed`), before
      // them, where the first frame's marker goes: in front of the page, never
      // after the deck's last one.
      _filed.step()
      // On paper every frame is a sheet, and the page counter steps at every
      // sheet. A frame after the first is still its page's, so its step is
      // taken back, and its place on the page is counted beside it.
      let count = it.frames.len()
      for (index, body) in it.frames.enumerate() {
        if index > 0 { counter(page).update(n => n - 1) }
        _placed.update(if count > 1 { index + 1 } else { 0 })
        _stage(body)
      }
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
/// the last state (the finished figure, like a handout). In the browser the
/// other states are stacked on the first state's box (`place`, taking no layout
/// space) in the frame's drawing, and hidden by the runtime as data.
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
