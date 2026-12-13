// The player: the bundle's one HTML document around the frames, its
// stylesheet, the tables its scripts read, its chrome and its scripts, and
// `deck`, the document that is nothing but a deck. What a page is, its size,
// fill and background, the player is never told: the frames' drawings say it.

#import "@preview/elembic:1.1.1" as _elembic
// Once tween is published, replace the next line with #import "@preview/tween:0.1.0" as _tween
#import "@local/tween:0.1.0" as _tween
#import "transitions.typ": _bezier, _bundles, _checked, _effects, _pair, _rule
#import "elements.typ": _stage, mark, slide, turning
#import "compose.typ": _anchor, _layer, _noted
// The player's own markup: everything the reader sees that is not the deck.
#import "chrome/bar.typ": bar as _bar, reach as _reach
#import "chrome/desk.typ": grip as _grip, notes as _notes, pane as _pane, rail as _rail
#import "chrome/help.typ": help as _help
#import "chrome/laser.typ": laser as _laser
#import "chrome/settings.typ": settings as _settings
#import "chrome/speaker.typ": speaker as _speaker

/// The package's version, read from the manifest so there is one place to bump
/// it. Not named `version`: that is a Typst built-in, and `import: *` would
/// shadow it.
/// -> str
#let version = version(toml("typst.toml").package.version.split(".").map(int))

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
/// there is one page, set once, and every frame is laid out as that page.
///
/// In the browser a deck is a bundle, from one compile
/// (`typst compile --features bundle,html -f bundle deck.typ out/`): every
/// frame is an SVG document of its own, `frames/<page>.<frame>.svg`, laid out
/// as a page by Typst itself, and `index.html` is this player, which loads
/// them. The deck is laid out twice in that compile, and each layout makes
/// only its own half: the bundle's documents lay the frames out and nothing
/// else, and the HTML lays out the pages' sections, captions and notes and no
/// frame. So every region is laid out once, by its frame's page, and every
/// note once, by the HTML.
/// -> content
#let player(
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
  /// Include the WebRTC controller and the pairing button in browser bundles.
  /// Press `R` to pair a phone or tablet. The local speaker view (`S`) works
  /// with either setting.
  /// -> bool
  remote: false,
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
  assert(type(remote) == bool, message: "remote must be true or false")
  context {
    // How the pages under this deck turn, for both of its layouts.
    show: turning(transition)
    show: _elembic.set_(slide, inside: true)
    assert(
      target() != "html",
      message: "a deck in the browser is a bundle: its frames are pages, exported as SVG documents beside the HTML. Compile with --features bundle,html -f bundle",
    )
    if target() == "bundle" {
      // The frames, each a document of the bundle (see `slide`): a whole page,
      // its size, fill and background included, so the drawing says what the
      // page is and the player is told none of it. The frames are drawn for
      // the browser (`medium`), the marks and the drawings in them are bound
      // for an HTML document, and the deck gives a declaration that needs a
      // CSS box an element of its own: one field each, set here for the whole
      // deck (three rules, consecutive, so elembic makes them one).
      {
        show: _elembic.set_(_stage, browser: true)
        show: _elembic.set_(mark, html: true)
        show: _tween.hosting(places: true)
        body
      }
      // The player, the bundle's one HTML document. It lays the pages out as
      // sections with nothing drawn in them, and reads what the frames recorded
      // with queries: the frames are the documents before this one, and the
      // pages after `start` are its own.
      document("index.html", context {
        let start = here()
        let marks = _marks()
        // The deck's own constants. How big a page is, the drawings say
        // themselves (their `viewBox`), and the browser writes it in front of
        // these once the first drawing is in (web/frames.js).
        html.elem(
          "style",
          attrs: (id: "vit-style"),
          _tokens((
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
            + _sheet(marks.sets, start),
        )
        // How many steps every frame of the document has, in document order. Said
        // once, here, rather than on each frame: a page that stated its own
        // frames' counts would be putting the answer to a query into something
        // the deck's own queries read back, which costs the document a pass.
        // Nothing reads this attribute back.
        let all = _steps(start)
        // Where every region is, and how many playing drawings every frame has,
        // from one walk of what the frames recorded (see `_regions`). The count
        // is said on the deck beside the steps, for the same reason.
        let regions = _regions(start)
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
            // likewise empty on the first pass: an empty list joins to `none`,
            // which an attribute cannot be, and the error would empty the whole
            // document for that pass and cost the deck a pass more
            "data-plays": if regions.plays.len() == 0 { "" } else { regions.plays.map(str).join(" ") },
            "data-duration": str(duration),
            "data-easing": easing.map(str).join(" "),
            "data-theme": if theme == auto { "auto" } else { theme },
            "data-version": str(version),
          ),
          {
            body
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
          for fields in _elembic.query(slide, after: start).map(_elembic.fields) {
            pages.push((title: fields.title, steps: all.slice(at, calc.min(at + fields.frames.len(), all.len()))))
            at += fields.frames.len()
          }
          _rail(pages)
        }
        _grip("rail")
        _grip("notes")
        _notes()
        let download = if pdf == none { none } else if pdf == auto { auto } else { pdf }
        _bar(pdf: download, remote: remote)
        _laser(trail: laser.trail)
        _help(version: version, build: datetime.today().display(), remote: remote)
        _settings()
        _speaker(pdf: download)
        html.elem("script", "const vitMarks = " + json.encode(marks.table) + ";")
        // Where every region is, by id (see `_regions`). A `<` is written as an
        // escape, which JSON has for it, so nothing in a string can close the
        // script.
        html.elem("script", "const vitRegions = " + json.encode(regions.table, pretty: false).replace("<", "\\u003c") + ";")
        // the pictures each frame shows, by frame (see `_regions`): the
        // browser asks for them with the frame (web/frames.js)
        html.elem("script", "const vitPictures = " + json.encode(regions.pictures, pretty: false).replace("<", "\\u003c") + ";")
        // what the drawings declared about themselves, carried back out of the
        // frames they were written in: the deck emits them, and never reads them
        _tween.declarations()
        // The package includes the browser code alongside this file.
        //
        // The frames' drawings, asked for first (the one the deck opens on
        // before the rest) and put in as they come, each said with `vit:frame`
        // (web/frames.js). Then what answers that, in this order: the first
        // moves every region of a drawing into the element made for it as the
        // drawing comes in, a move and not a measurement, before the drawing's
        // own elements upgrade and before anything has been painted; the
        // runtime lands on the frame it opens on as soon as that one is in.
        html.script(id: "vit-frames", read("web/frames.min.js"))
        html.script(read("web/hoist.min.js"))
        html.script(_tween.js)
        html.script(read("web/runtime.min.js"))
        if remote { html.script(id: "vit-remote", read("web/remote.min.js")) }
        // the player's own chrome, written against the deck's surface alone
        html.script(id: "vit-chrome", read("web/chrome.min.js"))
      })
      // The phone and stage share app.js. Omit the whole app unless requested.
      if remote {
        for file in ("index.html", "app.js", "sw.js", "manifest.webmanifest", "icon.svg") {
          asset("controller/" + file, read("web/controller/" + file, encoding: none))
        }
      }
      // The pictures the frames pass through (`passthrough`), each written
      // once, as it was given, as a file of the bundle beside the frames,
      // `assets/<name>`, which the browser puts into every drawing that shows it.
      // After the HTML, so nothing is laid out after them; a name given two
      // different pictures stops the compile, from this context, which holds
      // nothing else.
      context {
        let written = (:)
        for record in query(<vit-asset-data>) {
          let (name, data) = record.value
          if name in written {
            assert(written.at(name) == data, message: "passthrough: \"" + name + "\" is given two different pictures; one name is one file")
          } else {
            written.insert(name, data)
            asset("assets/" + name, data)
          }
        }
      }
    } else { body }
  }
}

