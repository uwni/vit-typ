// Tables collected from Typst's frame documents for the HTML player.
#import "@preview/elembic:1.1.1" as _elembic
#import "elements.typ": slide
#import "transitions.typ": _pair, _bundles, _rule
#import "compose.typ": _anchor, _layer, _noted

/// How many steps every frame of the document has, in document order. A step
/// is one press: the drawings on a frame step together, so the frame's count
/// is the longest of them; a drawing that plays itself is not stepped, and one
/// inside another's states is a node, not a drawing. Said out here because a
/// frame is a document of its own, which the HTML only knows through a query.
/// The frames are the bundle's documents before the HTML's, so `end`, where
/// the HTML starts, is where they end.
#let _steps(
  /// -> location
  end,
) = {
  let counts = ()
  for record in query(selector.or(<vit-frame>, <tween-steps>).before(end)) {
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
/// is empty. Nothing reads the stylesheet back, so that costs no pass. They
/// are the HTML's own pages, those after `start` (see `player`).
/// -> str
#let _sheet(
  /// The marks' bundles, from `_marks`.
  /// -> array
  sets,
  /// Where the HTML starts.
  /// -> location
  start,
) = {
  let all = sets
  for fields in _elembic.query(slide, after: start).map(_elembic.fields) {
    let own = _pair(fields.transition)
    let effects = if own == none { _pair(fields.turn) } else { own }
    if effects != none { for bundle in _bundles(effects) { if bundle not in all { all.push(bundle) } } }
  }
  all.map(bundle => _rule(bundle.role, bundle.settings)).join("")
}

/// The regions of one frame, from the records its page put down, in the order
/// the page laid them out: one walk over what is nested in what, and where it
/// landed. A region's corner is where the page put it, a layer of a stack too
/// (its copies are laid out at one origin, see `layers`), and a layer carries
/// where its anchor landed, for the browser to hold it by when it glides.
///
/// A region is listed when its far corner comes, so a mark nested in another
/// is listed before it; a declaration of `waapi.animate` is listed where it is
/// declared and given its corners as they come.
/// -> array
#let _placed(
  /// The frame's records, `<vit-mark>` and the rest, in the order the page put
  /// them down.
  /// -> array
  records,
) = {
  let placed = ()
  let open = ()
  // The declarations whose box is open, as their places in `placed`: a mark or
  // another declaration inside the box is listed before the box's far corner
  // comes, so the corners go to the entry they were put down for, not to the
  // last one.
  let boxes = ()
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
        placed.push((
          kind: "mark",
          value: region.value,
          at: region.at,
          size: (width: to.x - region.at.x, height: to.y - region.at.y),
          anchor: if region.layer == none { none } else { _anchor(region.layer) },
        ))
      }
    } else if record.label == <waapi-decl> and record.value.placed {
      boxes.push(placed.len())
      placed.push((
        kind: "declaration",
        value: record.value,
        at: none,
        size: none,
      ))
    } else if record.label == <waapi-at> and boxes.len() > 0 {
      // the corner of the declaration just recorded: it comes right after it
      placed.at(boxes.last()).at = record.location().position()
    } else if record.label == <waapi-end> and boxes.len() > 0 {
      // and its far corner, after the body and whatever was recorded in it
      let index = boxes.pop()
      let to = record.location().position()
      let at = placed.at(index).at
      placed.at(index).size = (width: to.x - at.x, height: to.y - at.y)
    }
  }
  placed
}

