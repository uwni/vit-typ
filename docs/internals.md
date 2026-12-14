# How vit works

Implementation notes. For using the package see the [README](../README.md); for
the API reference, `docs/api.pdf`.

## How it works

**A deck is a bundle.** One compile (`--features bundle,html -f bundle`)
writes a directory: one SVG document per frame (`frames/<page>.<frame>.svg`),
each a page that Typst laid out under the document's `set page` and exported
whole, its size, fill and background included, and `index.html`, the player,
which holds no frame. On paper the same frames are the PDF's pages. The deck is
laid out twice in the bundle compile, and each layout makes only its own half:
at the top of the bundle every slide makes its frames' documents and nothing
else, and inside the HTML the same slides make their sections, captions and
notes and no frame (`slide`'s display, by `target()`). So every region is laid
out once, by its frame's page, and every note once, by the HTML. What a page is,
the player is never told: the drawings say it (their `viewBox`), and anything
an SVG carries is not written into the HTML a second time.

**Identity is a name.** `mark(key)` puts the content in a labelled box and
records what it is and where the layout put it; the HTML carries a row for it
in a table (`vitRegions`), the browser makes an element carrying `data-vit-key`
from that row, and moves the region's group into it (`web/hoist.js`). That
element is the boundary. Nothing is inferred from geometry.

The box is what makes this work: what says where the region is and how big it
is, is a point placed in each of its two corners, and only something with
corners can hold them. Of everything that can stand in a paragraph that is `box`
and `block`. `block` is block-level and breakable, which rules it out for a term
inside a formula or a word inside a sentence, so a box is the default and
`mark(block: true)` is the way to say otherwise. A box wraps its content like
ordinary text but is atomic, so a mark wider than the rest of the line takes a
line of its own. Marking a word, a title or a figure costs nothing; marking a
whole sentence mid-paragraph reflows the paragraph.

What a mark declares about itself is collected by `query` on the Typst side and
written into the HTML as a table by key (`const vitMarks = {…}`) for the runtime
to look up.

**Placement.** `view-transition-name` is silently ignored on SVG children (only
elements in the CSS box tree are captured), so a marked region has to be a box
of its own. The Typst side lays the region out exactly once, in its frame's
page, in a labelled box, and records two corners and what it is: the key, the
stack it is a layer of, the effects it declared, and whether it is under a veil.
The SVG export writes `<g data-typst-label="vit:key">` around a labelled box's
ink. The HTML reads every frame's records with one query (`_regions`, a walk
split at each frame's marker) and writes one row per region into a script,
`const vitRegions = {…}`: its id, `frame label n` (the frame's place in the
deck, the label, and which of that label's regions on the frame it is, from 0,
in the order the page laid them out), and its box in the page's own units (`at`,
the corner, and `box`, corner and size), with a layer's `anchor` or a
declaration's `spec`.

`web/hoist.js` runs as each frame's drawing comes in, before the drawing's own
elements upgrade: for every row of the frame it makes the region's element
(`div.vit-mark[data-vit-key]`, or the declaration's own `waapi-anim`), placed
and sized in percent of the drawing's own `viewBox` and carrying the two boxes
as `data-vit-at` and `data-vit-box`, and moves each labelled group into the
element whose id it has, in an `<svg>` whose `viewBox` is the box the layout
gave the region, with the transforms of everything that stood above the group
folded into one `matrix` so that its coordinates stay the page's. A move, not a
measurement: nothing is laid out and nothing is read back from the browser's
layout (`transform.baseVal` is the attribute, parsed), so it waits for nothing
and paints nothing twice. A `waapi.animate` inside a frame is the same, under
its own label, and `tween(play:)` points at the n-th label of its kind rather
than at an ordinal written into the frame.

**What is shown first is asked for first.** `web/frames.js` puts each frame's
drawing into its page as text parsed by the HTML parser (an inline `<svg>`,
not an `<img>`: its groups are moved and named, its states stepped), each said
with `vit:frame` on the document, which hoist.js and then the runtime answer.
The file of the page the address names (`#3`, `#3.4`) is asked for first and
on its own, so it has the connection to itself, and the runtime lands as soon
as that frame is in: the first picture waits for nothing else, not even the
pages before it. The other files are asked for twenty-four at a time, the
nearest the frame on stage first (a frame ahead is as near as one behind at
half the distance), so a page the deck turns to is never queued behind the
whole deck, and the browser still always has the next ones queued behind its
few connections: with six, each file waited for a turn of the main thread to
be asked for, and a deck of 389 frames took three times as long to fill.
A frame that is needed (a move to it, a thumbnail of it) is asked for at once,
ahead of them, nothing else is asked for while it is on its way, and its
drawing goes in the moment its file has come, whoever asked (`need`, or `put`
as a thumbnail does). The rest go in while the main
thread is idle (`requestIdleCallback`), the nearest first, as many at a time
as the idle period allows, and not while the deck is moving, so a transition's
own work is never held up by a drawing being parsed. A browser may have no
idle period to give for as long as the page keeps drawing: headless Chrome,
with 1400 animations running on the page a deck of 389 frames opened on,
called no idle callback for the 40 s it was watched, and the deck stayed at
its first frame, its rail empty too while a thumbnail's drawing waited for
idle time like the rest. So the callback is given a timeout of a tenth of a
second, and called then puts one drawing in: a deck kept busy still fills,
one frame at least every tenth of a second. A drawing off stage is
not displayed, so what it costs is its parse (the tutorial's 49 drawings take
92 ms between them) and the work the page always did at load (its playing
drawings started, its states read), done after the first picture rather than
before it. Its animations are held or let run only if it has something that
runs by itself (a playing drawing or a `waapi-anim`, looked for once as it
comes in): asking the browser for a subtree's animations brings the whole
document's style up to date first, and asked of every drawing as it came in,
on a deck of 389 frames that was 16 s of main thread, against under a second
for every parse together. In any order, because
nothing counts drawings across the document: tween's pointers name the n-th
playing drawing of the whole deck, and the deck says how many each frame
takes (`data-plays` on `.vit-deck`, counted in the walk that makes the regions'
table, `_regions`), so hoist.js gives a frame's own pointers back to the
document as its drawing comes in, renumbered to where their groups are then,
whatever has come before it. tween is told nothing about frames. The first
drawing in writes its `viewBox`, the stage's proportions (`--vit-width`,
`--vit-height`), in front of the stylesheet, so the speaker view's copy of the
stylesheet has them too.

**Local files.** A hosted deck uses `fetch`. On `file://`, `web/local.js`
asks the presenter to choose the compiled directory. It retains just the
`File` objects named by the frame paths and picture table. The same loading
queue reads their text on demand. Each local speaker preview requests the
files from the main window over a private `MessageChannel`. The main window
checks the requesting frame against the two live previews before replying.
No folder selection or file handles travel over WebRTC.

