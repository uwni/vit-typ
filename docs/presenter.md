# Player controls and speaker view

[Player internals](internals.md)

**The deck and its chrome.** `web/runtime.js` drives transitions and exposes
`window.vit`. Modules in `web/runtime/` handle the model, input, thumbnails,
marks and animation steps. `web/chrome.js` controls the toolbar, the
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
copies the same page's lines and receives the same point appends; no iframe
DOM access or per-point messages are needed. A transparent parent hit surface
over the current preview supplies touch gestures while its iframe remains
non-interactive; it is enabled only for the active persistent ink tool.

**The stylesheet a deck carries.** `<style id="vit-style">` holds the page's
size, which frames.js writes in front of the rest from the first drawing, then
the deck's constants, then tween's rules, then the styles bundled from
`web/layout.css` and `web/deck.css`, then the effects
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

Its two previews are this same document in windows whose names say what they
are, `vit-mirror` and `vit-mirror-ahead`. That is how each knows to present and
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

The counter and the progress bar are drawn from the same two events, so they run
ahead of the audience by that much. That is intended, and it is different from a
picture running ahead: an early number is read as a number, but an early picture
is read as the screen.