/// A document that is a deck: the page it is laid out on, the text it is set
/// in, the title it goes by, and then the player around it. One compile gives
/// the PDF; one with `--features bundle,html -f bundle` gives the browser's
/// deck, a directory: `index.html` and one SVG per frame. With the PDF beside
/// it under the HTML's name (`index.pdf`), the toolbar's download link finds
/// it.
///
/// `#show: deck.with(title: "…")`. Everything the player takes may be named
/// here too and is passed straight on. The arguments only `deck` takes are the
/// ones that make it a document rather than a player.
/// -> content
#let deck(
  /// Document title.
  /// -> str
  title: "vit",
  /// Layout width: the page's, so every page of the PDF and every frame's
  /// drawing is this wide, and the player's aspect ratio follows the drawings.
  /// -> length
  width: 1280pt,
  /// Layout height.
  /// -> length
  height: 720pt,
  /// How far the layout is held off the edge of the page: the page margin of
  /// the PDF and of every frame alike, from this one figure.
  /// -> length | dictionary
  margin: 60pt,
  /// Layout background: `page(fill:)`, so the PDF's pages and every frame's
  /// drawing are filled with it, independent of the chrome theme.
  /// -> color
  fill: rgb("#111318"),
  /// Content behind the page: `page(background:)`, on paper and in every
  /// frame's drawing.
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
  // The one page every frame is laid out as, on paper and in the bundle alike.
  // The player is told none of it: the pages say it themselves.
  set page(width: width, height: height, margin: margin, fill: fill, background: background)
  player(..rest.named(), body)
}
