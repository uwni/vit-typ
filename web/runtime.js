import {
  root, state, slides, plate, deck, at, label, clamp, groupOfFrame, canTransition, reduced,
  ahead, inOverview, POSITIONS, positionIndex, speed, frameCount, arrived, mirror, groupCount,
  stepCount, setSpeed, groups, noteOf, progress, initializeModel
} from "./runtime/model.js";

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
   The frames' drawings are files of the bundle, which frames.js puts into the
   document as they come, the one the deck opens on first and the rest nearest
   the stage first (`window.vitFrames`, and `vit:frame` as each comes in). The
   deck lands as soon as the frame it opens on is in, and takes each of the
   others as it arrives, in whatever order.                                */

import { createSteps } from "./runtime/steps.js";
import { createMarks } from "./runtime/marks.js";
import { createRail } from "./runtime/rail.js";
import { createInput } from "./runtime/input.js";

/* Everything the state is, on the screen, and nothing else: which frame is
   on stage, which mode is up, what the rail and the toolbar show. It moves
   nothing and decides nothing, so running it twice is the same as running
   it once.

   A hovered dot is the one exception: a preview changes only what
   one thumbnail shows, so it calls syncRail() alone rather than redrawing
   every frame's class on every pointer move. */
let renderedFrame = -1, deckWidth = null, boxDirty = true;

const render = (scroll = false) => {
  const changing = root.dataset.mode !== state.mode;
  if (changing) root.dataset.mode = state.mode;
  if (renderedFrame !== state.current) {
    if (renderedFrame >= 0) {
      slides[renderedFrame].classList.remove("is-active");
      halt(renderedFrame);
      runAnimations(renderedFrame);
    }
    slides[state.current].classList.add("is-active");
    renderedFrame = state.current;
  }
  runAnimations(state.current);
  syncRail(scroll);
  /* and the ground under the deck, which is the same page by another route:
     what it shows is what the deck shows, so a frame in which the deck is
     captured and its snapshot is not up yet is not a hole */
  if (state.mode === "desk") point(plate, state.current);
  /* The zoom's lens is a quarter of the page, and only the browser knows how
     wide it came out. Drawn from the state here rather than chased whenever
     the box changes: a custom property on the root costs the whole document
     a recalculation, and the desk's boundaries are draggable. */
  if (changing || boxDirty) {
    const width = deck.clientWidth;
    if (width !== deckWidth) {
      deckWidth = width;
      root.style.setProperty("--vit-box", `${width}px`);
    }
    boxDirty = false;
  }
  /* said out for whatever is drawn from the state and is not the deck's:
     the toolbar's counter, the notes beside the page, a speaker view */
  deck.dispatchEvent(new CustomEvent("vit:drawn", { detail: { index: state.current, step: at(state.current), mode: state.mode } }));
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
  try { history.replaceState(null, "", `#${label(state.current)}`); } catch { }
  deck.dispatchEvent(new CustomEvent("vit:move-here", { detail: { index: state.current, step: at(state.current) } }));
};

/* One for one with `vit:move-here`, including moves with nothing to animate
   and moves cut short by the next. Opening the overview announces neither. */
const moveDone = frame =>
  deck.dispatchEvent(new CustomEvent("vit:move-done", { detail: { index: frame, step: at(frame) } }));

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
  state.busy++;
  runAnimations(state.current);
  const viewTransition = document.startViewTransition({ update: () => update(pendingUndo === flush), types });
  /* Overtaking one is how the player answers a presenter pressing faster than
     the deck moves, so the skip it rejects with is expected, not a fault. */
  viewTransition.ready.then(() => {
    if (pendingUndo === flush) for (const callback of ready) callback();
  }, () => { });
  const clear = () => {
    flush();
    state.busy--;
    render();     // the stage is settled again, and what moves by itself may
    done?.();
  };
  viewTransition.finished.then(clear, clear);
};

/* The update half of a transition, and the only place the state changes:
   what this leaves behind is what the browser captures. */
