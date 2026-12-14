# The introspection budget

[Player internals](internals.md)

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
   holds it at its anchor while it glides (`pin` in `web/runtime/marks.js`), which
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
