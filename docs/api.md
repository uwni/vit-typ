# API

| | |
| --- | --- |
| `deck(title:)` | Document title. |
| `deck(width:, height:)` | Layout size, default 1280pt × 720pt: the page's (`set page`), so every page of the PDF and every frame's drawing has this size, and the player's aspect ratio follows the drawings. |
| `deck(margin:)` | How far the layout is held off the edge, default 60pt: the page margin of the PDF and of every frame alike. |
| `player(…)` | Emits the browser bundle's pure content (`frames/*.svg`, `manifest.json`, `notes.html`, `assets/*`) plus static passthrough player files (`index.html`, `speaker.html`, optional `remote.js`). `deck` sets up the document (page, text, title) and calls this. Packages that own their page setup call `player` directly with `pdf`, `duration`, `easing`, `transition`, `theme`, `remote`, `laser`. |
| `deck(pdf:)` | Target of the toolbar's download link. `auto` = the `.pdf` beside the page with the same name (`index.pdf`), `none` = no button, a string is used as is. |
| `deck(duration:)` | Default transition duration in milliseconds, 700. A single transition can set its own (`transition: (effect: "zoom", duration: 400)`); `-` / `=` / `0` scale every duration. |
| `deck(transition:)` | Default **page-to-page** transition: a name, an `(enter:, leave:)` pair, or a dictionary with the effect and its settings (see [Transitions](#transitions)). Applies to unmarked content only; paired marks morph regardless, and frames of one page always crossfade. |
| `deck(player:)` | `"standalone"` (default) embeds the player. `"online"` loads the same release through the [registry](https://uwni.github.io/vit-typ/registry.json). An HTTPS directory or registry URL selects another host. Both keep the deck URL. `false` and `none` emit only content. |
| `deck(credentials:)` | Fetch credentials for the deck's files. Defaults to `"same-origin"`. Also accepts `"include"` and `"omit"`. |
| `deck(remote:)` | Boolean (default `true`) enabling remote control pairing (**R**). Preserved in `manifest.json` across all `player:` modes; in `"standalone"` mode `true` emits `remote.js` for offline two-way QR pairing and `false` omits it. The local speaker view always works. |
| `deck(theme:)` | Light/dark theme of the player chrome (toolbar, overview, speaker view): `auto` (follows the system), `"dark"`, `"light"`. The layout's colours come from Typst. |
| `deck(fill:)` | Layout background, default `#111318`: `page(fill:)`, so every page of the PDF and every frame's drawing is filled with it, independent of the chrome theme. |
| `deck(font:)` | Font stack with glyph-by-glyph fallback, default `("DejaVu Sans", "Noto Sans CJK SC")`. |
| `slide(title:)` | Shown only in the thumbnail caption, never in the layout. May be content. |
| `slide(note:)` | Speaker notes. In the browser only; read by the speaker view (`s`). May be content. |
| `slide(..frames)` | Several bodies = **frames of the same page**. Navigation walks them one by one; the overview merges them into one thumbnail. An element (elembic), like `mark`: `title`, `note`, `transition` and `turn` are its fields. |
| `slide(transition:)` | Overrides `deck(transition:)` for this page: a name or an `(enter:, leave:)` pair, for how this page comes in and how the page before it goes out. Going back, the page being left decides, so it always replays in reverse. `none` uses the deck's. |
| `mark(key)[…]` | Names a piece of content. The same key on two adjacent pages pairs them. An element (elembic): `#show: elembic.set_(mark, transition: "rise")` sets a field for every mark under it, `elembic.fields(it)` reads them back. |
| `mark(block:)` | What holds the identity: a box by default, which lets a mark sit inside a sentence, or an unbreakable block with `block: true`. A box is only as tall as its glyphs while a line is as tall as the line, so content that is a block in its own right (a title in a header band, a figure, a column) measures differently in a box, and anything that fits or centres it by measuring it moves. `block: true` measures exactly as the unmarked content did. |
| `mark(transition:)` | This object's **own** enter/leave effect (same names as above, a string or an `(enter:, leave:)` pair). Applies only when the mark is one-sided in a transition; a paired mark morphs regardless. Unset, the mark folds into the page. An object has one effect: given on any occurrence of the key, it applies to all of them, and two occurrences may not disagree. Keys are letters, digits, `_` and `-`. |
| `tween(state-1, state-2, …)` | **Element animation**: N states of one drawing, stepped with `→` / `←`. Comes from `tween` and is re-exported so a deck needs one import. An element (elembic): `still` and `play` are fields, `#show: elembic.set_(tween, still: 0)` sets them for a run of drawings. |
| `reveal(count, (step, at) => …)` | Frames from **one** description: the body is rendered once per frame and each part says when it arrives, e.g. `at(2, thing)`. Before its frame, content keeps its space (so nothing is laid out again and nothing jumps) and anything else is `none`, which switches a stroke or a fill off. |
| `layers(key, first, second, …, draw:, hide:)` | Layers of one drawing: each layer is a part of it, `none` until it arrives, and `draw` makes the drawing out of all of them (`draw: parts => diagram(parts.join())`). The page shows the drawing as a whole, laid out as a whole, on paper and in the browser alike. Each layer is its own mark (`key-1`, `key-2`, …): when one arrives, the ones already there glide as whole pictures, each held by an anchor the deck finds itself (the corner of a box, block or mark in a layer of content, the first thing a drawing library lays out for a layer of its objects, or an `anchor`), so layers may come and go in any order, and the new one comes in as a picture of its own. `hide` hides a layer in the others' copies and must keep the layout: `veil` by default, `fletcher.hide` for a fletcher diagram. `draw` only arranges: what it draws itself is in every layer. |
| `anchor(body)` | The point a layer of `layers` is held by while it glides, chosen rather than found. The deck finds one on its own (the corner of the first box, block or mark in a layer of content, the first thing a drawing library lays out for a layer of its objects); `anchor` says which part stays put where the layer's own layout changes when another arrives, and anchors a layer of running text, which has no corner of its own and says so at compile time. The body is drawn as it is, in a box. |
| `turning(transition)[…]` | How the pages under it turn, for a run of them rather than the whole deck: `#turning("slide")[ …slides… ]`, or `#show: turning("slide")` for the rest of a scope. Takes what `deck(transition:)` takes; a page's own `transition:` still wins. A set rule on `slide`'s `turn` field. Until Typst has custom elements of its own, an elembic set rule is a show rule, and `#show: turning(…)` written before page after page nests them (Typst stops at 64 deep, about twenty of them); the scoped form and `transition:` nest nothing. |
| `veil(body)` | `hide`, for content with marks in it. The deck gives every marked region an element of its own, and Typst cannot be asked whether something is hidden, so this says so as it hides. `reveal` and `layers` use it; a bare `hide` around a mark leaves the page empty and the region drawn anyway. |
| `medium(browser:, paper:)` | What differs between the browser and paper: `browser` in the browser deck (every frame, and the notes and captions around them), `paper` in the PDF. Inside a frame `target()` says paged on both, since a frame is a page wherever it goes; the deck knows which, and says so as a field of the frame, set for all of them at once. Read as a style, so asking costs no layout pass. |
| `passthrough(name, picture, paper:)` | Pass an SVG image as `image(path("field.svg"))` or `image(data, format: "svg")` with bytes. Create the path in the calling file. The browser loads the original SVG once from `assets/<name>` and inserts it into each frame at the picture's position. Give the SVG a width and height. Use `scale` around the call to resize both outputs. The PDF and notes use `picture` unless you supply a replacement such as `paper: image(path("field.pdf"))`. |
| `frame-number()` | The number of the frame being laid out, in context: `(n,)` on a page of one frame, `(n, m)` for the m-th frame of the n-th page, the same on paper and in the browser, so `numbering("1.1", ..frame-number())` writes `n` or `n.m`. A frame is not a page: `counter(page)` counts pages, and the frame's place on its page is counted beside it. Read it on the page or in its footer; a header is laid out before the page's content and reads the frame before. |
| `page-count()` | How many pages the deck has, in context, the same on paper and in the browser, where `counter(page).final()` is the frame's own number (each frame is a document of its own there, and a document counts its own pages). Counted as the pages are laid out rather than read off a page, so it costs the browser no layout pass, and paper no more than Typst's own page total. |
| `build(first, second, third)` | Frames that accumulate: `first`, then `first` and `second`, then all three. For content that flows, like a list or a stack of blocks, where later parts are meant to push the layout. |

`window.vit` is the deck's API for anything that displays or controls it. The
player's own chrome uses only this API, so it could be replaced entirely.

| | |
| --- | --- |
| `go(frame, step)` · `next()` · `prev()` | move to a frame, or one step |
| `tap(x)` · `wheel(delta, deltaMode)` | drive it like a pointer: `x` is where across the page the press was, 0 to 1; `deltaMode` defaults to pixels (`0`), with lines (`1`) and pages (`2`) supported |
| `locate(clientX, clientY)` | cached hit test for ink tools: page coordinates from 0 to 1, or `null` outside the page and over controls |
| `hold(on)` | something else is using the pointer, so a press on the page does not turn it |
| `index` · `total` · `pages` | the frame on stage, how many frames, how many pages |
| `step` · `steps` | which step this frame is on (writable), how many it has |
| `speed` · `mode` | the pace (writable), and `"desk"` / `"present"` / `"overview"` (writable) |
| `label(frame, step)` · `title(frame)` · `note(frame)` · `progress(frame)` | a position's name, its page's caption and notes, how far through |
| `after(frame, step)` | the position after this one: `{ index, step, page }`, `page` true if it is on another page |
| `follow(link)` | an `<a>` of the deck or its notes, followed in the deck: `true` if it names one of its frames, and the deck is going there; `false` for a link the browser should follow. A press on a link already goes through it |
| `moving` | whether a transition is in flight. While one is, the document is not hit-tested, so a pointer event's position is still correct but its target is not |
| `version` · `deck` | the package version, and the deck element the events are dispatched on |
| `revision` | starts at zero and increments each time a new build replaces the slide content in place |

Every event name is `vit:` followed by what has just happened; the three stages
of a move share the `move-` prefix. On every move the deck dispatches all three
on `.vit-deck`, in order:

| event | when |
| --- | --- |
| `vit:move-begin` | a move has been accepted and nothing has been captured yet |
| `vit:move-here` | the new position is in the DOM |
| `vit:move-done` | the move has finished |

`begin` carries `detail: { index, step, mode }` and says where the deck is
*going*. Nothing has been drawn yet, so `vit.index` is still the frame being
left, and a move cut short by the next one is a `begin` whose destination never
arrives. It exists so that another window showing this deck can start its own
move at the same time. `here` and `done` carry `detail: { index, step }` and say
where the deck *is*. At `here` the position is in the DOM but not yet on screen,
since what a page draws waits for the transition to end. A move with nothing to
animate settles at once, one cut short by the next settles where it stopped,
and opening the overview is a transition but not a move, so it dispatches none
of the three.

The deck also dispatches `vit:drawn` whenever it redraws (after a move or a
change of mode), with `detail: { index, step, mode }`, and `vit:ready` on
`document` once the deck is live. Each frame's drawing is announced as it comes
into the document, with `vit:frame` on `document` and `detail: { frame }`.

With [standalone watch](internals.md#standalone-preview-with-typst-watch),
`vit:reload` fires on the deck after the new position tables are installed and
before the first redraw. `detail.pages` maps each old zero-based page index to
its new index or `null`. An edit fires no `move-` events.

The [full reference](api.pdf) is generated by
[tidy](https://typst.app/universe/package/tidy) from the `///` comments in the
`typst/` modules; `npm run build` rebuilds it with the package.

## Transitions

`fade` (default, crossfade) · `slide` (horizontal push) · `rise` (vertical push)
· `zoom` (the new page shrinks into place from larger than life, the old one
grows away, both blurred by how far they are from the focal plane) · `wipe-left`
/ `wipe-right` / `wipe-up` / `wipe-down` (a reveal, named by the direction the
edge travels) · `none` (that side switches at once).

Page effects run while presenting, and at the desk they run inside the page's
box beside the rail: the same effect at the page's current size, clipped to that
box, while the surrounding UI stays put. In the overview there is no page
transition: the pages are thumbnails, and turning to another moves the
highlight. Marks morph in all three modes.

A string is the same effect both ways. `(enter: "slide", leave: "fade")` sets
how the new page comes in and how the old one goes out separately (`in` would be
the natural key, but it is a Typst keyword). Going back, the page being left
decides, so a transition always replays in reverse. A push moves a page by the
width or height of the screen but a mark only by its own size, so on a mark it
also fades.

The same dictionary carries the settings:

| setting | |
| --- | --- |
| `duration` | milliseconds |
| `easing` | four numbers, a cubic bézier |
| `zoom` | how many times life size a zoom starts at |
| `push` | how far slide and rise travel; negative goes the other way |
| `fit`, `anchor` | `fit: "none"` with `anchor: right + bottom` draws the states at their own size, pinned to the corner that does not move. Use it for a mark around an assembly that grows on one side: otherwise the group interpolates as a box and its images stretch into it, which smears. |

For example `(effect: "zoom", duration: 400, zoom: 6)`. Settings next to the
effects apply to the whole transition; settings inside a side apply to that side
and override the shared ones. Each setting is a variable `web/deck.css` reads,
so a typo is a compile error. The Typst side writes one CSS rule per set of
settings, and its name is passed as a view transition type on the page, or as a
`view-transition-class` on a mark. The presenter's speed keys still divide
every duration.