/// Every region the frames laid out, as the table the browser places them by:
/// an id for each, and where the page drew it. View Transitions ignore a
/// `view-transition-name` on an SVG child and Web Animations keyframes are CSS,
/// so a region that has to morph or move has to be a CSS box of its own. The
/// browser makes that box from the region's row and moves the group the SVG
/// export wrote for the region into it (web/hoist.js): the region is laid out
/// once, by its frame's page, and moved, never drawn again. Laid out a second
/// time it would be in the document a second time, stepping every counter in
/// it again and taking the document a pass longer to settle.
///
/// The id is the region as both sides can name it: `frame label n`, the
/// frame's place in the deck, the label its box carries (`vit:key` for a mark,
/// the tag for a `waapi.animate` declaration), and which of that label's
/// regions on the frame it is, both counted from 0 in the order the page laid
/// them out. The browser reads the same three off the frame's drawing, where
/// the SVG export wrote one labelled group per region, in the same order.
///
/// A row is two boxes in the page's own units, where the page drew the region:
/// `at`, its corner, is where the rail draws it into a thumbnail, and `box`,
/// corner and size, is what the browser writes on the element's `viewBox`,
/// which cuts the region's ink out of the page's coordinates, so the ink is
/// drawn once, where it is. A layer of a stack adds `anchor`, the point it is
/// held by while it glides, and a declaration its `spec`. The page's size is
/// the drawing's own `viewBox`: the browser places each element in percent of
/// it, so nothing here is told how big a page is.
///
/// The frames are the bundle's documents before the HTML's, so `end`, where
/// the HTML starts, is where their records end; a record belongs to the frame
/// whose marker it falls after. One query for the whole deck, not one per
/// frame: a walk from the start of the document on every frame makes a
/// deck's compile grow with the square of its length.
///
/// The same walk counts, frame by frame, the declarations that get no element
/// (`tween(play:)`'s): tween hands their pointers over as one list for the
/// whole deck (`declarations`), and the browser, which puts the frames'
/// drawings in as their files come and not in order, finds a frame's own
/// among them by how many the frames before it have (`plays`, written on
/// `.vit-deck` beside the steps). The deck counts them in records it walks
/// anyway, so tween is told nothing about frames. And it lists, frame by
/// frame, the pictures passed through that the frame shows (`pictures`, by
/// frame, only the frames that show any), so the browser can ask for a
/// frame's pictures with the frame, not once the frame's file has said them.
/// -> dictionary
#let _regions(
  /// -> location
  end,
) = {
  let frames = ()
  let records = query(selector.or(
    <vit-frame>, <vit-mark>, <vit-mark-end>, <vit-layer>, <vit-anchor>, <vit-box>, <vit-drawn>,
    <waapi-decl>, <waapi-at>, <waapi-end>, <vit-asset>,
  ).before(end))
  for record in records {
    if record.label == <vit-frame> { frames.push(()) } else if frames.len() > 0 { frames.at(-1).push(record) }
  }
  let table = (:)
  let plays = ()
  let pictures = (:)
  for (frame, records) in frames.enumerate() {
    plays.push(records.filter(record => record.label == <waapi-decl> and not record.value.placed).len())
    let shown = records.filter(record => record.label == <vit-asset>).map(record => record.value).dedup()
    if shown.len() > 0 { pictures.insert(str(frame), shown) }
    // how many regions of each label the frame has listed so far
    let listed = (:)
    for region in _placed(records) {
      let value = region.value
      let label = if region.kind == "mark" { "vit:" + value.key } else { value.tag }
      let occurrence = listed.at(label, default: 0)
      listed.insert(label, occurrence + 1)
      let row = (
        at: (region.at.x, region.at.y).map(coordinate => str(coordinate.pt())).join(" "),
        box: (region.at.x, region.at.y, region.size.width, region.size.height)
          .map(distance => str(distance.pt()))
          .join(" "),
      )
      if region.kind == "mark" {
        if value.stack != none and region.anchor != none {
          row.insert("anchor", str(region.anchor.x.pt()) + " " + str(region.anchor.y.pt()))
        }
      } else {
        // the declaration's own element is the box the keyframes move, and it
        // starts itself once the browser has moved the box into it
        row.insert("spec", json.encode(value.spec, pretty: false))
      }
      table.insert(str(frame) + " " + label + " " + str(occurrence), row)
    }
  }
  (table: table, plays: plays, pictures: pictures)
}
