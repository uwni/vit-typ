// What a document writes for pages and frames (`slide`, `turning`, counters,
// `medium`, `passthrough`), re-exporting `mark`, `veil`, and `anchor` from
// `marks.typ`. Each element is declared with elembic; whether a frame becomes a
// bundle SVG document or a PDF page is decided here, where it is displayed.

#import "deps.typ": _elembic, _prefix
#import "transitions.typ": _pair, _slide-effects
#import "marks.typ": anchor, mark, veil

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
  prefix: _prefix,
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

/// Pass an SVG to the browser as a separate file. The bundle stores its
/// original bytes once under `assets/<name>`. Each frame reserves the
/// picture's place and the player inserts the SVG there, so its animations
/// run and its elements can be inspected and styled.
///
/// ```typ
/// #passthrough("field.svg", image(path("field.svg")), paper: image(path("field.pdf")))
/// ```
///
/// Construct the path in the document so the package can read the same file.
/// For generated SVG, use `image(data, format: "svg")` with SVG bytes.
/// Give the SVG a width and height. To scale a drawing, scale the whole
/// call so the browser and paper share the transform.
/// -> content
#let passthrough(
  /// The file's name under `assets/`, ending in `.svg`: one name, one file.
  /// -> str
  name,
  /// An SVG image constructed from a `path` or bytes.
  /// -> content
  picture,
  /// What the PDF and notes show. `auto` uses the supplied image.
  /// -> auto | content
  paper: auto,
) = {
  assert(
    type(name) == str and name.match(regex("^[A-Za-z0-9_][A-Za-z0-9_.-]*\.svg$")) != none,
    message: "passthrough: the name is a file name ending in .svg, of letters, digits, _, . and -: " + repr(name),
  )
  assert(
    type(picture) == content and picture.func() == image,
    message: "passthrough: pass an SVG image, e.g. image(path(\"field.svg\"))",
  )
  let source = picture.source
  assert(
    type(source) in (path, bytes),
    message: "passthrough: use image(path(\"field.svg\")) so vit can read the file relative to your document",
  )
  _elembic.get(get => if target() != "html" and get(_stage).browser {
    let data = if type(source) == bytes { source } else { read(source, encoding: none) }
    // Nothing is drawn: the box is the picture's own, hidden, and its label
    // names the file the browser puts into it. The bytes ride on a record,
    // which only the player reads, to write each file once (`player`); the
    // name rides on another, which says which frames show it (`_regions`).
    [#metadata((name: name, data: data))<vit-asset-data>#metadata(name)<vit-asset>#box(hide(picture))#label("vit-asset:" + name)]
  } else if paper == auto { picture } else { paper })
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

/// The pages before this one, counted where the frames are laid out (among the
/// bundle's documents, where each frame is filed, or on paper). Its final value
/// is also how many pages the deck has (`page-count`).
///
/// What it says is read, by Typst: a frame's file is its document, which a
/// link to an element on the frame resolves to and whose pages a page number
/// counts, and a document counts its own pages, so each frame's page counter
/// is set to its page's number (see `frame-number`). On the document's first pass every
/// count is empty (every page named the first, every page counter starting
/// at 1), so a deck that links to an element on another page, or shows a page
/// number, settles a pass after one that does neither.
#let _filed = counter("vit-filed-pages")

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
  prefix: _prefix,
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
    let _ = _slide-effects(it)
    // The layout a frame is cut to is the document's page. All a page needs to
    // know is that there is a deck at all, and that is a field a set rule
    // filled, not an answer.
    assert(
      it.inside or target() == "paged",
      message: "a slide belongs to a deck: `deck` or `player` turns its frames into the bundle's drawings and the player around them",
    )
    if target() == "bundle" {
      // Each frame is a document of the bundle: a page of its own, exported as
      // an SVG. The page is the frame's one layout; the player loads the file
      // from manifest.json. A document counts its own pages, so each frame's
      // page counter is set to its page's number, and its place on the page
      // beside it, before anything on it is drawn (see `frame-number`).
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
  let _ = _pair(transition)
  assert(scope.named().len() == 0 and scope.pos().len() <= 1, message: "turning takes a transition and, optionally, the pages it applies to")
  // The rules its settings need are written by the player, from what each page
  // resolved to, so setting the field any other way
  // (`elembic.set_(slide, turn: …)`) is the same thing.
  let rule = _elembic.set_(slide, turn: transition)
  if scope.pos().len() == 0 { rule } else { rule(scope.pos().first()) }
}