**Every drawing keeps its own names.** A drawing is a document of its own, and
Typst names what it defines (a glyph, a clip, a pattern) after its content, so
the same glyph has the same id in every drawing: on a deck of 389 frames,
34,350 ids, 2,326 of them distinct. In one document, each drawing put in would
define again names the ones before it had defined, and the browser answers a
name defined again by rebuilding every `<use>` of it on screen, so the page on
stage and every thumbnail were restyled for each drawing put in: 34 ms a
drawing, 9 s while that deck filled, against 0.8 s with the names apart.
frames.js gives a drawing's ids, and its references to them (`href="#…"`,
`url(#…)`), its frame's prefix (`f12-`) as the text goes in, before it is
parsed: one pass over the text, under a millisecond for the largest drawing.
Each drawing then refers only to what it defines, as in its own file, and a
region hoist.js moves out of the page still finds its glyphs in its frame. The
names being Typst's content does not make them safe to share: a reference finds
the first element of its name in the document, and in a frame off stage, which
is not displayed, a gradient or a clip is none (measured in Chrome: a shape
filled by such a gradient is not drawn, and a clip of it does not clip; a
`<use>` of a glyph there still draws). Apart, every reference finds its own
frame's copy. A picture's ids are kept apart for the same reasons. A
picture's classes and keyframes need no such care: they are rules of a
stylesheet, not elements, and a rule applies wherever its element is. A
link to another frame names that frame's file (`2.1.svg#…`) and is left as it
is, and one within the frame keeps pointing at its target, renamed with it:
the deck follows a link by its file, never by the anchor. The names cannot be
apart in the files themselves: the SVG export chooses them, and the deck is one
compile with nothing after it.

