import {
  inOverview, atDesk, state, groups, groupCount, deck, slides, root, groupOfFrame, POSITIONS,
  rail
} from "./model.js";

export function createInput({ move, go, goto, next, previous }) {
  const toggleOverview = () => move({ mode: inOverview() ? "present" : "overview" });
  const toggleDesk = () => move({ mode: atDesk() ? "present" : "desk" });
  /* the selected page, full size */
  const present = () => move({ mode: "present" });

  /* Choosing a position: from the overview it opens the page, from the desk or
     the presentation it is simply where we go. */
  const pick = (frame, step) => move({ frame, step: step ?? 0, mode: inOverview() ? "present" : state.mode });

  /* ── input ────────────────────────────────────────────────────────── */

  const NEXT = new Set(["ArrowRight", "ArrowDown", "PageDown", " ", "Enter", "n", "j"]);
  const PREVIOUS = new Set(["ArrowLeft", "ArrowUp", "PageUp", "Backspace", "p", "k"]);

  const onKey = event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target;
    if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;

    if (atDesk() && event.key === "Enter") { event.preventDefault(); present(); return; }   // Enter presents; the other "next" keys walk the deck

    if (NEXT.has(event.key)) { event.preventDefault(); next(); }
    else if (PREVIOUS.has(event.key)) { event.preventDefault(); previous(); }
    else if (event.key === "Home") { event.preventDefault(); pick(0); }
    else if (event.key === "End") { event.preventDefault(); pick(groups[groupCount - 1].from); }
    else if (event.key === "a" || event.key === "o") { event.preventDefault(); toggleOverview(); }
    else if (event.key === "Escape" && !atDesk()) {
      event.preventDefault();
      if (inOverview()) toggleOverview(); else toggleDesk();
    }
    else if (event.key >= "1" && event.key <= "9") {
      event.preventDefault();
      pick(groups[Math.min(parseInt(event.key, 10) - 1, groupCount - 1)].from);
    }
  };

  /* Where in a box a pointer is, as two fractions; outside it, nothing. */
  const fractionOf = (pointer, element) => {
    const bounds = element.getBoundingClientRect();
    const x = (pointer.clientX - bounds.left) / bounds.width;
    const y = (pointer.clientY - bounds.top) / bounds.height;
    return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
  };
  const tap = x => x < 1 / 3 ? previous() : next();

  /* Captured elements stop being hit-tested, but pointer coordinates still
     arrive at the document. Keep the stage and its exclusions at layout
     changes, not on every wheel event. The exclusions keep a link, a code
     block, or furniture over the stage from turning into a navigation area
     just because the browser currently reports <html> for its target. */
  const INTERACTIVE = "a, button, input, select, textarea, pre, table, [contenteditable]";
  let inputBounds = null, inputBlocks = [], inputFrame = -1, inputMode = null;
  const cacheInputBounds = (force = false) => {
    if (!force && inputFrame === state.current && inputMode === state.mode) return;
    inputFrame = state.current;
    inputMode = state.mode;
    inputBounds = deck.getBoundingClientRect();
    const candidates = [
      ...(slides[state.current]?.querySelectorAll(INTERACTIVE) ?? []),
      ...[...document.body.children].filter(element => element !== deck && !element.contains(deck)),
    ];
    inputBlocks = candidates.flatMap(element => {
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility !== "visible" || style.pointerEvents === "none") return [];
      return [...element.getClientRects()].filter(bounds => bounds.width > 0 && bounds.height > 0)
        .map(bounds => ({ element, bounds }));
    });
  };
  const fractionIn = (pointer, bounds) => {
    if (!bounds?.width || !bounds.height) return null;
    const x = (pointer.clientX - bounds.left) / bounds.width;
    const y = (pointer.clientY - bounds.top) / bounds.height;
    return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
  };
  const locate = (clientX, clientY) => {
    const pointer = { clientX, clientY };
    return blockedPoint(pointer) ? null : fractionIn(pointer, inputBounds);
  };
  // A dialog may close without a layout change or another pointer press.
  // Its live `open` flag keeps a cached modal rectangle from blocking ink.
  const blockedPoint = pointer => inputBlocks.some(({ element, bounds }) =>
    (element.localName !== "dialog" || element.open) && fractionIn(pointer, bounds));
  const capturedPointer = event => state.busy && !inOverview()
    && (event.target === root || event.target === document.body)
    && !blockedPoint(event);

  /* Clicking the page: the left third goes back, the rest forward. Anything
     the layout put there that answers a click of its own is left alone. */
  const onDeckClick = event => {
    if (event.defaultPrevented || event.target.closest(INTERACTIVE)) return;
    if (state.held && event.pointerType !== "mouse") return;   // pointing by touch is not a page turn
    const fraction = fractionIn(event, inputBounds);
    if (fraction) tap(fraction.x);
  };

  /* Clicking the rail: a dot is its own position, a thumbnail is its page
     (or, if one of its dots is being previewed, that position). */
  const onRailClick = event => {
    const dot = event.target.closest(".vit-dots i");
    if (dot) { if (dot.vitPosition) pick(dot.vitPosition.frame, dot.vitPosition.at); return; }
    const thumbnail = event.target.closest(".vit-thumb");
    const groupIndex = groups.findIndex(group => group.thumbnail === thumbnail);
    if (groupIndex < 0) return;
    if (state.peeked && groupOfFrame[state.peeked.frame] === groupIndex) pick(state.peeked.frame, state.peeked.at);
    else pick(groups[groupIndex].from, 0);
  };

  /* ── links ──────────────────────────────────────────────────────────
     A link or a reference to an element of the deck is written by Typst's
     export as the file of the frame that holds the element, and an anchor in
     it: `3.1.svg#goal` in another frame's drawing (relative to that drawing's
     own file), `#goal` within one frame, `frames/3.1.svg#goal` in the notes.
     In the deck that is a place: the frame whose file it names, landed on as
     any page turn is, and on the frame already on stage nothing moves. A link
     to anything else (a page elsewhere, the PDF) is the browser's to follow. */
  let frameOfFile;
  const follow = link => {
    const href = link?.getAttribute("href");
    if (!href) return false;
    const page = link.closest(".vit-page");
    let target;
    /* a link the layout wrote by hand may not be a URL at all: the browser's */
    try { target = new URL(href, page ? new URL(page.dataset.src, document.baseURI) : link.ownerDocument.baseURI); }
    catch { return false; }
    target.hash = "";
    const frame = frameOfFile.get(target.href);
    if (frame == null) return false;
    go(frame);
    return true;
  };
  const onLinkClick = event => {
    if (!event.defaultPrevented && follow(event.target.closest?.("a[href]"))) event.preventDefault();
  };

  let touchStartX = 0, touchStartY = 0, swiping = false;
  const onTouchStart = event => {
    const touch = event.changedTouches[0];
    swiping = !!fractionOf(touch, deck);
    touchStartX = touch.clientX;
    touchStartY = touch.clientY;
  };
  const onTouchEnd = event => {
    if (!swiping || state.held) return;            // no swiping while the pointer is someone else's
    const deltaX = event.changedTouches[0].clientX - touchStartX;
    const deltaY = event.changedTouches[0].clientY - touchStartY;
    if (Math.abs(deltaX) > 44 && Math.abs(deltaX) > Math.abs(deltaY)) (deltaX < 0 ? next : previous)();
  };

  /* Navigation consumes distance, never elapsed time. Small trackpad deltas
     add up to 40px; reversing clears the old direction's remainder. Each
     event can turn at most one position, even a very large delta, and only
     its sub-threshold remainder carries over. That keeps a strong event from
     jumping several pages while consecutive mouse notches act immediately.
     The speaker preview and vit.wheel use the same accumulator. */
  let wheelTotal = 0, wheelDirection = 0;
  const wheel = event => {
    if (event.ctrlKey || !Number.isFinite(event.deltaY) || !event.deltaY) return;
    const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? inputBounds?.height || innerHeight : 1;
    const delta = event.deltaY * units, direction = Math.sign(delta);
    if (direction !== wheelDirection) wheelTotal = 0;
    wheelDirection = direction;
    wheelTotal += delta;
    if (Math.abs(wheelTotal) < 40) return;
    wheelTotal %= 40;
    (direction > 0 ? next : previous)();
  };
  const onWheel = event => {
    if (!event.defaultPrevented && !inOverview() && !event.target.closest(INTERACTIVE) && fractionIn(event, inputBounds)) wheel(event);
  };

  /* "#3" = page 3, first position; "#3.4" = page 3, fourth position (frames and steps flattened) */
  const fromHash = () => {
    const match = /^#(\d+)(?:\.(\d+))?$/.exec(location.hash);
    if (!match) return POSITIONS[0];
    const group = groups[Math.min(Math.max(parseInt(match[1], 10) - 1, 0), groupCount - 1)];
    return group.positions[
      Math.min(Math.max(match[2] ? parseInt(match[2], 10) - 1 : 0, 0), group.positions.length - 1)];
  };

  const initializeInput = () => {
    frameOfFile = new Map(slides.map((slide, frame) =>
      [new URL(slide.querySelector(".vit-page").dataset.src, document.baseURI).href, frame]));
    document.addEventListener("keydown", onKey);
    deck.addEventListener("vit:drawn", () => cacheInputBounds());
    new ResizeObserver(() => cacheInputBounds(true)).observe(deck);
    addEventListener("resize", () => cacheInputBounds(true));
    document.addEventListener("scroll", () => cacheInputBounds(true), true);
    document.addEventListener("pointerdown", () => { if (!state.busy) cacheInputBounds(true); }, true);
    /* Normal events stay on their own roots. Only the browser's missing
       snapshot target gets a coordinate fallback, once, at the document. */
    deck.addEventListener("click", onDeckClick);
    document.addEventListener("click", event => { if (capturedPointer(event)) onDeckClick(event); });
    document.addEventListener("click", onLinkClick);
    rail?.addEventListener("click", onRailClick);
    deck.addEventListener("touchstart", onTouchStart, { passive: true });
    deck.addEventListener("touchend", onTouchEnd, { passive: true });
    deck.addEventListener("wheel", onWheel, { passive: true });
    document.addEventListener("wheel", event => { if (capturedPointer(event)) onWheel(event); }, { passive: true });
    /* follow the address bar (replaceState does not fire this, so our own writes don't loop back) */
    addEventListener("hashchange", () => goto(fromHash()));
  };
  return { initializeInput, fromHash, follow, tap, wheel, locate };
}
