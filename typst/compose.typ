// Frames and drawings composed from parts: `reveal` and `build` make a page's
// frames out of one description, and `layers` makes one drawing out of parts
// that arrive one by one. Also what a stack of layers recorded about itself,
// which `layers` checks on its own and the player reads to anchor a layer.

#import "elements.typ": mark, veil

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
