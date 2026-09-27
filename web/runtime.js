/* ── vit · runtime ─────────────────────────────────────────────────
   The player. Two jobs:
   · Transitions: a page or frame change starts one View Transition with the
     types the Typst side wrote on the frame. Everything visual is in deck.css
     under :active-view-transition-type(), so an effect is a CSS-only change.
   · Stepping: the arrow keys walk the states of the drawings on a frame,
     which tween interpolates. Animations that play by themselves are only
     paused by the deck.
   This file is only the deck. What floats over it (the toolbar, the laser
   pointer, the settings panel, the speaker view) is chrome.js, which is
   written against `window.vit` and the events below and could be replaced
   whole. Nothing here knows it exists.
   No dependencies; opens straight from file://.                            */

(() => {
  "use strict";

  /* The file only defines; initialize() at the end runs, in one place and in order. */

  const root = document.documentElement;
  let deck, slides, frameCount;

  /* ── group = one page, frame = one layout state of that page ────────
     Navigation walks frames, the overview shows groups. The title is the
     thumbnail's caption, which the browser has flattened to plain text. */
  const groups = [];         // { element, title, from, to, positions }  `to` exclusive
  const groupOfFrame = [];   // frame index → group index
  let groupCount = 0;

  /* deck(duration:), deck(easing:): the Typst side decides every default, this side only reads */
  let defaultDuration, EASING;

  /* Every duration in the stylesheet is divided by this, and so are the step
     animations, which are timed here. It is the presenter's knob, so who offers
     it and who remembers it is the chrome's business; the deck only has a
     speed. */
  let speed = 1;
  const scaledDuration = duration => Math.round(duration / speed);
  const setSpeed = value => {
    speed = Math.min(4, Math.max(0.25, Math.round(value * 100) / 100));
    root.style.setProperty("--vit-speed", speed);
  };

  /* ── the state ────────────────────────────────────────────────────────
     Everything the deck is. `current` is the frame on stage and `want` the frame
     accepted: they differ only while a transition runs, because the update half
     does not run until the old snapshot is captured, and a press arriving
     meanwhile has to count from the target already taken. `mode` is the same
     for which of the deck and the rail are shown: the mode we are going to,
     which is what a press arriving mid-zoom should be judged by. What is on
     screen until the update half runs is `<html data-mode>`, which render()
     writes. `peeked` is the position a hovered dot is previewing in place of
     the rail's own answer, and `busy` how many transitions are in flight.
     While any is, the stage is a picture and nothing on it may move.

     Nothing else holds any of this, and nothing reads it back off the DOM:
     `<html data-mode>` is written by render() and read only by the stylesheet.
     move() is the one thing that changes it. */
  let current = -1, want = -1, mode = "present", peeked = null, busy = 0;

  let reduced, canTransition;
  /* A preview inside the speaker view: it presents, and shows no rail. One of
     the two runs ahead of the audience, with nothing yet to be in step with,
     so a page change lands there at once; the other is a mirror and plays it
     out, which is what keeps its drawings in step with theirs. */
  const mirror = window.name.startsWith("vit-mirror");
  const ahead = window.name === "vit-mirror-ahead";

  const clamp = frame => (frame < 0 ? 0 : frame > frameCount - 1 ? frameCount - 1 : frame);

  /* A frame's own state, by frame: which step it is on, what its drawings are
     (worked out once, when it is first stepped), and what a cross-fade in
     progress owes to put back. On the model's side, not written onto the nodes:
     an index into these is the same index the rest of the model uses. */
  const stepOfFrame = [], plans = [], owed = [];
  const at = frame => stepOfFrame[frame] || 0;
  const inOverview = () => mode === "overview";
  const atDesk = () => mode === "desk";
  const presenting = () => mode === "present";

  /* ── positions = frames × steps, flattened into one sequence ───────────
     To the audience a frame and a step are the same thing, "one more press", so
     the dots, the counter, the progress bar, the hash and the speaker view's
     "next" all read this sequence and never tell them apart. POSITIONS is
     every position as { frame, at, index }, group.positions those of one page;
     deckStart[frame] is where a frame starts, pageStart[frame] where it starts
     within its page. */
  const POSITIONS = [], pageStart = [], deckStart = [];

  /* deck(…) parameters, the presenter's speed, what this browser can do */
  const settings = () => {
    STEPS = (deck.dataset.steps || "").split(" ").filter(Boolean).map(Number);
    defaultDuration = parseInt(deck.dataset.duration, 10);
    EASING = deck.dataset.easing.split(" ").map(Number);   // the four numbers of a cubic Bézier
    reduced = matchMedia("(prefers-reduced-motion: reduce)");
    canTransition = typeof document.startViewTransition === "function";
  };

  /* How many steps every frame has, in document order, so the whole model is
     known before a single page is opened. One list on the deck rather than an
     attribute per frame: a page that stated its own frames' counts would put
     the answer to a compile-time query into something another query reads, and
     the document would take an introspection pass longer to settle. */
  let STEPS = [];
  const stepCount = frame => STEPS[frame] || 0;

  /* pages, frames and steps into the position sequence */
  const buildModel = () => {
    const thumbnails = [...(rail?.children ?? [])];
    for (const element of deck.querySelectorAll(".vit-group")) {
      /* One page is a group in the deck and a thumbnail in the rail, in the
         same order, because the deck emitted both from one list of pages. */
      const thumbnail = thumbnails[groups.length];
      const caption = thumbnail?.querySelector(".vit-cap span");
      const group = {
        element, thumbnail,
        stand: thumbnail?.querySelector(".vit-stand"),
        title: caption ? caption.textContent.trim() : "",
        from: groupOfFrame.length, to: groupOfFrame.length,
      };
      for (const _ of element.querySelectorAll(".vit-slide")) { groupOfFrame.push(groups.length); group.to++; }
      groups.push(group);
    }
    groupCount = groups.length;
    for (const group of groups) {
      group.positions = [];
      for (let frame = group.from; frame < group.to; frame++) {
        pageStart[frame] = group.positions.length;
        deckStart[frame] = POSITIONS.length;
        for (let step = 0; step <= stepCount(frame); step++) {
          const position = { frame, at: step, index: POSITIONS.length };
          group.positions.push(position);
          POSITIONS.push(position);
        }
      }
    }
  };

  /* the index of a frame at a step; without a step, at the frame's current one */
  const positionIndex = (frame, step) => deckStart[frame] + (step ?? at(frame));
  const progress = frame =>
    `${POSITIONS.length < 2 ? 100 : (positionIndex(frame) / (POSITIONS.length - 1)) * 100}%`;

  /* "3" or "3.2": only a page with more than one position gets the dot */
  const label = (frame, step) => {
    const group = groups[groupOfFrame[frame]];
    return (groupOfFrame[frame] + 1)
      + (group.positions.length > 1 ? `.${pageStart[frame] + (step ?? at(frame)) + 1}` : "");
  };

  /* the page's speaker notes, as the layout carries them */
  const noteOf = frame => groups[groupOfFrame[frame]].element.querySelector(".vit-note")?.innerHTML ?? "";

  /* Everything the state is, on the screen, and nothing else: which frame is
     on stage, which mode is up, what the rail and the toolbar show. It moves
     nothing and decides nothing, so running it twice is the same as running
     it once.

     A hovered dot is the one exception: a preview changes only what
     one thumbnail shows, so it calls syncRail() alone rather than redrawing
     every frame's class on every pointer move. */
  let held = false;   // the pointer is someone else's for now: see vit.hold

  const render = (scroll = false) => {
    root.dataset.mode = mode;
    slides.forEach((slide, frame) => {
      slide.classList.toggle("is-active", frame === current);
      if (frame !== current) halt(frame);
      runAnimations(frame);
    });
    syncRail(scroll);
    /* and the ground under the deck, which is the same page by another route:
       what it shows is what the deck shows, so a frame in which the deck is
       captured and its snapshot is not up yet is not a hole */
    point(plate, current);
    /* The zoom's lens is a quarter of the page, and only the browser knows how
       wide it came out. Drawn from the state here rather than chased whenever
       the box changes: a custom property on the root costs the whole document
       a recalculation, and the desk's boundaries are draggable. */
    root.style.setProperty("--vit-box", `${deck.clientWidth}px`);
    /* said out for whatever is drawn from the state and is not the deck's:
       the toolbar's counter, the notes beside the page, a speaker view */
    deck.dispatchEvent(new CustomEvent("vit:drawn", { detail: { index: current, step: at(current), mode } }));
  };

  /* Report where we are to the address bar and to any listener. This runs on
     every page change and every step, but not on a change of mode, which is a
     transition but not a move. */
  const announce = (scroll = false) => {
    render(scroll);
    /* A followed path is a string of pixels, so it is measured again whenever
       the layout has moved. Only a frame that is on screen has a box to
       measure it against, which is why this comes after render and not before. */
    waapi.refit();
    try { history.replaceState(null, "", `#${label(current)}`); } catch { }
    deck.dispatchEvent(new CustomEvent("vit:move-here", { detail: { index: current, step: at(current) } }));
  };

  /* One for one with `vit:move-here`, including moves with nothing to animate
     and moves cut short by the next. Opening the overview announces neither. */
  const moveDone = frame =>
    deck.dispatchEvent(new CustomEvent("vit:move-done", { detail: { index: frame, step: at(frame) } }));

  /* Hover preview: temporarily show a frame at a step in its group's
     thumbnail; null restores. The step is the frame's own state, so it is
     moved for the preview and moved back on leave; syncRail shows it. */
  const unpeek = () => {
    if (peeked) stepTo(peeked.frame, peeked.was, true);
    peeked = null;
  };
  const peek = (frame, step) => {
    unpeek();
    if (frame != null) { peeked = { frame, was: at(frame), at: step }; stepTo(frame, step, true); }
    syncRail();
  };

  /* Which frame a thumbnail shows: the one being previewed, else the current
     frame while we are on that page, otherwise the last frame (which rests at
     its last step; see stage). Nothing here moves the deck: it points each
     stand-in at a frame and writes what is on, which is all a rail is.

     `scroll` brings the current thumbnail into view: "center" when the
     overview opens, so you can see where you are, and true (nearest) on a
     move, so the rail does not jump. Hovering a dot passes neither: a preview
     must leave the rail where the reader put it. */
  const syncRail = (scroll = false) => {
    const now = positionIndex(current);
    groups.forEach((group, groupIndex) => {
      if (!group.thumbnail) return;
      const here = groupOfFrame[current] === groupIndex;
      const peekHere = peeked && groupOfFrame[peeked.frame] === groupIndex;
      point(group.stand, peekHere ? peeked.frame : here ? current : group.to - 1);
      group.thumbnail.classList.toggle("is-here", here);
      if (scroll && here && !presenting()) {
        group.thumbnail.scrollIntoView({ block: scroll === "center" ? "center" : "nearest" });
      }
      /* Dots show progress, not position: everything passed is solid, the current
         one a notch brighter. The same rule applies to every page: pages behind
         us are fully solid, pages ahead fully hollow. */
      group.dots?.forEach((dot, dotIndex) => {
        const position = group.positions[dotIndex];
        dot.classList.toggle("is-on", position.index <= now);
        dot.classList.toggle("is-now", position.index === now);
        dot.classList.toggle("is-peek", !!peekHere && position.frame === peeked.frame && position.at === peeked.at);
      });
    });
  };

  /* The dots pair off with the page's positions in order: the nth dot is the
     nth position. A caption too wide for the rail is clipped to an ellipsis and
     left at that: a tooltip would have to repeat the text the browser laid out,
     which only the browser knows. */
  const readDots = () => {
    for (const group of groups) {
      const strip = group.thumbnail?.querySelector(".vit-dots");
      if (!strip) continue;
      group.dots = [...strip.children];
      group.dots.forEach((dot, dotIndex) => {
        const position = group.positions[dotIndex];
        if (!position) return;
        dot.vitPosition = position;
        /* hovering swaps the thumbnail to that step, so there is no need to open
           the page to see which step is which */
        dot.addEventListener("pointerenter", () => peek(position.frame, position.at));
      });
      strip.addEventListener("pointerleave", () => peek(null));
    }
  };

  /* ── the same key several times on one page ─────────────────────────
     A name pairs with exactly one counterpart, so "one becomes three" has to
     be cloned on the smaller side: copy the single one twice in place and name
     all three, and three copies leaving one spot for three destinations reads
     as a split. The reverse is a merge. What is cloned is the placed region,
     whose <use> references resolve against the document's own <defs>. */

  const marksOf = slide => {
    const byKey = new Map();
    for (const mark of slide.querySelectorAll(".vit-mark[data-vit-key]")) {
      byKey.set(mark.dataset.vitKey, [...(byKey.get(mark.dataset.vitKey) ?? []), mark]);
    }
    return byKey;
  };

  /* ── names ──────────────────────────────────────────────────────────
     m-<key>-<n>, n the occurrence of the key on its frame (the Typst side
     writes data-vit-key, and asserts what the key may contain).
     Given once, at load; spread() renames for one transition and restores. */
  const nameOf = (key, occurrence) => `m-${key}-${occurrence + 1}`;
  /* A name each, and whatever its object declared: the pair of effects and the
     names of its settings, as the Typst side wrote them into vitMarks. A mark
     that morphs carries them too. Its effects then match no animation rule
     (those want the side, vit-only-new or vit-only-old, which soloize puts in
     front of vit-mo), while the settings still reach its images. */
  const nameMarks = slide => {
    for (const [key, marks] of marksOf(slide)) {
      const own = vitMarks[key];
      marks.forEach((mark, occurrence) => {
        mark.style.viewTransitionName = nameOf(key, occurrence);
        if (own?.transition) mark.style.viewTransitionClass = `vit-mo ${own.transition}`;
      });
    }
  };

  /* A mark is a box of its own from the moment the document is parsed, so
     naming is all a frame needs and it happens once, at load. A name is what
     the browser pairs on, and only one writer may have it while a transition
     runs: soloize() writes "none" over the unpaired ones for the length of one,
     and a second writer would undo that. */
  const nameAll = () => { for (const slide of slides) nameMarks(slide); };

  /* Spread `elements` over `count` names: the name for an occurrence takes
     source floor(occurrence * sourceCount / count); a source taken a second
     time is cloned in place. Everything touched is recorded and restored after
     the transition. */
  const spread = (elements, count, key, undo) => {
    const sourceCount = elements.length, used = new Set();
    for (let occurrence = 0; occurrence < count; occurrence++) {
      const source = Math.floor((occurrence * sourceCount) / count);
      let element;
      if (used.has(source)) {
        element = elements[source].cloneNode(true);
        elements[source].parentNode.insertBefore(element, elements[source].nextSibling);
        undo.push(() => element.remove());
      } else {
        element = elements[source];
        used.add(source);
        const was = element.style.viewTransitionName;
        undo.push(() => { element.style.viewTransitionName = was; });
      }
      element.style.viewTransitionName = nameOf(key, occurrence);
    }
  };

  const balance = (from, to, undo) => {
    const fromMarks = marksOf(from), toMarks = marksOf(to);
    for (const [key, leaving] of fromMarks) {
      const entering = toMarks.get(key);
      if (!entering || leaving.length === entering.length) continue;     // one-sided keys enter/leave; equal counts need nothing
      const count = Math.max(leaving.length, entering.length);
      spread(leaving, count, key, undo);
      spread(entering, count, key, undo);
    }
  };

  /* Marks whose name is unmatched in this transition. One that declared an
     effect gets it as a class behind the side it has (vit-only-old on the frame
     being left, vit-only-new on the one entered). The side matters because
     WebKit styles both images of a named element whether or not they exist, and
     an animation on an image that does not exist is never torn down. One
     without an effect has its name dropped and folds back into root, so it
     moves with the whole page rather than by its own width. */
  const soloize = (from, to, undo) => {
    const names = slide =>
      new Set([...slide.querySelectorAll(".vit-mark")].map(mark => mark.style.viewTransitionName));
    const fromNames = names(from), toNames = names(to);
    const tag = (slide, other, side) => {
      for (const mark of slide.querySelectorAll(".vit-mark")) {
        if (other.has(mark.style.viewTransitionName)) continue;
        const was = mark.style.viewTransitionName, classes = mark.style.viewTransitionClass;
        const own = vitMarks[mark.dataset.vitKey];
        if (own?.transition) mark.style.viewTransitionClass = `${side} ${own.transition}`;
        else mark.style.viewTransitionName = "none";
        undo.push(() => { mark.style.viewTransitionName = was; mark.style.viewTransitionClass = classes; });
      }
    };
    tag(from, toNames, "vit-only-old");
    tag(to, fromNames, "vit-only-new");
  };

  /* A layer of a stack is a fragment of one drawing, laid out as the whole
     drawing with the other layers hidden, so a layer that is on two frames
     around different company keeps what it draws and changes its box. A group
     interpolates its box, and each image stretched into it would smear. So a
     layer on both frames is pinned: both images at their own size, held at a
     named point the layer has on both (the Typst side lists a layer's points,
     data-vit-points, its own before the hidden ones).

     The group moves and resizes its box with one easing, so an image placed at
     object-position p = Δa / Δs along an axis (a: the point's offset in the
     image, s: the image's size, Δ: new minus old) carries the point along the
     straight line from where it was to where it goes, under both images at
     once: at time t the box has grown by e(t)·Δs, and p of that is e(t)·Δa.
     Where the size does not change and the point moves, no percentage does
     that, so there the images get an animation of their own that moves them by
     e(t)·Δa, started with the group's and eased like it.

     Positions are the page's units (data-vit-box, data-vit-points), which the
     percentages do not care about. The pixels the stage shows a unit as are
     read off the element leaving, which is on the stage while this runs. */
  const pointsOf = element => (element.dataset.vitPoints ?? "").split(";").filter(Boolean)
    .map(entry => { const [key, x, y] = entry.split(" "); return [key, +x, +y]; });
  const boxOf = element => element.dataset.vitBox.split(" ").map(Number);
  const pin = (from, to, undo, ready) => {
    const entering = new Map([...to.querySelectorAll(".vit-mark[data-vit-points]")]
      .map(element => [element.style.viewTransitionName, element]));
    const rules = [];
    for (const leaving of from.querySelectorAll(".vit-mark[data-vit-points]")) {
      const transitionName = leaving.style.viewTransitionName;
      const arriving = entering.get(transitionName);
      if (!arriving || !transitionName || transitionName === "none") continue;
      const before = new Map(pointsOf(leaving).map(([key, x, y]) => [key, [x, y]]));
      const shared = pointsOf(arriving).find(([key]) => before.has(key));
      if (!shared) continue;
      const leavingBox = boxOf(leaving), arrivingBox = boxOf(arriving);
      const axes = [0, 1];
      const pointShift = axes.map(axis =>
        (shared[1 + axis] - arrivingBox[axis]) - (before.get(shared[0])[axis] - leavingBox[axis]));
      const sizeChange = axes.map(axis => arrivingBox[2 + axis] - leavingBox[2 + axis]);
      if (sizeChange.every(value => value === 0) && pointShift.every(value => value === 0)) continue;   // nothing moves inside: an ordinary morph
      const fraction = axes.map(axis => sizeChange[axis] !== 0 ? pointShift[axis] / sizeChange[axis] : 0.5);
      const position = fraction.map(value => `${value * 100}%`).join(" ");
      for (const element of [leaving, arriving]) {
        const classes = element.style.viewTransitionClass;
        element.style.viewTransitionClass = `${classes && classes !== "none" ? classes + " " : ""}vit-pin`;
        undo.push(() => { element.style.viewTransitionClass = classes; });
      }
      rules.push(`::view-transition-old(${transitionName}.vit-pin),::view-transition-new(${transitionName}.vit-pin){`
        + `block-size:100%;object-fit:none;object-position:${position}}`);
      const stuck = axes.filter(axis => sizeChange[axis] === 0 && pointShift[axis] !== 0);
      if (!stuck.length) continue;
      const bounds = leaving.getBoundingClientRect();
      const pixelsPerUnit = leavingBox[2] > 0 ? bounds.width / leavingBox[2] : bounds.height / leavingBox[3];
      const positionAt = share => axes.map(axis => {
        const offset = stuck.includes(axis) ? share * pointShift[axis] * pixelsPerUnit : 0;
        return `calc(${fraction[axis] * 100}% + ${offset}px)`;
      }).join(" ");
      ready.push(() => {
        const group = document.getAnimations()
          .find(animation => animation.effect?.pseudoElement === `::view-transition-group(${transitionName})`);
        if (!group) return;
        const timing = group.effect.getTiming(), easing = group.effect.getKeyframes()[0]?.easing ?? "linear";
        for (const [side, start, end] of [["old", 0, 1], ["new", -1, 0]]) {
          const animation = root.animate([{ objectPosition: positionAt(start), easing }, { objectPosition: positionAt(end) }],
            { pseudoElement: `::view-transition-${side}(${transitionName})`, duration: timing.duration, delay: timing.delay, fill: "both" });
          animation.startTime = group.startTime;
        }
      });
    }
    if (!rules.length) return;
    const sheet = document.createElement("style");
    sheet.textContent = rules.join("\n");
    document.head.appendChild(sheet);
    undo.push(() => sheet.remove());
  };

  /* ── stepping ───────────────────────────────────────────────────────
     One step shows a different state of every drawing on the frame and hands
     the pair to tween, which animates node by node; stepping back plays the
     same segment in reverse. The drawings step together, the count is the
     largest one, and shorter ones stop at their end. */

  const stepsOf = frame => {
    if (plans[frame]) return plans[frame];
    const slide = slides[frame];
    /* One container is one drawing, so the same key twice on a frame stays two
       of them; a drawing inside a state is an ordinary node, not a drawing. */
    const marks = tween.boxes(slide).map(box => ({
      key: box.dataset.tween || "a drawing",
      box,
      states: tween.states(box),
    }));
    for (const mark of marks) {
      mark.nodes = tween.nodes(mark.states, mark.key);
      /* a drawing that plays its states over time is not stepped; whether it
         does is its own business, so we ask rather than look */
      mark.plays = tween.plays(mark.box);
    }
    return (plans[frame] = { marks, count: stepCount(frame) });
  };

  /* A step's animations are the deck's to cancel when the next one starts; a
     continuous one plays and pauses with the frame. The browser keeps both
     (they are looked up by role). What it cannot keep is kept here: the
     clean-ups a cross-fade owes, and the callbacks that re-measure a track. */
  const STEP = "vit-step";

  /* the engine returns the animations and the undo; the frame keeps the undo,
     so that halt() can put back what a cancelled cross-fade changed */
  const fade = (frame, oldState, newState, oldNodes, newNodes, timing) => {
    const result = tween.crossfade(oldState, newState, oldNodes, newNodes, timing);
    for (const animation of result.anims) animation.id = STEP;
    (owed[frame] ??= []).push(result.undo);
    result.anims.at(-1).finished.then(result.undo, result.undo);
    return result.anims;
  };

  const stepTo = (frame, step, instant) => {
    const slide = slides[frame], plan = stepsOf(frame), from = at(frame);
    step = Math.max(0, Math.min(plan.count, step));
    if (step === from) return;
    stepOfFrame[frame] = step;
    halt(frame);
    let mine = [];
    const live = !instant && !reduced.matches;
    for (const mark of plan.marks) {
      if (mark.plays) continue;
      const oldIndex = Math.min(from, mark.states.length - 1);
      const newIndex = Math.min(step, mark.states.length - 1);
      mark.states.forEach((state, stateIndex) => {
        state.style.display = stateIndex === newIndex ? "inline" : "none";
      });
      if (oldIndex === newIndex || !live) continue;
      const timing = {
        duration: scaledDuration(defaultDuration), delay: 0, iterations: 1, direction: "normal", easing: EASING,
      };
      if (!mark.nodes) {
        mine = mine.concat(fade(frame, mark.states[oldIndex], mark.states[newIndex], null, null, timing));
        continue;
      }
      /* Each node of the new state animates from the value of its counterpart in
         the old state to its own; the end is the node's own attribute, so it
         lands there by itself and nothing has to be committed. What has no
         in-between is collected and cross-faded. */
      const oldNodes = [], newNodes = [];
      mark.nodes[newIndex].forEach((node, nodeIndex) => {
        const oldNode = mark.nodes[oldIndex][nodeIndex];
        const interpolation = tween.frames([oldNode, node], mark.key);
        if (interpolation.frames) mine.push(waapi.animate(node, interpolation.frames, timing, STEP));
        if (interpolation.fade) { oldNodes.push(oldNode); newNodes.push(node); }
      });
      if (oldNodes.length) {
        mine = mine.concat(fade(frame, mark.states[oldIndex], mark.states[newIndex], oldNodes, newNodes, timing));
      }
    }
    /* instant moves (landing, previews, thumbnails) are not "a step taken", so
       they say nothing; move() announces those */
    if (!instant && frame === current) {
      announce(true);
      const done = mine.map(animation => animation.finished.catch(() => { }));
      if (done.length) Promise.all(done).then(() => moveDone(current));
      else moveDone(current);
    }
  };

  /* Cut a running step short. The new state already rests on its own
     attributes, so cancelling is jumping to the end. */
  const halt = frame => {
    for (const animation of waapi.of(slides[frame], STEP)) animation.cancel();
    for (const restore of owed[frame] ?? []) restore();
    owed[frame] = [];
  };

  /* ── continuous animation ────────────────────────────────────────────
     None of it is the deck's: what moves says so where it is written, and tween
     and waapi start it. What is left here is when it may run: a drawing moves
     only while its frame is the one on stage, the
     deck is showing that frame rather than a grid of thumbnails, and no
     transition is in flight, since a snapshot is still and a playing element
     would jump when the snapshot goes.

     So it is drawn from the state like everything else, by render(), and there
     is one writer of it. Step animations are the deck's own; halt() cancels
     those. */

  const runAnimations = frame => {
    const live = frame === current && !busy && mode !== "overview" && !reduced.matches;
    for (const animation of waapi.of(slides[frame])) {
      if (animation.id !== STEP) live ? animation.play() : animation.pause();
    }
  };

  /* ── transition ──────────────────────────────────────────────────────
     `types` are handed to the API and deck.css selects on them; falsy means no
     transition, land at once. `setup` runs before the old snapshot is captured
     and pushes its clean-ups onto `undo`, a stack, so what was changed twice is
     restored to what it was first, and onto `ready` what needs the transition's
     own animations to exist (they do once it is ready).

     Starting one while another runs skips that one, and its clean-ups run here
     first, synchronously: read mid-transition, a name temporarily "none" would
     be recorded as the value to restore and stay that way for good.

     `update` is told whether this transition is still the one being captured.
     A skipped transition's update half runs all the same (the browser calls
     it while starting the one that overtook it), and by then its own clean-ups
     have been run, so anything it changed there would never be put back. The
     move itself still has to happen; what must not is the dressing for a
     capture that is no longer taking place. */
  let pendingUndo = null;
  const transition = (types, update, setup, done) => {
    if (pendingUndo) pendingUndo();
    if (!types) { update(false); done?.(); return; }
    const undo = [], ready = [];
    setup?.(undo, ready);
    const flush = () => {
      if (pendingUndo === flush) pendingUndo = null;
      while (undo.length) undo.pop()();
    };
    pendingUndo = flush;
    busy++;
    const viewTransition = document.startViewTransition({ update: () => update(pendingUndo === flush), types });
    /* Overtaking one is how the player answers a presenter pressing faster than
       the deck moves, so the skip it rejects with is expected, not a fault. */
    viewTransition.ready.then(() => {
      if (pendingUndo === flush) for (const callback of ready) callback();
    }, () => { });
    const clear = () => {
      flush();
      busy--;
      render();     // the stage is settled again, and what moves by itself may
      done?.();
    };
    viewTransition.finished.then(clear, clear);
  };

  /* The update half of a transition, and the only place the state changes:
     what this leaves behind is what the browser captures. */
  const apply = to => {
    const moved = to !== current, changing = root.dataset.mode !== mode;
    if (moved) {
      /* A page we are not on shows its work finished, like a handout, so the
         frame being left goes to its last step. Once per move, here, rather
         than by whatever happens to be drawing the rail. */
      if (current >= 0) settle(current);
      current = to;
    }
    const scroll = mode === "overview" ? "center" : true;
    if (moved) announce(scroll); else render(scroll);
  };

  /* ── the one way the deck changes ─────────────────────────────────────
     `where` says where to go: a frame, a step within it, a mode, any of them
     left out meaning "as we are". What the change animates depends only on
     what actually changed:

     · a mode is a zoom between the page's two faces, the page itself in the
       deck and the picture of it in the rail. The browser pairs the two images
       by name rather than by node, so the faces need not be one element: the
       name is on the old face before the change and on the new one after;
     · a frame is the pair of effects the Typst side wrote on the later of the
       two (data-transition; none: no transition), replayed in reverse when the
       direction is back;
     · a step on its own is no transition at all: the drawings on the frame
       animate themselves and the layout does not move.

     A preview a hovered dot left behind is put back before anything else: it
     stepped that frame, and only a click says which step was meant. */
  const move = (where, done) => {
    const to = clamp(where.frame ?? want), toMode = where.mode ?? mode, was = mode;
    const turning = to !== want, changing = toMode !== was;
    if (!turning && !changing) {
      if (where.step != null) stepTo(to, where.step);
      done?.();
      return;
    }
    unpeek();
    want = to;
    mode = toMode;
    stepTo(to, where.step ?? (turning ? 0 : at(to)), true);

    /* Dispatched before anything is captured, so another window showing this
       deck can begin its move at the same time. It carries where the deck is
       going, since nothing has been drawn yet. One for
       one with vit:move-done; a change of mode alone is not a move. */
    if (turning) deck.dispatchEvent(new CustomEvent("vit:move-begin",
      { detail: { index: to, step: at(to), mode } }));

    const own = slides[Math.max(to, current)].dataset.transition;
    const direction = to >= current ? "fwd" : "back";
    const faces = changing ? [face(groupOfFrame[to], was), face(groupOfFrame[to], toMode)] : null;
    /* A page's own effects are for a page that is on the screen. In the overview
       it is one thumbnail among many, and turning to another only moves the
       highlight. Running its entrance there would slide the whole grid.

       At the desk it is a box beside the rail, so it is captured as a group of
       its own and the page changes inside that box: `boxed` holds the furniture
       around it still and cross-fades the page, and the marks morph as ever. An
       entrance is a page arriving on a screen, and there it is not one. */
    const boxed = !changing && toMode === "desk";
    const types = changing ? ["overview"]
      : toMode !== "overview" && own && `${own} ${direction}${boxed ? " boxed" : ""}`.split(" ");

    transition(canTransition && !reduced.matches && !ahead && types, capturing => {
      if (capturing && faces) {
        faces[0].style.viewTransitionName = "";
        faces[1].style.viewTransitionName = "vit-zoom";
      }
      apply(to);
    }, (undo, ready) => {
      if (faces) {
        faces[0].style.viewTransitionName = "vit-zoom";
        undo.push(() => { faces[0].style.viewTransitionName = ""; faces[1].style.viewTransitionName = ""; });
      } else {
        if (boxed) {
          deck.style.viewTransitionName = "vit-page";
          undo.push(() => { deck.style.viewTransitionName = ""; });
        }
        balance(slides[current], slides[to], undo);
        soloize(slides[current], slides[to], undo);
        pin(slides[current], slides[to], undo, ready);
      }
    }, () => { if (turning) moveDone(to); done?.(); });
  };

  /* a position: within the frame we are on it is a step, otherwise a page turn */
  const goto = position => move({ frame: position.frame, step: position.at });
  const go = (frame, step) => move({ frame, step });
  /* one notch forward/back; in the overview walk frames, ignore steps */
  const advance = direction => {
    const position = !inOverview() && POSITIONS[positionIndex(want) + direction];
    if (position) goto(position); else move({ frame: want + direction });
  };
  const next = () => advance(1);
  const previous = () => advance(-1);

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
  const tap = fraction => { if (fraction.x < 1 / 3) previous(); else next(); };

  /* Clicking the page: the left third goes back, the rest forward. Anything
     the layout put there that answers a click of its own is left alone. */
  const onDeckClick = event => {
    if (event.target.closest("a, button, input, select, textarea, pre, table")) return;
    if (held && event.pointerType !== "mouse") return;   // pointing by touch is not a page turn
    const fraction = fractionOf(event, deck);
    if (fraction) tap(fraction);
  };

  /* Clicking the rail: a dot is its own position, a thumbnail is its page
     (or, if one of its dots is being previewed, that position). */
  const onRailClick = event => {
    const dot = event.target.closest(".vit-dots i");
    if (dot) { if (dot.vitPosition) pick(dot.vitPosition.frame, dot.vitPosition.at); return; }
    const thumbnail = event.target.closest(".vit-thumb");
    const groupIndex = groups.findIndex(group => group.thumbnail === thumbnail);
    if (groupIndex < 0) return;
    if (peeked && groupOfFrame[peeked.frame] === groupIndex) pick(peeked.frame, peeked.at);
    else pick(groups[groupIndex].from, 0);
  };


  let touchStartX = 0, touchStartY = 0, swiping = false;
  const onTouchStart = event => {
    const touch = event.changedTouches[0];
    swiping = !!fractionOf(touch, deck);
    touchStartX = touch.clientX;
    touchStartY = touch.clientY;
  };
  const onTouchEnd = event => {
    if (!swiping || held) return;            // no swiping while the pointer is someone else's
    const deltaX = event.changedTouches[0].clientX - touchStartX;
    const deltaY = event.changedTouches[0].clientY - touchStartY;
    if (Math.abs(deltaX) > 44 && Math.abs(deltaX) > Math.abs(deltaY)) (deltaX < 0 ? next : previous)();
  };

  /* Wheel navigation: down is forward, up is back. A mouse wheel notch is
     deltaY≈100, one notch one position; a trackpad gesture is a burst of small
     deltas, accumulated until a threshold, then reset and cooled down for
     300ms so the gesture's inertia mostly lands in the cool-down. In the
     overview the wheel scrolls the grid. The main deck and the speaker
     preview share wheel(). */
  let wheelTotal = 0, wheelAt = 0;
  const wheel = event => {
    const now = Date.now();
    if (now - wheelAt < 300) { wheelTotal = 0; return; }
    wheelTotal += event.deltaY;
    if (Math.abs(wheelTotal) < 40) return;
    wheelAt = now;
    if (wheelTotal > 0) next(); else previous();
    wheelTotal = 0;
  };
  const onWheel = event => { if (!inOverview() && fractionOf(event, deck)) wheel(event); };

  /* "#3" = page 3, first position; "#3.4" = page 3, fourth position (frames and steps flattened) */
  const fromHash = () => {
    const match = /^#(\d+)(?:\.(\d+))?$/.exec(location.hash);
    if (!match) return POSITIONS[0];
    const group = groups[Math.min(Math.max(parseInt(match[1], 10) - 1, 0), groupCount - 1)];
    return group.positions[
      Math.min(Math.max(match[2] ? parseInt(match[2], 10) - 1 : 0, 0), group.positions.length - 1)];
  };

  const initializeInput = () => {
    document.addEventListener("keydown", onKey);
    /* Each root hears only what is its own: the browser routes the event, so a
       dialog's click, a toolbar button and the margin beside the stage never
       arrive here at all, and neither has to ask what mode we are in. */
    deck.addEventListener("click", onDeckClick);
    rail?.addEventListener("click", onRailClick);
    deck.addEventListener("touchstart", onTouchStart, { passive: true });
    deck.addEventListener("touchend", onTouchEnd, { passive: true });
    deck.addEventListener("wheel", onWheel, { passive: true });
    /* follow the address bar (replaceState does not fire this, so our own writes don't loop back) */
    addEventListener("hashchange", () => goto(fromHash()));
  };

  /* ── modes ────────────────────────────────────────────────────────── */

  /* Which face of a page a mode shows: the page itself in the deck, or the
     picture of it in the rail. */
  const face = (groupIndex, forMode) =>
    (forMode === "overview" ? groups[groupIndex].stand : groups[groupIndex].element);

  const toggleOverview = () => move({ mode: inOverview() ? "present" : "overview" });
  const toggleDesk = () => move({ mode: atDesk() ? "present" : "desk" });
  /* the selected page, full size */
  const present = () => move({ mode: "present" });

  /* Choosing a position: from the overview it opens the page, from the desk or
     the presentation it is simply where we go. */
  const pick = (frame, step) => move({ frame, step: step ?? 0, mode: inOverview() ? "present" : mode });

  /* ── the rail ─────────────────────────────────────────────────────────
     Beside the deck, never inside it: a page is one group in the deck and one
     thumbnail in the rail, and neither ever moves. What the thumbnail shows is
     a <use> of the page's own drawing, so the picture in it is the page itself
     rendered once, and pointing it somewhere else is one attribute. */
  let rail = null, plate = null;
  const findRail = () => {
    rail = document.querySelector(".vit-rail");
    plate = document.querySelector(".vit-plate");
  };

  const svgElement = (tag, attributes) => {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [attribute, value] of Object.entries(attributes)) element.setAttribute(attribute, value);
    return element;
  };

  /* Aim a thumbnail at a frame.

     Two things the reference needs. The width and height have to be given: the
     source carries its size in points, and left to itself it would draw a
     third too large. And a mark is a frame of its own beside the page rather
     than inside it, so each is drawn into the thumbnail where the page put it:
     `data-vit-at` is the corner, in the page's own units, and the frame states
     its own size in its attributes.

     `data-shows` is the frame and how many marks it has: aiming at what it
     already shows is nothing. */
  const point = (stand, frame) => {
    const page = slides[frame]?.querySelector(".vit-page");
    const source = page?.querySelector(":scope > svg");
    if (!stand || !source) return;
    source.id ||= `vit-src-${frame}`;
    // every region's element, a nested one too: `data-vit-at` is in the
    // page's units wherever the element sits
    const marks = [...page.querySelectorAll("[data-vit-at]")];
    const shows = `${frame}:${marks.length}`;
    if (stand.dataset.shows === shows) return;
    stand.dataset.shows = shows;
    const box = source.getAttribute("viewBox");
    const [, , width, height] = box.split(/\s+/).map(Number);
    stand.setAttribute("viewBox", box);
    stand.replaceChildren(
      svgElement("use", { href: `#${source.id}`, width, height }),
      ...marks.flatMap((mark, markIndex) => {
        const svg = mark.querySelector(":scope > svg");
        if (!svg) return [];
        svg.id ||= `${source.id}-m${markIndex}`;
        const [x, y] = mark.dataset.vitAt.split(/\s+/).map(Number);
        const size = attribute => parseFloat(svg.getAttribute(attribute));
        return [svgElement("use", { href: `#${svg.id}`, x, y, width: size("width"), height: size("height") })];
      }),
    );
  };

  /* A frame at rest is at its last step: a page we are not on shows its work
     finished, like a handout. Free for a frame with no steps, which is most. */
  const settle = frame => { if (stepCount(frame)) stepTo(frame, stepCount(frame), true); };

  /* ── initialization ───────────────────────────────────────────────── */

  /* the frame the address bar names goes on stage; from here on the deck is live */
  const land = () => {
    nameAll();
    deck.setAttribute("data-ready", "");
    root.style.setProperty("--vit-speed", speed);
    const landing = fromHash();
    stepTo(landing.frame, landing.at, true);
    for (let frame = 0; frame < frameCount; frame++) if (frame !== landing.frame) settle(frame);
    /* the deck opens on the desk; a preview opens on its page */
    mode = mirror ? "present" : "desk";
    apply(want = landing.frame);
    moveDone(landing.frame);
    /* The deck's box changes without a window resize: desk ⇄ presenting, and
       the presenter moving the desk's boundaries. What follows a path is a
       string of pixels, so it is measured again against the box it is in. */
    new ResizeObserver(() => waapi.refit()).observe(deck);
    /* The deck, for anything that shows it or drives it, including the
       player's own chrome, which is written against this and nothing else. */
    window.vit = {
      go, next, prev: previous,
      get index() { return current; },
      get total() { return frameCount; },   // frames
      get pages() { return groupCount; },   // pages; a page may be several frames
      get step() { return at(current); }, set step(step) { stepTo(current, step); },
      get steps() { return stepCount(current); },
      get speed() { return speed; }, set speed(value) { setSpeed(value); },
      get version() { return deck.dataset.version || null; },
      /* "desk" (where it opens), "present" or "overview": what the toolbar and Esc / Enter / o switch between */
      get mode() { return mode; },
      set mode(newMode) { if (["present", "desk", "overview"].includes(newMode)) move({ mode: newMode }); },
      /* A position, described: its name, its page's caption and notes, how far
         through the deck it is, and what comes after it. Without an index, the
         position we are on. */
      label: (frame, step) => label(frame ?? current, step),
      title: frame => groups[groupOfFrame[frame ?? current]].title,
      note: frame => noteOf(frame ?? current),
      progress: frame => progress(frame ?? current),
      after(frame, step) {
        const from = frame ?? current, position = POSITIONS[positionIndex(from, step) + 1];
        return position && {
          index: position.frame, step: position.at,
          page: groupOfFrame[position.frame] !== groupOfFrame[from],
        };
      },
      /* Driving it like a pointer, for a remote with a box of its own: `tap`
         takes where across the page the press was, 0 to 1. */
      tap: x => (x < 1 / 3 ? previous() : next()),
      wheel: deltaY => wheel({ deltaY }),
      /* Something else (the laser, for example) is using the pointer, so a
         press on the page is not a page turn. Touch only: a mouse can point and click. */
      hold: on => { held = !!on; },
      /* Whether a transition is in flight. While one is, an element that was
         captured is not hit-tested, so the browser cannot say where the pointer
         is: it reports it leaving whatever it was on although it has not moved.
         Anything that follows the pointer has to know not to believe that. */
      get moving() { return busy > 0; },
      deck,
    };
    document.dispatchEvent(new CustomEvent("vit:ready", { detail: window.vit }));
  };

  const initialize = () => {
    deck = document.querySelector(".vit-deck");
    slides = deck ? [...deck.querySelectorAll(".vit-slide")] : [];
    frameCount = slides.length;
    if (!frameCount) return;
    settings();
    /* a preview only presents: the rail belongs to the window driving it */
    if (mirror) document.querySelector(".vit-rail")?.remove();
    findRail();
    buildModel();
    readDots();
    initializeInput();
    land();
  };

  /* land() measures the deck (`render` reads `clientWidth`, `waapi.refit`
     re-reads the boxes), so wait for the browser's own first pass: forcing one
     while the parser is still filling the document lays the whole deck out
     twice. `DOMContentLoaded` is before that pass, and `requestAnimationFrame`
     never runs in a background tab. */
  if (document.readyState === "complete") initialize();
  else addEventListener("load", initialize, { once: true });
})();