**A picture can pass through.** Typst's SVG export writes an `image` into the
page's file as base64, once in every frame it is on: a picture on a page of
four frames is downloaded four times, a third larger each time, and in the
browser it is an `<image>`, a document of its own that the page can neither
inspect nor style. `passthrough` writes the picture's bytes into the bundle as
they were given, as `assets/<name>` beside `frames/` (Typst's `asset`), and the
frame keeps only the picture's box: the picture laid out hidden, so the page
around it is the same, in a group labelled `vit-asset:<name>` whose origin is
the box's corner. The bytes reach the player on a record of their own, which it
reads after the HTML, in a context that holds nothing else, to write each name
once: a file is not laid out, and nothing reads it back, so the deck settles in
the passes it did. In the browser a picture is part of the drawings that show
it: the deck lists the pictures each frame shows (`vitPictures`, from the walk
that makes the regions' table, and a name-only record beside the bytes), so
frames.js asks for a frame's pictures with the frame, each file once and as
urgently as the first frame that shows it, and counts the frame as come only
once its pictures have; hoist.js puts the drawing's pictures into their boxes
in the task the drawing goes in, and the two are first shown together. A
picture goes in as its text, with its ids prefixed for the place it goes in,
like a drawing's, and is wrapped in a group
that scales the CSS lengths it states its size in (read in CSS pixels) to the
drawing's unit, which the drawing's root states (a point, as Typst writes it:
`viewBox` 1280 wide on `width="1280pt"`). That is the box's size, since Typst
lays the picture out from the same lengths; what is above the group places it,
and scales it if the page scaled the box. Only its ids are renamed, and no CSS
is rewritten: a `<style>` the picture carries is, once the picture is in, a
stylesheet of the whole document, so the names of its classes and keyframes
are the picture's to keep apart. Named after their content, as Typst names its
glyphs and clips, two pictures share a name only for the same rule, and can
never redefine each other's.

**Links are Typst's.** A `link` or a reference to a label is resolved by
Typst's own export, across the bundle: in a drawing it is written as the file
of the frame the label is drawn on, relative to the drawing's own file, and an
anchor in it (`24.1.svg#figure`, or `#figure` within one frame); in the notes,
relative to the HTML (`frames/24.1.svg#figure`). The player rewrites nothing
and Typst is asked nothing more. A press on a link resolves its `href` against
the file it was written in (its drawing's `data-src`, or the document the notes
are in) and, if that names a frame of the deck, turns the deck there
(`vit.follow`, from a click listener on the document and from the speaker
view's own); anything else is the browser's to follow. Where on the frame the
anchor is does not matter: a frame is on stage whole. The frame on stage lies
under the empty boxes of every page after it, so a group takes no pointer
events and only the frame on stage does. A label has to be in the document
once: one on a page is laid out by the frames' layout alone, but one written
after `#slide(…)` is on the page call, which both layouts make, and Typst
refuses a link to it.

Nothing is laid out twice, and that is not a nicety. A second layout is in the
document a second time: every counter in the region steps again (a numbered
heading inside a mark made the next heading 2 in the browser and 1 on paper),
every state is written again, and every equation is counted again by Typst's
own HTML export, which costs the document a layout pass. The page's layout is
also the only one that knows what container-relative content comes to
(`measure` answers 0pt for `width: 100%`). What a pass is, and what a deck
pays, is the next section.

## The introspection budget

Typst lays a document out again and again until every question the document
asked has the same answer on the document it produced, and gives up after
**five** passes (`crates/typst/src/lib.rs`, the loop in `compile_impl`). Pass N
is built while observing the introspector of pass N−1, every observation is
recorded, and the loop stops when all of them still hold on the document just
built. Two consequences shape everything below.

**The first pass observes nothing.** It sees an empty introspector: every query
is empty, every counter 0, every state its default. Whatever a document does
with those answers, it does wrong once. So a document that asks anything at all
takes at least two passes, and exactly two only if the document built from
empty answers agrees, in everything observed, with the one built from real
answers. That is the whole design constraint: **nothing that shapes a page may
depend on an answer.**

**An error inside a context or a show rule is not fatal during the loop.** It is
delayed: that rule's entire output becomes empty for the pass, the pass's
diagnostics are dropped unless it is the last, and the error surfaces only if it
is still there at the end (`typst-realize/src/lib.rs`, `engine.delay`). An
assert that fails only when the answers are empty, or only when they are not,
removes content on alternate passes, the document never settles, and nothing
names the cause. The fault that took this package longest to find was of that
kind: a state answering "paged" on the first pass, and `_marks` failing on the
record the paper branch wrote.

A deck takes **two** passes, the floor, in the browser and on paper, by six
rules:

1. **A frame is the document's page.** A frame's size decides every position
   inside it, and positions are what the deck queries. So the size is never
   an answer: every frame is laid out as the page `set page` describes (`deck`
   writes it), by Typst's own page layout, and nothing reads it back. Whether
   the frames are bound for the browser arrives the same way, as a field the
   deck sets for their whole layout (`html` on `mark`, and on `tween` and
   `animate` through tween's `hosting`): inside a frame `target()` says paper,
   and a state answers "paged" on the first pass — which is how `mark` used to
   take the paper branch once and hand `_marks` a record without a
   `transition`.
2. **A record carries no answer.** What `mark` writes down is its key, its
   stack, its effects and whether it is under a veil, all arguments and fields
   (`veil` sets `mark`'s `veiled`, since Typst cannot be asked whether
   something is hidden). No ordinal either: `tween` used to number its playing
   drawings with a counter, and two of them on one page cost a pass.
3. **Which frame a record belongs to is where it falls.** `_regions` asks once
   for every record the frames put down (the frames are the bundle's documents
   before the HTML's, so `before` where the HTML starts) and walks them,
   splitting at each frame's marker. A stack's own check, in `layers`, asks for
   what was recorded between the context it opens and the end of the stack,
   which is the stack's records and nothing else. No frame walks another's
   records: every frame walking the document from its start made the compile
   grow with the square of the deck's length (400 pages took 60 s; now 6 s, and
   800 take 10). The number anywhere is a page's place in the deck, counted
   once among the bundle's documents and once in the HTML: it names a frame's
   file and sets its page counter (a document of the bundle counts its own
   pages, and the deck makes each count pages as the PDF does, not frames; a
   frame's place on its page is a constant, counted beside it, see
   `frame-number`).
   They are answers, and Typst reads them on a page's behalf: a link to an
   element on another page resolves to the document that element is in (on a
   frame, its alt text is that page's number unless the element is numbered;
   in the HTML, the export writes the document's path as it lays the link
   out), and a page number counts within its document. On the first pass every
   page is named the first and every page counter starts at 1, so a deck that
   links to an element on another page, or shows a page number, settles a pass
   later than one that does neither: three. A frame's place cannot be known
   sooner: the deck's structure is only an answer, and reading it off the
   content as written instead would depend on how the content happens to be
   built. How many pages the deck has is that count's last value
   (`page-count`), counted where the frames are laid out, on paper as among
   the bundle's documents. A count is no page's document, so reading it
   settles with the deck's own answers and costs the browser nothing, where
   `counter(page).final()` there is the frame's own document's, its own
   number.
4. **The region is laid out once.** The page's frame is the only layout of a
   mark; the browser moves the ink. This package first drew every region a
   second time, in an `html.frame` of its own, and that copy could only be
   built from the query, so it first existed on the second pass. Anything in it
   that read the introspector at its own location (theorion's proof reads a
   state it also writes) read one pass stale and settled one pass late, and
   Typst's HTML export queries `math.equation` on every pass
   (`typst-html/src/document.rs`, to decide whether to emit math CSS) with a
   recorded hash over every equation's content and location, so any equation
   in the copy cost a third pass by itself. An equation in a mark was three,
   theorion's proof in a mark four. Once was two and three.
5. **Nothing is moved, so nothing read moves.** A stack of layers used to be
   layers laid out apart and hung on a point they share: in the browser each
   placed by an offset worked out from where that point landed, on paper moved
   by it in the layout. What moved there was what had been read, so the offset
   fed back into the next pass: a third pass for every stack, a document that
   never settled when the sizes were not round numbers, and, once the records
   were put back by the offset, a residue of float that could only be cleared
   by rounding the offset to a grid, which left the layers a fraction of a
   nanometre apart. It also drew two different things: a layer laid out on its
   own is not always the same part of the whole drawing (fletcher put an edge
   label on the other side of its arrow once the diagram grew), so the two
   targets could only agree by drawing the same stack of separate layouts.
   Now each layer is laid out as the whole drawing with the other layers
   hidden, and the copies are stacked at one origin. Every copy is the same
   layout, so every part is drawn once, exactly where the whole drawing puts
   it, identically on paper and in the browser, with no offset anywhere and
   nothing read to place it. What moves is only the animation: a layer that is
   on two frames around different company changes its box, and the browser
   holds it at its anchor while it glides (`pin` in `web/runtime.js`), which
   `_regions` writes into the layer's row out of records it reads anyway. The
   anchor is put there by `layers`, not written: in a layer of content, a
   record placed inside every box and block (`_cornered`: a point in the
   box's own frame, where a point put down in a line would land at the top of
   the line at the start of a paragraph and on the baseline elsewhere); in a
   layer of a drawing library's objects, which the library reads out of its
   body and among which nothing can be put, a record in front of each thing
   the library lays out (`_drawn`). Both were measured not to move a glyph or
   a path, and both are recorded on paper too. A layer with neither, running
   text, stops the compile with the tip to write `anchor` around a part of
   it. On paper a stack reads only its own check (below),
   which moves nothing. What the copies cost is that a layer is in the
   document once per layer of its stack, hidden in all but one (a fletcher
   diagram does not lay a hidden node's label out at all): a counter stepped
   inside a layer steps once per copy, the same in both targets, so paper and
   browser still agree on every number after it.
6. **What is found wrong by a query is said from a context of its own.** A key
   given two transitions, a layer the deck cannot anchor, layers not laid out
   alike: each is found from what the marks recorded, and was
   asserted inside a context that also held those marks (the deck's, or the
   stack's). Failing, it emptied what it had read, so the next pass found
   nothing wrong, and the one after failed again: Typst wrote the last pass,
   an empty deck, with no error. Each is now asserted from a small context that
   holds none of the records, and fails the compile.

What the host protocol carries travels as fields of the elements, set for a
scope ([`elembic`](https://typst.app/universe/package/elembic/) set rules): that
the document is HTML, that the deck places boxes, that a region is veiled, that
a drawing is inside another's states, that a frame is drawn for the browser
(`_stage`'s `browser`, which `medium` reads: inside a frame `target()` says
paged on both, since a frame is a page wherever it goes).

What still costs a pass is the content's own, and vit adds nothing to it.
`examples/tutorial.typ` takes three: theorion's proof ends in a QED symbol that
is an inline equation whose presence it reads from a state
(`theorion-qed-stack`), so the equation first exists on the second pass and the
export's equation query sees it on the third — the same three a plain document
with that proof takes. fletcher and cetz read nothing from the introspector
(fletcher `get`s a state it never updates). `tests/fixture.typ` takes two in
both targets, and so does every construct in the package, measured: an
equation inside a mark, fletcher with equations inside a mark, two
`waapi.animate` on one page, two `tween(play:)` on one page, a stack of layers
of any size on paper, all two. The invariants check both targets, and that the
work (the function calls the compiler's trace counts) doubles, not quadruples,
from 100 pages to 200. The bundle adds no pass: the HTML's queries read the
frames' documents, which are laid out from the first pass on, and nothing
reads the HTML back. A link to an element on another page, and a page number,
are one (rule 3); a link within a page, or to a numbered element, is none, and
so is how many pages the deck has (`page-count`): on paper it is what Typst's
own page total is, the second pass that any answer needs. A
reference in the notes is one as well: Typst's HTML export gives the element
it names an anchor once the reference has found it, which is the pass after,
and a reference in a plain HTML document takes three passes the same way.
These overlap rather than add up: `tests/links.typ`, which does all of them,
takes three in the browser and two on paper, the tutorial with all of them
added still takes three, and `tests/links.mjs` checks that it is never more.

To see what a deck pays and why, `tools/typst-convergence-debug.patch` against a
typst checkout adds `TYPST_DEBUG_CONVERGENCE=1`, which prints for every pass that
did not settle which introspections changed and which errors were swallowed,
and `TYPST_DEBUG_STOP_AT=n`, which emits pass n's document so two passes can be
diffed as files. For the count alone, `--timings timings.json` and count the
distinct `iter (n)` spans, one per pass whatever the target (a deck's trace
can be gigabytes on one line, so read it as a stream).

## Elements

Everything a document writes is an [`elembic`](https://typst.app/universe/package/elembic/)
element: `mark`, `anchor` and `slide` in vit (and `_stage`, the frame a slide is
made of, private by the underscore convention, which is all Typst has: a frame
no page owns would be one the step counts and the rail walk past),
`tween`, `animate` and `track` in tween. Their fields are what a set rule sets for a run
(`elembic.set_(mark, transition: "rise")`, and `turning` is `elembic.set_(slide, turn: …)`),
what a show rule sees (`elembic.fields(it)`), and what a query reads
(`elembic.query(slide)` is where the rail gets its captions). What a host tells the
content under it is a field of the same elements, set for a scope like any
other: `hosting` sets `html` and `places` on `tween` and `animate`, `player`
sets `html` on `mark`, `veil` is `elembic.set_(mark, veiled: true)` around a `hide`,
and `tween` sets `nested` on itself and on `animate` around its states. No
element exists only to carry settings: an element is something the document
has. A field that holds a dictionary or a list is declared `folds: false`:
elembic joins two such values by default, where a native field is replaced,
and a transition set for a run would otherwise mix its settings into the one a
page or a mark gives. Elembic is the prototype of Typst's own
custom elements, and the switch is one to one: `elembic.element.declare` → the
native declaration, `elembic.set_` → `set`, `elembic.show_` → `show`, `elembic.get(styles => styles(element).field)`
→ `context element.field`, `elembic.query` → `query`, `elembic.fields(it)` → `it.field`.

What is not an element is what custom elements would not carry either: where a
region is, and its name in the SVG. A mark's corners are `place`d metadata
(`vit-mark`, `vit-mark-end`) because an inline element's location is a point on
the baseline and the corner is what a box is placed by; the frame markers
(`vit-frame`) are where a segment begins; the labels (`vit:key`, `waapi-anim`,
`tween@n`, `tween-play`) are the SVG export's only channel. The rules for
transition settings are written once,
by the player, from what every page and mark resolved to: the pages' through
`elembic.query(slide)`, whose fields are the resolved ones (set rules applied), and
the marks' from their records, which carry the same values. However a page's
turn was set, `turning` or `elembic.set_(slide, turn: …)`, its settings reach the
stylesheet.

Three things elembic's normal mode decides, all read from `element.typ`:

- An instance is self-contained — its own labelled `context`, its display, and
  a metadata beside it for queries (`rendered`, `fields`) — so instances never
  nest by count, and 200 pages cost nothing but 200 instances
  (`tests/scale.typ`, an invariant). An element's default `count: counter.step`
  would add a counter element per instance, so every element here says
  `count: none`.
- A *rule* (`elembic.set_`, `elembic.show_`) wraps the rest of its scope in a `context` and
  a show rule, and Typst stops a show-rule chain at 64. vit and tween therefore
  emit no rule per page, frame or mark: `player` emits a fixed few, and
  `veil` and a tween's states are scoped to their body. A document
  that writes `#show: turning(…)` before page after page is nesting rules
  itself, and runs out around twenty; `turning(…)[…]` and `transition:` do
  not.
- Normal mode reads and writes no state, so an element costs no layout pass;
  the numbers in the previous section were measured again after the
  conversion and are unchanged.

**The browser does the pairing.** On every page turn the runtime calls
`document.startViewTransition({ update, types })`; the browser pairs
`::view-transition-old(name)` and `::view-transition-new(name)` by string
equality and interpolates the box. There is no diff and no content matching.
Names only need to be unique among elements rendered _together_ (other pages are
`display: none`), so the same key on every page is fine, and the same key across
N consecutive pages is one object moving N−1 times, each transition starting
where the previous one ended. Names carry an occurrence index (`m-title-1`,
`m-cell-2`), so a key may appear several times on one page.

**Split and merge.** A key that appears once on this frame and three times on
the next splits into three; three to one merges. One name pairs one couple, so
the runtime clones the shorter side for the duration of the transition and
removes the clones when it finishes. Any counts work, not just 1 ↔ N.

**Nesting.** `#mark("outer")[… #mark("inner")[…] …]` forms two groups; the
browser lifts the inner one out of the outer snapshot, as the API specifies.

**A transition is a pair, and Typst writes it.** `(enter:, leave:)` says how the
new side comes in and how the old side goes out; a string is the same effect
both ways. Every default and every expansion happens on the Typst side: a string
becomes a pair, the deck's pair fills in for pages that set none, each frame
carries the types of the transition into it (`data-transition="enter-slide
leave-fade"`, the page's on its first frame and the frame-to-frame crossfade on
the others), and a mark's own pair goes into the `vitMarks` table. The runtime
adds one word, `fwd` or `back`, and hands the types to `startViewTransition`; it
decides nothing. The stylesheet keys on them:
`html:active-view-transition-type(fwd):active-view-transition-type(enter-slide)`.
Those rules are generated by `transitions.typ` next to the list of effect names, so the
names are defined once and cannot get out of sync; `web/deck.css` holds only
what is written by hand.

Going back, the pair replays in reverse: the new side comes in the way the old
would have gone out, run backwards. So each effect has one rule per role: the
enter effect names the new side forward and the old side back, the leave effect
the other two, and the value is the same in both directions (where the entering
side starts is where the leaving side ends). Every side runs one animation, from
where the variables put it to rest or the reverse: `--vit-opacity`,
`--vit-transform`, `--vit-clip`. An effect is just a few variable assignments. A
paired mark's crossfade is done by the browser (`old` and `new` composited with
`plus-lighter`, so it stays at constant brightness); only its pace comes from
the deck.

Whole-transition bundles of independent effect settings inherit from
`::view-transition`, so activating a bundle does not invalidate those variables
through the live page and its SVG trees. Mark and side settings still override
them locally. A bundle containing a live-document knob, a variable reference,
or a CSS inheritance keyword stays together on `html`, preserving its original
scope and dependencies. The stage retains its rectangular `clip-path`: replacing
it with `overflow: clip` did not give a consistent improvement in the A/B run.

**Page-to-page vs. within a page.** The page-level pair (`deck` /
`slide(transition:)`) is used only when turning to another page. Between frames
of one page the layout stays put and changes incrementally, so root crossfades
and each element's own entrance is `mark(transition:)`. A one-sided mark with an
effect of its own gets its pair as a class for the transition, behind the side
it has (`vit-only-new enter-wipe-up leave-wipe-up` when entering, `vit-only-old …`
when leaving). A one-sided mark without one folds into the page (its name is
removed for the duration) and moves as part of the whole sheet. Only an image
that exists is ever given an animation: WebKit styles both images of every named
element whether or not they exist, and an animation given to an image that does
not exist is never torn down. It comes back, already finished, the next time
the name is used.

**The three modes.** The document holds the deck (every page, with one frame of
one page rendered) and the rail (one thumbnail per page) side by side, and never
moves anything between them. Presenting shows the deck alone, the overview
shows the rail alone laid out as a grid, and the desk shows both, with the
page's notes under the deck. A thumbnail's picture is an SVG `<use>` of the
page's own drawing, so a page is rendered once however many places it is shown.
Two properties of `<use>` make that work, both measured rather than assumed: it
renders a source whose _ancestor_ is `display: none` (which every page but one
is), and it follows the source's attributes and inline styles, so a thumbnail
shows the step the page is on without the page being on screen. It does not
follow animation, because style does not compute in a `display: none` subtree,
and a thumbnail does not want animation anyway.

**Whose transition it is.** A page's own effect (slide, zoom, a wipe) is written
on `root`, which is only right while the page _is_ the screen. So the page's
snapshot is root while presenting and the deck's own group (`vit-page`) at the
desk, where the page is a box beside the rail. Every effect rule names both, so
the same slide, zoom or wipe plays either way. At the desk the transition
carries the type `boxed`, under which nothing outside the page is captured at
all, and the page's group is clipped to its own box, since a slide pushes a page
by its own width and would otherwise travel out over the rail.

In the overview there is no page transition at all: the pages are thumbnails,
and turning to another only moves the highlight. If the effect stayed on root, a
page with `transition: "slide"` would slide the whole desk (rail, notes and all)
or the whole overview grid.

Leaving root out matters for more than animation. A captured element is not
painted while the transition runs, and what is not painted is not hit-tested
either. Capturing root turns the whole document into a picture of itself, and a
thumbnail in a picture cannot be clicked. Measured on the tutorial, a desk page
turn with root captured leaves the rail unresponsive for 793 ms of an 810 ms
turn; without it, for 42 ms, which is just the capture itself.

The rail keeps the existing `content-visibility` optimisation and its SVG
`<use>` references. One IntersectionObserver tracks thumbnail containers in
the viewport, including the rail's scroll clipping. Visible thumbnails and
their immediate neighbours are prepared; off-screen thumbnails keep their
fixed aspect-ratio slots until needed. A slot's ratio is the page's inside
its border: `aspect-ratio: auto …` sizes the content box whatever
`box-sizing` says, where a bare ratio sizes the border box, and then the
inside was two pixels short each way, wider than the page, and the page,
fitted to its height, left a strip of the rail's ground down either side
(0.78 px each, whatever the thumbnail's size). The speaker view's previews
(`.vit-mirror`) are framed the same way: the inside of the border is the
viewport of the deck in one. The observer only schedules this
auxiliary work. Showing a rail or capturing an overview target prepares the
required pictures synchronously, even before any observer callback arrives,
and a picture whose frame's drawing is not in yet puts it in there and then
if its file has come (`vitFrames.put`); one whose file has not is asked for
ahead of the rest and drawn
when it arrives.
At the desk the rail also has layout and paint containment. Its existing
scrollport already clips the thumbnails; the containment bounds their paint
work while the stage transitions beside them, including the dots' backdrop
filters. It does not apply in the overview, where the rail grows with the page
and its thumbnails participate in the mode zoom.
`point()` checks its frame and region-version cache before querying SVG nodes;
temporary split/merge clones invalidate the affected frame on insertion and
removal. The source SVG remains available to every thumbnail that references
it.

The chrome's names are dropped along with root's, for the opposite reason.
`vit-bar`, `vit-laser` and `vit-trail` exist so that the toolbar and the pointer
are held still while root animates: each is a group of its own with `animation:
none`. With root not captured there is nothing to hold them still against, and
a name has a cost: it is a capture, and a capture is a frame in which the
element is not painted. Left named, the toolbar blinks once per page turn. So
under `boxed` the page and the marks inside it are the only elements in the
document that carry a name, and an invariant checks the rest.
Kept ink uses its own `vit-strokes` group while presenting and is hidden at
the desk. Its old image is hidden and its new image stays live without a group
animation, so writing remains visible while the page underneath transitions.

This costs one frame. A captured element is out of the live rendering from the
moment the old state is taken until the new one is, and the update runs in
between, so the gap lasts a frame. With root captured that frame is never
painted and the screen keeps showing the previous one. With root left out, the
rest of the page keeps painting and the deck's box shows as a hole.

**The page's ground.** The hole has to be filled with the page, not a colour: a
flash of the desk and a flash of flat black are both visible flashes. So
`.vit-plate`, an `<svg>` in the cell under the deck, is pointed by the same
`point()` the rail uses at whatever the deck is showing. It is the same `<use>`
as a thumbnail, at the deck's own size, so nothing is rendered twice. It works
because a `<use>` of a captured element still draws: measured mid-transition,
the current page's thumbnail still shows its page and not a blank.

Measured inside the page's box with the deck not painting: without the ground,
a flat 240 of 255, i.e. the desk showing through the middle of the screen. With
it, mean 42.4 over the range 7–255, against 42.4 over 7–255 for the page itself,
with 0.29 % of pixels differing by more than 8. It also costs nothing to keep:
with the ground and without it, the desk holds the same 16.7 ms frame.

An effect expressed as a proportion follows the page automatically: a push is
`100%` of the image's own box. One expressed as a length does not: the zoom's
lens is a quarter of the page, and `--vit-box` is how wide the page came out,
which only the browser knows. A transition's own pseudo-elements are its only
readers, so the runtime writes it along with everything else in `render()`
instead of tracking the box: writing a custom property on the root costs a style
recalculation of the whole document, and the desk's boundaries can be dragged.

The page is not named while presenting because there it would gain nothing and
still cost a capture: measured on the tutorial, capturing the deck as a group of
its own runs about 23 ms longer than capturing root, and during that time the
real DOM is already hidden and the snapshots are not composited yet.

Switching modes is a zoom between a page's two faces. The browser pairs the old
image with the new by _name_, not by node, so the two faces do not have to be
the same element: `vit-zoom` goes on the picture in the rail before the change
and on the page in the deck after it, and the browser interpolates one box into
the other. `<html data-mode>` is the only record of the mode: the stylesheet
reads it, and nothing else decides what is shown.

**The deck and its chrome.** `runtime.js` is the deck: the model, stepping,
transitions, the state and the one function that changes it, the rail, and
`window.vit`. `chrome.js` is everything that floats over it: the toolbar, the
laser pointer and its tracer, the settings panel, the key help, the black
screen, the speaker view. The dependency is one-way. The chrome reads
`window.vit` and listens to `vit:ready`, `vit:drawn`, `vit:move-begin`,
`vit:move-here` and `vit:move-done`; the deck calls nothing in the chrome and
does not care whether it is there.

There is one exception: the deck reads its own `window.name` and behaves
differently when it is `vit-mirror`, a preview inside the speaker view. A
preview that must present, drop the rail and (if it runs ahead) not play a page
change out learns all three from something it can see by itself, before
anything of it has run, rather than being reached into by the window that made
it. That is one fact about the window it is in, read once at start; everything
else still flows one way.

What the presenter chooses (the pace, the theme, what the laser looks like)
belongs to the chrome and is stored in their browser; the document sets the
starting values, and the deck itself only has a speed. The deck and the chrome
meet through `vit.hold(on)`, which the laser calls so a press on the page points
instead of turning it, the cached hit test `vit.locate(x, y)`, and a
capture-phase key listener, so that while something modal is open the deck
never receives the keys. The hit test checks a cached dialog's live `open`
flag, so closing Settings does not leave its old rectangle blocking ink.

The laser starts with a fading trail. The `trail-mode` setting chooses `fade`
or `keep` and remembers that preference as `vit-trail-mode` in `localStorage`.
In `keep` mode, with the laser on, the left mouse button must be held while
dragging, or a finger or pen must be in contact. Releasing ends the stroke;
hover movements add no ink. Drawing gestures do not turn pages. The `fade` mode
keeps its existing behavior, following pointer movement without a press.
A drawing press owns its eventual click, consumed in document capture before
navigation. Ending the stroke or changing tools does not discard that claim;
a new primary press replaces it. This also protects a release after the laser
was switched off, without delaying the next independent click.
Persistent strokes are session content: the chrome creates their paths in the
empty `.vit-strokes` SVG and keeps them by semantic page, one `.vit-group`,
rather than by frame or step. Moving through that page's frames and steps keeps
the same strokes, and returning to the page restores them. Turning the laser
off restores normal click navigation and leaves the strokes visible while
presenting; leaving presentation mode hides them without erasing them. The `c`
key and `clear-strokes` button clear the current page. Refreshing the document
discards all strokes; only the mode preference is stored in the browser.

The SVG uses normalized page coordinates and short polyline chunks. Input
appends directly to the current chunk; it never rewrites old strokes or waits
for a scheduled redraw. An idle persistent page has no animation loop. In keep
mode the empty layer is already present before a view transition captures it,
so even a first stroke on an empty page can appear during that transition.
`vit:move-begin` selects the requested page before the capture, avoiding the
old `vit.index` during its pending update. The speaker window's parent SVG
copies the same page's lines and receives the same point appends without
accessing the iframe DOM. A transparent parent hit surface
over the current preview supplies touch gestures while its iframe remains
non-interactive; it is enabled only for the active persistent ink tool.

**The stylesheet a deck carries.** `<style id="vit-style">` holds the page's
size, which frames.js writes in front of the rest from the first drawing, then
the deck's constants, then tween's rules, then `web/deck.css`, then the effects
`transitions.typ` writes, then whatever settings this document's transitions
and marks asked for.
The comments in those files are for people reading the source, so they are
stripped on the way out, saving about 16 kB per deck.

**The chrome is redrawn from state.** Everything the player shows is derived
from state, and only the deck writes that state: the toolbar's counter and
pressed buttons, the notes beside the page, whether the toolbar is out, whether
the laser's dot is shown. Each is redrawn on `vit:drawn` and when its own input
changes, never only inside the handler of whichever event happened last. Drawn
only in an event handler, a thing stays right only until something else
changes. The toolbar drawn only on pointer moves disappeared for the whole of
every transition, and the laser's dot drawn only on pointer moves was left on
screen after the deck changed mode under it.

`chrome/` in the source is the player's _markup_, not the chrome subsystem:
`desk.typ` emits the rail and the notes, which the deck drives, next to the
grips, which the chrome drives. The directory holds the player's Typst code;
which script drives each element is documented here and in that script.

**The chrome is per window.** The main window has one set of it and the speaker
view another: a toolbar, the key table, the settings panel. What they set is
shared (the deck, and what the presenter has chosen), but what they _show_
belongs to each window, so there is one record per window and everything that
refreshes the chrome walks the list. A panel opened from a toolbar belongs on
that toolbar's screen: the presenter's dials stay on the presenter's screen
instead of appearing in front of the audience. The speaker view's copies are
the same elements, cloned, so there is no second copy of the markup to keep in
sync. Keys work the same way: every key the speaker view receives is forwarded
to the deck, so the window doubles as a remote. The exception is the chrome's
own keys, which act on the window they were pressed in.

**Controller assets.** The package build produces a single browser script
for the host and phone. With `remote: true`, Typst includes the pairing
entry point and writes the reusable `controller/` files. Otherwise it skips
both and leaves the local speaker port in place. The stage requests
`controller/app.js` only on the first pairing action. The controller service worker caches the app within that directory,
leaving the deck and speaker notes outside its scope.

**QR pairing.** Both devices use `qrcode-generator` to encode a short
ASCII header followed by the deflated WebRTC description in byte mode.
The controller script embeds the compressed [ZXing-C++ QR reader](../remote/qr/README.md).
Starting a camera scan inflates and instantiates it locally, including
when the deck is opened from a file. Each scan reuses one WebAssembly
buffer for the square RGBA crop and the decoded bytes. Only the text
form used for copying and pasting wraps the compressed payload in Base64.
The two paths share the same session and description checks.

**Presenter connections.** The speaker popup and the phone share the
presenter in `web/presenter.js`. Both ends implement `send(message)` and
`receive(handler)`. Passing `null` removes the receiver. The stage attaches
with `vit.connect(port)` and gets back a disconnect function. The popup
uses two private event targets in the two windows. Its events arrive
synchronously, so a pen point lands in both SVGs in one task. The remote's
`rtcPort` encodes the same messages as UTF-8 JSON on an ordered, reliable
data channel, splitting large messages into 12 KiB parts.

The stage publishes the position, pace, elapsed time and tool state. The
local window also drives its two live frames from the move events. The
remote receives plain text and a JPEG for each of the current and next
positions. It sends a normalized position for each pen sample, tagged with
the slide label to reject late input. The stage appends immediately to the
same ink layer used by local input. The phone displays its own stroke until
the stage returns the completed polylines and acknowledges the lift.
Changing pages or reconnecting restores that page's ink from the stage.

**Aiming from the phone.** Each press creates a fresh filter in
`remote/aim.js`. The first valid orientation centres the dot. Turning the
screen between portrait and landscape also resets the reference. A
two-dimensional [One Euro filter](https://gery.casiez.net/1euro/) uses
the speed of the measured point to select a shared cutoff for both axes.
It ranges from 1.6 Hz at rest to 24 Hz during fast movement.

When available, `devicemotion.rotationRate` supplies rates about the
device's X, Y and Z axes. The controller projects them into the direction
and elevation of the screen's top edge. It ignores rates older than 40 ms
or pointing away from the observed movement. The forecast shifts the
filter input by up to 12 ms of motion and at most 0.018 in normalized
coordinates. Its horizon shortens as the cutoff rises. This keeps the
dot steady on a stop, and orientation alone always determines the centre.
The controller drops both listeners and discards the filter on release.

The speaker's two previews load this same document in windows named
`vit-mirror` and `vit-mirror-ahead`. That is how each knows to present and
to drop the rail and the toolbar, and how one of them knows it is not a mirror.

The one showing the current page is a mirror: it plays the page change out,
because it is the presenter's only view of the audience's screen. Because it is
a copy of this same document rather than a second renderer, it stays accurate
without extra work: a page's own drawings are held by the same `!busy` gate
until the same transition ends, so they start together. Measured on the
tutorial, a frame that draws itself starts 850 ms after the turn in the main
window and 846 ms in the mirror; with the transition removed from the mirror it
starts at 156 ms, about one whole transition early.

The one showing what comes next is not a mirror and has nothing to stay in step
with, since what it shows has not happened yet. Playing the change out there
would only blur it during the seconds it is being read, so it lands at once.
That also saves one full-document capture per page turn, measured at 24–38 ms,
though that is a side benefit.

The previews are updated on two events, which mean different things.
`vit:move-begin` is where the deck is _going_, dispatched before it captures.
Updating on it, the mirror begins its own move at the same time as the
audience's instead of a tenth of a second later. That delay came from
`vit:move-here` only arriving once the capture and the update are done, some
37 ms in, with the preview's own capture after that. Measured on the tutorial, a
frame that draws itself used to start 100 ms later in the mirror than in the
main window, consistently; updated on `begin` it lands within about 50 ms either
way, which is the noise of two windows sampled at different frames.
`vit:move-here` is where the deck _is_, and it corrects the preview when a move
was overtaken by the next one: `begin` is a prediction, `here` is the fact.

The counter and progress bar in both controllers follow the position
published by the stage on `vit:drawn`. This keeps the displayed number and
the slide label attached to pen samples in sync.

**When the toolbar is out.** At the desk and in the overview it is furniture and
stays visible. Over a page being shown it is chrome and should not cover the
slide, so it is out only while somebody is reaching for it or has keyboard focus
in it.

A hidden toolbar must not be hit-testable, or the corner of the page it sits in
would swallow the press that turns the page. Being hoverable and being pressable
are controlled by the same switch, `pointer-events`. So the pointer arrives not
on the toolbar but on `.vit-reach`, a patch of page beneath it. The patch is
fixed to the same corner of the window, so the two cover the same area, and it
is a child of the deck in the document, so a press on it bubbles to the deck
and turns the page like any other. The stylesheet caps the toolbar's width at
the patch's, so the patch always covers it.

The pointer's location is tracked by where it _arrives_: `pointerover` bubbles,
so one listener learns, for every arrival anywhere in the document, whether it
was in that corner. Departures are ignored, because the pointer leaving one
element means arriving on another. The one departure that counts is the pointer
leaving the window. Where nothing can hover (`any-hover: none`) there is no way
to reach for the toolbar, so there it stays out.

While the deck is moving, none of these events are trusted. See below.

**The desk's boundaries.** Two of the desk's sizes are set by the presenter: the
width of the rail, and the height the deck leaves for the notes. The gap between
two parts is a grid track of its own, so the boundary is `.vit-grip`, an element
the pointer can land on rather than a gap between two elements, marked with
three dots and dragged. The browser decides which grip is being dragged: it
hit-tests the grip and hands it the pointer, and the rest of the drag arrives
there. The drag reads how far the pointer has moved, against the size the
element itself reports; the limits come from the stylesheet, in the clamps
around the two properties. A double-click resets to the stylesheet's default
size, and dragged sizes are remembered the same way as the theme and the speed.

The grips are `role="separator"` and not focusable, which in ARIA is a divider
rather than a widget: accurate, but it does not say they can be moved. Making
them movable from the keyboard would need a focusable separator with
`aria-valuenow`, and arrow keys that the deck must then ignore.

**Why the two sizes are registered properties.** `--vit-rail` and `--vit-split`
are declared `inherits: false` and written on the body, which is the element
laid out against them and their only reader. This is for performance. A custom
property that inherits, changed on `<html>`, invalidates the style of every
element in the document, and a Typst deck is enormous: the tutorial has 64,786
elements, mostly the `<use>` elements a page's glyphs are drawn with. Measured
across a 60-step drag of the rail:

|                                                   | wall    | style recalc | layout |
| ------------------------------------------------- | ------- | ------------ | ------ |
| inherited, written on `<html>`                    | 1714 ms | 1014 ms      | 205 ms |
| registered `inherits: false`, written on the body | 700 ms  | 33 ms        | 204 ms |

Chrome has no fast path for a property nothing references, either: writing an
invented `--nobody-reads-this` on the root 60 times costs 1739 ms of style
recalculation on the same document, and Safari 26 spends 13.6 s on the same
thing. Writing a custom property on the root is never cheap.

The two engines favour opposite choices here, which matters before anyone
changes this. The same 60 writes, each followed by a forced layout:

|                                                   | Chrome  | Safari 26   |
| ------------------------------------------------- | ------- | ----------- |
| inherited, written on `<html>`                    | 1014 ms | 188–429 ms  |
| registered `inherits: false`, written on the body | 33 ms   | 935–1051 ms |

Chrome is 30× faster one way and Safari 4× faster the other, so no choice suits
both. This one favours Chrome, and the worst case is about the same either way.
`syntax: "*"` in place of `<length>` changes nothing in Safari, so the cost
there is not type checking. The same cost is why `--vit-box` moved out of the
deck's `ResizeObserver`: it has to be on the root, where the transition
pseudo-elements can inherit it, so it is written once per render instead of
once per frame of a drag. The observer keeps what really depends on resizing:
measuring the paths again.

**What a transition does to the pointer.** While one runs, the captured page is not
hit-tested _at all_. Measured: `elementFromPoint` answers `<html>` everywhere,
including over a plain unnamed element placed above everything else, and an
element's own listeners do not fire. The document still receives every pointer
event, with its **position intact** and its **target set to `<html>`**. So:

| what it needs                                                        | while the deck moves   |
| -------------------------------------------------------------------- | ---------------------- |
| the pointer's position (the laser's dot and its tracer)              | true, and they keep up |
| the pointer's target (the toolbar knowing it is being reached for)   | unknowable             |
| a click or wheel over the stage                                     | routed from the document by cached coordinates |
| a touch starting on a captured element                              | not delivered to that element |

Only what was captured stops responding, which is why `boxed` leaves root out:
at the desk only the page's box is a picture, and the rail beside it responds
throughout except during the capture.

The toolbar therefore keeps its last state while `vit.moving` instead of
reacting to the departure a transition fakes. Measured on the tutorial with a
700 ms page turn and the pointer resting on the toolbar, `pointerleave` fires at
18 ms and `pointerenter` again at 735 ms; if those were trusted, the toolbar
would be hidden for the whole transition. The browser's own hit test some 13 ms
after the move is done corrects the state, including when the pointer really did
leave in the meantime, since it then arrives somewhere else and reports it.

A click or wheel whose target is the document root during a transition is
routed by the stage's cached rectangle. Normal targets keep their own handlers,
so an event is handled once. Cached rectangles exclude links, controls, code,
tables and floating chrome; open dialogs and the black screen keep their modal
guard. The cache follows frame, mode and geometry changes, without measuring
the stage on every wheel event. Mouse, wheel and keyboard navigation all count
from the target already accepted, including while a transition is being
captured. Wheel navigation consumes accumulated distance and keeps its
sub-threshold remainder; a reversal discards the old direction's remainder.
There is no timed cooldown or delayed input queue.

**What the two sides agree on.** The Typst side writes markup and the runtime
reads it; between them is one untyped protocol, so it is documented here and
checked in `tests/invariants.mjs`.

| written by Typst                                                 | read by            | what it says                                                                  |
| ---------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------- |
| `.vit-deck[data-duration,-easing,-theme,-version]`               | runtime            | the deck's pace, its chrome theme, the version in the help                    |
| `.vit-group`                                                     | runtime, CSS       | one page. Its box is what the mode zooms carry                                |
| `.vit-slide[data-transition]`                                    | runtime, CSS       | one frame: the types of the transition into it                                |
| `.vit-page[data-src]`                                            | frames.js          | the frame's drawing, a file of the bundle (`frames/<page>.<frame>.svg`)        |
| `.vit-deck[data-steps]`                                          | runtime            | how many presses every frame takes, in document order, one list for the deck  |
| `.vit-deck[data-plays]`                                          | hoist.js           | how many of tween's pointers every frame takes, in document order, likewise   |
| `.vit-page > svg`                                                | the rail           | the page's drawing (frames.js puts it in); a thumbnail is a `<use>` of it      |
| `.vit-note`                                                      | runtime            | the page's speaker notes, never in the layout                                 |
| `a[href]` in a drawing or a note                                 | runtime            | a link: to a frame of the deck if its file is one (`<page>.<frame>.svg#label`) |
| `.vit-rail > .vit-thumb > .vit-cap`, `.vit-stand`, `.vit-dots i` | runtime, CSS       | one thumbnail: caption, the picture's slot, one dot per position              |
| `.vit-bar [data-act]`                                            | runtime            | a toolbar button, by what it does                                             |
| `.vit-bar [data-icon][data-title]`                               | runtime            | one of a button's two faces, and the words that go with it                    |
| `.vit-settings [data-set]`, `[data-out]`, `[data-value]`         | runtime            | a control, its readout, and a segmented button's value                        |
| `.vit-settings [data-set="trail-mode"] [data-value]`          | chrome             | `fade` or `keep`: the presenter's fading or persistent trail preference       |
| `.vit-settings [data-act="clear-strokes"]`                   | chrome             | clear persistent strokes for the current semantic page                       |
| `.vit-strokes`                                                | chrome, CSS        | an empty SVG for persistent stroke paths, populated during the session       |
| `const vitRegions`                                               | hoist.js           | one row per marked region, by id (`frame label n`): its boxes in the page's units |
| `const vitMarks`                                                 | runtime            | what each key declared: the types of its own transition                       |

| written by the runtime                                             | read by          | what it says                                                                                              |
| ------------------------------------------------------------------ | ---------------- | --------------------------------------------------------------------------------------------------------- |
| `<html data-mode>`                                                 | CSS              | `present`, `desk` or `overview`; the only record of the mode                                              |
| `<html data-theme>`                                                | CSS              | the chrome's light or dark, resolved from `deck(theme:)` and the system                                   |
| `.vit-deck[data-ready]`                                            | CSS              | the scripts have run; before that nothing is shown                                                        |
| `:root{--vit-width,--vit-height}` in `#vit-style` (frames.js)      | CSS              | the stage's proportions, the first drawing's `viewBox`                                                    |
| `vit:frame` on `document` (frames.js)                              | hoist.js, runtime | a frame's drawing is in: `detail.frame` is its place in the deck                                          |
| `.vit-page > .vit-mark[data-vit-key][data-vit-at][data-vit-box]` (hoist.js) | runtime, CSS | one marked region: its own element, and the boxes the page drew it in                               |
| `style.viewTransitionName` on `.vit-mark`                          | CSS, the browser | what pairs with what; the element itself is the Typst side's                                              |
| `.vit-stand[data-shows]`                                           | itself           | which frame the thumbnail is pointing at, and its region version                                         |
| `is-active`, `is-here`, `is-reached`, `is-on`, `is-now`, `is-peek` | CSS              | the frame on stage, the page we are on, the toolbar being reached for, a dot passed / current / previewed |

A control the document emits but nothing binds fails silently instead of
throwing, which is why `data-act`, `data-set` and `data-out` are checked against
the runtime's own tables.

**Fidelity.** Typst's SVG export outputs glyph outlines (`<path>`, no
`<text>`), so rendering is Typst's own and independent of installed fonts, and
a frame is the same page on paper and in the browser. The PDF and the browser,
compiled from one source, are compared pixel by pixel by `tools/verify.mjs`;
the remaining difference is anti-aliasing between the two rasterisers.

**When a drawing may move.** One rule, decided in one place: a drawing moves
only while its frame is the one on stage, the deck is showing that frame rather
than a grid of thumbnails, and no transition is in flight. A snapshot is still,
so a playing element would jump when the snapshot is removed. This is a property
of the state, and the count of transitions in flight is part of the state.
Loading pauses off-stage frames once. Later renders update the frame leaving
and the frame arriving; animation enumeration runs only when their play state
changes. Starting a transition pauses the current drawing, and ending the last
transition lets it play again. It used to
be decided in three places: one paused the frames that were not on stage, one
paused the current frame when the mode changed, and the transition played it
again _if it was still the latest_. A transition overtaken by the next one then
left the page it landed on paused for good.

**Where the motion lives.** Element animation is not part of the deck:
`packages/tween` handles N states of one drawing and the browser moving between
them, with no notion of pages. It writes its own label grammar (`tween:name` on
the container, `tween@i` on each state), derives the keyframes, and hands them
to `waapi`, a binding that keeps no registry of its own because
`getAnimations({ subtree: true })` already is one. The deck is a host: it
decides _when_ to step, because a step is one of its positions, and it marks its
animations `vit-step` so it can find them again. Names with a colon are reserved
for the deck's events, which a listener can be attached to; names with a hyphen
are classes, attributes or, here, an animation's `id`.

**Path reconciliation.** Two states are interpolated node by node, and the
browser interpolates two paths only if they are the same list of commands.
Typst's exporter writes the same drawing differently depending on where its
points lie (a leading empty subpath, `h`/`v` for a segment that happens to be
axis-aligned), so tween's `paths.js` reconciles them.

The computed `d` values of the states (a fixed grammar, the browser's own
serialisation) are walked side by side, and a command is rewritten only where
the states differ: `H`/`V` against `L` become `L`, `S`/`T` against `C`/`Q` are
written in full, an empty subpath is dropped where the other side has none, a
line against a curve is written as the equivalent straight curve, and a path
with fewer segments is padded with zero-length segments at the end of its
subpath (they draw nothing), so a polygon grows from its last vertex and a line
extends from its end. Where both states agree, nothing is touched. Coordinates
are copied verbatim, in one pass, linear in the length. To choose where new
vertices come from, draw every state with the same points and stack the spare
ones where they should start (the tutorial's "Designing the states" page).

`tools/paths.mjs` runs it under Node against a table of cases.
