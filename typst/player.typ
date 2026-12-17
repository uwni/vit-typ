// The player: emits pure deck content (`frames/*.svg`, `manifest.json`,
// `notes.html`, `assets/*`) alongside the selected
// player files (`index.html`, `speaker.html` and optional `remote.js`).
// `body` is laid out once. `notes.html` is always emitted so
// layout converges in two passes; `manifest.notes` is `null` when empty.

#import "deps.typ": _elembic, _tween
#import "transitions.typ": _bezier, _pair
#import "elements.typ": _stage, mark, slide, turning
#import "collect.typ": _marks, _pages, _plain, _regions, _rules, _steps

/// The package's version, read from `typst.toml` so there is one place to bump it.
/// -> version
#let version = version(toml("typst.toml").package.version.split(".").map(int))

/// Default registry URL used when `player` is set to `"online"`.
/// The loader reads the first usable player directory at runtime so
/// the official online player can move without recompiling decks. Override with
/// `player: "https://..."` (a direct online player URL or custom registry JSON),
/// `player: "standalone"` (the default), or `player: false` / `none`.
#let _default-player = "https://uwni.github.io/vit-typ/registry.json"

// Build the file list and the assets together. A bundle directory can contain
// stale files from a previous compile with a different mode.
#let _player-assets(mode, credentials, remote) = {
  if type(mode) != str { return (:) }
  let runtime = "web/runtime/" + json("web/release.json").id + "/"
  let shell = if mode == "standalone" {
    read("web/index.html")
      .replace("__VIT_CSS__", read(runtime + "player.css"))
      .replace("__VIT_PLAYER__", read(runtime + "player.js"))
      .replace("__VIT_CHROME__", read(runtime + "chrome.js"))
  } else {
    read("web/online.html").replace("__VIT_PLAYER_URL__", mode)
  }
  let files = (
    "index.html": bytes(shell.replace("__VIT_CREDENTIALS__", credentials)),
    "speaker.html": read("web/speaker.html", encoding: none),
  )
  if mode == "standalone" and remote {
    files.insert("remote.js", read(runtime + "remote.js", encoding: none))
  }
  files
}