const apply = to => {
  const moved = to !== state.current, changing = root.dataset.mode !== state.mode;
  if (moved) {
    /* A page we are not on shows its work finished, like a handout, so the
       frame being left goes to its last step. Once per move, here, rather
       than by whatever happens to be drawing the rail. */
    if (state.current >= 0) settle(state.current);
    state.current = to;
  }
  const scroll = state.mode === "overview" ? "center" : true;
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
   stepped that frame, and only a click says which step was meant.

   A frame whose drawing is not in yet can be neither shown nor morphed to.
   Its file has usually arrived by then, and frames.js puts it in at once;
   if not, frames.js asks for it ahead of the rest, the move waits for it,
   and a move asked for meanwhile takes its place. */
let awaited = null;
const move = (where, done) => {
  const target = clamp(where.frame ?? state.want);
  if (!vitFrames.put(target)) {
    awaited = where;
    vitFrames.need(target).then(() => { if (awaited === where) { awaited = null; move(where, done); } });
    return;
  }
  awaited = null;
  const to = target, toMode = where.mode ?? state.mode, was = state.mode;
  const turning = to !== state.want, changing = toMode !== was;
  /* A click on the current preview commits the picture already shown. It
     must neither restore the old step on leave nor replay its animation. */
  if (!turning && !changing && to === state.current && state.peeked?.frame === to && where.step === state.peeked.at) {
    const moved = state.peeked.was !== state.peeked.at;
    state.peeked = null;
    if (moved) { announce(true); moveDone(to); }
    else syncRail();
    done?.();
    return;
  }
  unpeek();
  if (!turning && !changing) {
    if (where.step != null) stepTo(to, where.step);
    done?.();
    return;
  }
  state.want = to;
  state.mode = toMode;
  stepTo(to, where.step ?? (turning ? 0 : at(to)), true);

  /* Dispatched before anything is captured, so another window showing this
     deck can begin its move at the same time. It carries where the deck is
     going, since nothing has been drawn yet. One for
     one with vit:move-done; a change of mode alone is not a move. */
  if (turning) deck.dispatchEvent(new CustomEvent("vit:move-begin",
    { detail: { index: to, step: at(to), mode: state.mode } }));

  const own = slides[Math.max(to, state.current)].dataset.transition;
  const direction = to >= state.current ? "fwd" : "back";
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
      balance(slides[state.current], slides[to], undo);
      soloize(slides[state.current], slides[to], undo);
      pin(slides[state.current], slides[to], undo, ready);
    }
  }, () => { if (turning) moveDone(to); done?.(); });
};

/* a position: within the frame we are on it is a step, otherwise a page turn */
const goto = position => move({ frame: position.frame, step: position.at });
const go = (frame, step) => move({ frame, step });
/* one notch forward/back; in the overview walk frames, ignore steps */
const advance = direction => {
  const position = !inOverview() && POSITIONS[positionIndex(state.want) + direction];
  if (position) goto(position); else move({ frame: state.want + direction });
};
const next = () => advance(1);
const previous = () => advance(-1);

const { stepTo, settle, halt, runAnimations, runs, liveOfFrame } = createSteps({ announce, moveDone });
const { face, unpeek, syncRail, point, readDots, initializeThumbnails, invalidatePoint } = createRail(stepTo);
const { nameMarks, balance, soloize, pin } = createMarks(invalidatePoint);
const { initializeInput, fromHash, follow, tap, wheel, locate } = createInput({ move, go, goto, next, previous });

/* ── initialization ───────────────────────────────────────────────── */

/* A frame's drawing that comes in: tween's labels read, the marks named,
   and, once the deck is live, the frame put at rest like every frame off
   stage (at its last step), its own animations held or let run by the same
   rule as the rest, and the thumbnails that show it drawn again. */
let landed = false, resync = false;
const arrive = frame => {
  tween.tag(slides[frame]);
  nameMarks(slides[frame]);
  runs[frame] = !!slides[frame].querySelector('[data-typst-label="tween-play"], waapi-anim');
  if (!landed) return;
  if (frame !== state.current) settle(frame);
  liveOfFrame[frame] = undefined;
  runAnimations(frame);
  invalidatePoint(frame);
  /* once, after whatever put drawings in, which may be the rail itself */
  if (resync) return;
  resync = true;
  queueMicrotask(() => { resync = false; syncRail(); });
};

