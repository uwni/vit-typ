// Tables collected from Typst's frame documents for manifest.json.
#import "@preview/elembic:1.1.1" as _elembic
#import "elements.typ": _file, slide
#import "transitions.typ": _bundles, _checked, _frame, _pair, _types
#import "compose.typ": _anchor, _layer, _noted

/// Flatten a Typst string or content value into plain text for JSON metadata
/// (document title and slide rail captions).
/// -> str
#let _plain(value) = {
  if value == none { "" } else if type(value) == str { value } else if type(value) == content {
    if value.has("text") { value.text } else if value.has("children") {
      value.children.map(_plain).join()
    } else if value.has("body") {
      _plain(value.body)
    } else if value.has("child") {
      _plain(value.child)
    } else if repr(value.func()) == "space" {
      " "
    } else {
      ""
    }
  } else {
    str(value)
  }
}

/// How many steps every frame of the document has, in document order.
/// -> array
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

/// What the marks declared about themselves, by key: `(transition:)` for now.
/// Every occurrence of a key must agree; clashes are returned for the caller
/// to assert in an isolated context.
/// -> dictionary
#let _marks() = {
  let entries = (:)
  let sets = ()
  let clash = ()
  for record in query(<vit-mark>) {
    let value = record.value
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

/// Deduplicated structured transition setting bundles for the whole deck
/// (both marks and slides). The player turns these into View Transition CSS
/// rules from a safe template rather than trusting raw CSS text.
/// -> array
#let _rules(
  /// The marks' bundles, from `_marks`.
  /// -> array
  sets,
  /// Resolved slide fields in document order.
  /// -> array
  slides,
) = {
  let all = sets
  for fields in slides {
    let own = _pair(fields.transition)
    let effects = if own == none { _pair(fields.turn) } else { own }
    if effects != none {
      for bundle in _bundles(effects) {
        if bundle not in all { all.push(bundle) }
      }
    }
  }
  all
}

/// Page descriptors for manifest.json: each page carries its plain-text title
/// and its frames' relative paths, transition types, and step counts.
/// -> array
#let _pages(
  /// Resolved slide fields in document order.
  /// -> array
  slides,
  /// Frame step counts in document order, from `_steps`.
  /// -> array
  all-steps,
) = {
  let pages = ()
  let cursor = 0
  for (page-index, fields) in slides.enumerate() {
    let page = page-index + 1
    let own = _checked(_pair(fields.transition))
    let effects = if own == none { _checked(_pair(fields.turn)) } else { own }
    let frames = ()
    for frame-index in range(fields.frames.len()) {
      let transition = if frame-index > 0 {
        _types(_frame)
      } else if effects == none {
        none
      } else {
        _types(effects)
      }
      frames.push((
        src: _file(page, frame-index + 1),
        transition: transition,
        steps: all-steps.at(cursor + frame-index, default: 0),
      ))
    }
    cursor += fields.frames.len()
    pages.push((
      title: _plain(fields.title),
      frames: frames,
    ))
  }
  pages
}

/// The regions of one frame, from the records its page put down, in layout order.
/// -> array
#let _placed(
  /// -> array
  records,
) = {
  let placed = ()
  let open = ()
  let boxes = ()
  for record in records {
    if record.label == <vit-mark> {
      let at = record.location().position()
      let value = record.value
      let noted = (label: record.label, value: value, at: at)
      for index in range(open.len()) {
        if open.at(index).layer != none { open.at(index).layer = _noted(open.at(index).layer, noted) }
      }
      let layer = if value.stack == none { none } else { _layer(noted) }
      open.push((value: value, at: at, layer: layer))
    } else if record.label in (<vit-layer>, <vit-anchor>, <vit-box>, <vit-drawn>) {
      let noted = (label: record.label, value: record.value, at: record.location().position())
      for index in range(open.len()) {
        if open.at(index).layer != none { open.at(index).layer = _noted(open.at(index).layer, noted) }
      }
    } else if record.label == <vit-mark-end> {
      let region = open.pop()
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
      placed.at(boxes.last()).at = record.location().position()
    } else if record.label == <waapi-end> and boxes.len() > 0 {
      let index = boxes.pop()
      let to = record.location().position()
      let at = placed.at(index).at
      placed.at(index).size = (width: to.x - at.x, height: to.y - at.y)
    }
  }
  placed
}

/// Every region, playing tween declaration, and passthrough picture across the
/// frames before `end`, collected in a single walk.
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
  let plays = (:)
  let pictures = (:)
  for (frame, records) in frames.enumerate() {
    let frame-plays = records
      .filter(record => record.label == <waapi-decl> and not record.value.placed)
      .map(record => record.value.spec)
    if frame-plays.len() > 0 { plays.insert(str(frame), frame-plays) }
    let shown = records.filter(record => record.label == <vit-asset>).map(record => record.value).dedup()
    if shown.len() > 0 { pictures.insert(str(frame), shown) }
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
        row.insert("spec", value.spec)
      }
      table.insert(str(frame) + " " + label + " " + str(occurrence), row)
    }
  }
  (table: table, plays: plays, pictures: pictures)
}