/// The player: wraps a document's slides and compiles browser bundles into
/// pure content (`frames/*.svg`, `manifest.json`, `notes.html`, `assets/*`)
/// plus the selected player assets.
///
/// `deck` is a document that is nothing but a vit deck: it sets the page, the
/// text and the title, and then calls this. A package that already sets its
/// own page calls `player` directly.
/// -> content
#let player(
  /// Target of the toolbar's PDF download link. `auto` = the `.pdf` beside
  /// `index.html`, `none` = no button, a string is used as is.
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
  /// The default *page-to-page* transition: a name from `transitions`, or
  /// `(enter: name, leave: name)` with optional settings (`duration`,
  /// `easing`, `zoom`, `push`). `none` runs no transition between pages.
  /// -> none | str | dictionary
  transition: "fade",
  /// Light/dark theme of the player chrome (toolbar, overview, speaker view).
  /// `auto` follows the system, `"dark"` / `"light"` fix it.
  /// -> auto | str
  theme: auto,
  /// Player packaging mode for browser bundles.
  /// `"standalone"` embeds the player for offline use. `"online"` loads the same
  /// assets via `https://uwni.github.io/vit-typ/registry.json`. An HTTPS URL
  /// selects another player directory or registry (`.json`). Both open in place
  /// and include `speaker.html`. Use `false` or `none` for pure deck content.
  /// -> none | bool | str
  player: "standalone",
  /// Fetch credentials for deck files. The default includes same-origin sessions.
  /// Use "omit" to send no credentials.
  /// -> str
  credentials: "same-origin",
  /// Whether remote control pairing (`R`) is enabled. Preserved in
  /// `manifest.json` across all `player` modes; in `"standalone"` mode, `true`
  /// emits `remote.js` for offline two-way QR pairing and `false` omits it.
  /// -> bool
  remote: true,
  /// Starting appearance of the laser pointer: `ink` (colour), `size` (width
  /// of the dot), and `trail` (tracer duration in milliseconds, `0` for none).
  /// -> dictionary
  laser: (ink: rgb("#ff3c3c"), size: 32pt, trail: 400),
  /// The pages.
  /// -> content
  body,
) = {
  let _ = _pair(transition)
  _bezier(easing)
  assert(theme in (auto, "dark", "light"), message: "theme must be auto, \"dark\" or \"light\"")
  let player-mode = if player == "online" {
    _default-player
  } else if player == false or player == none or player == "standalone" {
    player
  } else {
    assert(
      type(player) == str and player.match(regex("^https://[^/?#@\\s\"'<>\\\\&]+(/[^?#\\s\"'<>\\\\&]*)?$")) != none,
      message: "player must be \"standalone\", \"online\", false, none, or a trusted HTTPS online player URL without a query or fragment",
    )
    if player.ends-with("/") or player.ends-with(".json") { player } else { player + "/" }
  }
  assert(credentials in ("same-origin", "include", "omit"), message: "credentials must be same-origin, include or omit")
  assert(type(remote) == bool, message: "remote must be true or false")
  context {
    show: turning(transition)
    show: _elembic.set_(slide, inside: true)
    assert(
      target() != "html",
      message: "a deck in the browser is a bundle: its frames are pages, exported as SVG documents beside manifest.json. Compile with --features bundle,html -f bundle",
    )
    if target() == "bundle" {
      // Lay the body out once: each slide writes its frame SVG documents.
      {
        show: _elembic.set_(_stage, browser: true)
        show: _elembic.set_(mark, html: true)
        show: _tween.hosting(places: true)
        body
      }
      let files = _player-assets(player-mode, credentials, remote)
      for (name, data) in files { asset(name, data) }
      let player-files = files.keys()
      // Clash assertion in an isolated context so a failure never empties the
      // deck on alternate introspection passes.
      context {
        let clash = _marks().clash
        assert(clash.len() == 0, message: "mark \"" + clash.at(0, default: "") + "\" is given two different transitions; one object has one")
      }
      // Collect pure deck metadata into manifest.json and emit notes.html only
      // when at least one slide carries speaker notes.
      context {
        let end = here()
        let slides = _elembic.query(slide, before: end).map(_elembic.fields)
        let marks = _marks()
        let all-steps = _steps(end)
        let regions = _regions(end)
        let has-notes = slides.any(fields => fields.note != none)
        let manifest = (
          schema: 1,
          title: _plain(document.title),
          version: str(version),
          build: datetime.today().display(),
          theme: if theme == auto { "auto" } else { theme },
          duration: duration,
          easing: easing,
          laser: (
            ink: laser.ink.to-hex().slice(0, 7),
            size: int(calc.round(laser.size.pt())),
            trail: laser.trail,
          ),
          pdf: if pdf == none { none } else if pdf == auto { "" } else { pdf },
          remote: remote,
          playerFiles: player-files,
          notes: if has-notes { "notes.html" } else { none },
          pages: _pages(slides, all-steps),
          marks: marks.table,
          regions: regions.table,
          pictures: regions.pictures,
          plays: regions.plays,
          rules: _rules(marks.sets, slides),
        )
        asset("manifest.json", bytes(json.encode(manifest, pretty: false)))
      }
      // Always declare `notes.html` at the bundle top level so Typst registers
      // the document on pass 1 and keeps decks at the 2-pass introspection
      // floor; `manifest.notes` is `null` when no slide has notes, so the
      // browser skips fetching it.
      document("notes.html", context {
        let slides = _elembic.query(slide, before: here()).map(_elembic.fields)
        for (index, fields) in slides.enumerate() {
          if fields.note != none {
            html.elem("aside", attrs: ("data-page": str(index)), fields.note)
          }
        }
      })
      // Passthrough SVG assets, written once each in their own context.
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
/// deck, a directory: `index.html`, `manifest.json`, and one SVG per frame.
///
/// `#show: deck.with(title: "…")`. Everything the player takes may be named
/// here too and is passed straight on.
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
  /// Font stack, glyph-by-glyph fallback in order.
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
  set page(width: width, height: height, margin: margin, fill: fill, background: background)
  player(..rest.named(), body)
}