/* the frame the address bar names goes on stage; from here on the deck is live */
const land = landing => {
  landed = true;
  deck.setAttribute("data-ready", "");
  root.style.setProperty("--vit-speed", speed);
  stepTo(landing.frame, landing.at, true);
  // Off-stage drawings are stopped once at load. Later renders touch only
  // the frame leaving and the frame arriving, including their play state;
  // a frame that arrives later is put at rest as it comes in.
  for (let frame = 0; frame < frameCount; frame++) {
    if (!arrived(frame)) continue;
    if (frame !== landing.frame) settle(frame);
    runAnimations(frame);
  }
  /* the deck opens on the desk; a preview opens on its page */
  state.mode = mirror ? "present" : "desk";
  apply(state.want = landing.frame);
  moveDone(landing.frame);
  /* The deck's box changes without a window resize: desk ⇄ presenting, and
     the presenter moving the desk's boundaries. What follows a path is a
     string of pixels, so it is measured again against the box it is in. */
  new ResizeObserver(([entry]) => {
    boxDirty = Math.round(entry.contentRect.width) !== deckWidth;
    waapi.refit();
  }).observe(deck);
  /* The deck, for anything that shows it or drives it, including the
     player's own chrome, which is written against this and nothing else. */
  window.vit = {
    go, next, prev: previous,
    get index() { return state.current; },
    get total() { return frameCount; },   // frames
    get pages() { return groupCount; },   // pages; a page may be several frames
    get step() { return at(state.current); }, set step(step) { stepTo(state.current, step); },
    get steps() { return stepCount(state.current); },
    get speed() { return speed; }, set speed(value) { setSpeed(value); },
    get version() { return deck.dataset.version || null; },
    /* "desk" (where it opens), "present" or "overview": what the toolbar and Esc / Enter / o switch between */
    get mode() { return state.mode; },
    set mode(newMode) { if (["present", "desk", "overview"].includes(newMode)) move({ mode: newMode }); },
    /* A position, described: its name, its page's caption and notes, how far
       through the deck it is, and what comes after it. Without an index, the
       position we are on. */
    label: (frame, step) => label(frame ?? state.current, step),
    title: frame => groups[groupOfFrame[frame ?? state.current]].title,
    note: frame => noteOf(frame ?? state.current),
    progress: frame => progress(frame ?? state.current),
    after(frame, step) {
      const from = frame ?? state.current, position = POSITIONS[positionIndex(from, step) + 1];
      return position && {
        index: position.frame, step: position.at,
        page: groupOfFrame[position.frame] !== groupOfFrame[from],
      };
    },
    /* A link, followed in the deck: true if it names an element of it, and
       the deck is going there; false for a link the browser should follow. */
    follow,
    /* Driving it like a pointer, for a remote with a box of its own: `tap`
       takes where across the page the press was, 0 to 1. */
    tap,
    wheel: (deltaY, deltaMode = 0) => wheel({ deltaY, deltaMode }),
    /* The cached stage hit test, shared by page navigation and ink tools:
       fractions of the page, or null over furniture and interactive content. */
    locate,
    /* Something else (the laser, for example) is using the pointer, so a
       press on the page is not a page turn. Touch only: a mouse can point and click. */
    hold: on => { state.held = !!on; },
    /* Whether a transition is in flight. While one is, an element that was
       captured is not hit-tested, so the browser cannot say where the pointer
       is: it reports it leaving whatever it was on although it has not moved.
       Anything that follows the pointer has to know not to believe that. */
    get moving() { return state.busy > 0; },
    deck,
  };
  document.dispatchEvent(new CustomEvent("vit:ready", { detail: window.vit }));
};

const initialize = () => {
  if (!initializeModel()) return;
  readDots();
  initializeThumbnails();
  initializeInput();
  /* every drawing already in, then each as it comes; the deck lands when the
     one it opens on is in */
  slides.forEach((_, frame) => { if (arrived(frame)) arrive(frame); });
  document.addEventListener("vit:frame", event => arrive(event.detail.frame));
  const landing = fromHash();
  vitFrames.need(landing.frame).then(() => land(landing));
};

/* land() measures the deck (`render` reads `clientWidth`, `waapi.refit`
   re-reads the boxes), so wait for the browser's own first pass: forcing one
   while the parser is still filling the document lays the whole deck out
   twice. `DOMContentLoaded` is before that pass, and `requestAnimationFrame`
   never runs in a background tab. */
if (document.readyState === "complete") initialize();
else addEventListener("load", initialize, { once: true });
