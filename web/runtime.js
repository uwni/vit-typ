import { MAX_SPEED, MIN_SPEED } from "./transitions.js";
import { createTransition } from "./runtime/transition.js";
import { createSteps } from "./runtime/steps.js";
import { createMorph } from "./runtime/marks.js";
import { createRail } from "./runtime/rail.js";
import { createInput } from "./runtime/input.js";

const root = document.documentElement;
const ahead = window.name === "vit-mirror-ahead";
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const motionAllowed = () => !ahead && !document.hidden && !reduced.matches
  && !document.body.classList.contains("vit-black");
const canAnimate = () => !!document.startViewTransition && motionAllowed();

// A playback belongs to one revision. Its navigation, animation plans, idle
// work and thumbnail observer all refer to the same slides for their lifetime.
function createPlayback(session, model, frame) {
  const { deck, plate } = session;
  const { manifest, frames, slides, groupOfFrame, positions, positionIndex, label, clamp } = model;
  model.current = model.want = frame;
  model.peeked = null;

  let prepared = new Set(), queued = false;
  const prepareNeighbours = () => {
    if (session.busy || queued) return;
    queued = true;
    const prepare = () => {
      queued = false;
      if (frames.disposed || session.busy) return;
      const { current } = model;
      const nearby = new Set(ahead ? [current] : [current - 1, current, current + 1]);
      if (session.mode === "present") frames.retain(nearby);
      if (ahead) return;
      if (session.mode !== "overview" && !document.hidden) frames.retryNext();
      for (const frame of prepared) {
        if (!nearby.has(frame)) slides[frame]?.classList.remove("is-near");
      }
      for (const frame of nearby) {
        if (!prepared.has(frame)) slides[frame]?.classList.add("is-near");
      }
      prepared = nearby;
    };
    if (window.requestIdleCallback) requestIdleCallback(prepare, { timeout: 150 });
    else setTimeout(prepare, 0);
  };

  /* Everything the state is, on the screen, and nothing else: which frame is
     on stage, which mode is up, what the rail and the toolbar show. It moves
     nothing and decides nothing, so running it twice is the same as running
     it once.

     A hovered dot is the one exception: a preview changes only what
     one thumbnail shows, so it calls syncRail() alone rather than redrawing
     every frame's class on every pointer move. */
  let renderedFrame = -1;

  const render = (scroll = false) => {
    const changing = root.dataset.mode !== session.mode;
    if (changing) root.dataset.mode = session.mode;
    if (renderedFrame !== model.current) {
      if (renderedFrame >= 0) {
        slides[renderedFrame].classList.remove("is-active");
        halt(renderedFrame);
        runAnimations(renderedFrame);
      }
      slides[model.current].classList.add("is-active");
      renderedFrame = model.current;
    }
    runAnimations(model.current);
    prepareNeighbours();
    syncRail(scroll);
    /* and the ground under the deck, which is the same page by another route:
       what it shows is what the deck shows, so a frame in which the deck is
       captured and its snapshot is not up yet is not a hole */
    if (session.mode === "desk") point(plate, model.current);
    /* The zoom's lens is a quarter of the page, and only the browser knows how
       wide it came out. Drawn from the state here rather than chased whenever
       the box changes: a custom property on the root costs the whole document
       a recalculation, and the desk's boundaries are draggable. */
    if (changing || session.boxDirty) {
      const width = deck.clientWidth;
      if (width !== session.deckWidth) {
        session.deckWidth = width;
        root.style.setProperty("--vit-box", `${width}px`);
      }
      session.boxDirty = false;
    }
    /* said out for whatever is drawn from the state and is not the deck's:
       the toolbar's counter, the notes beside the page, a speaker view */
    deck.dispatchEvent(new CustomEvent("vit:drawn", { detail: { index: model.current, step: at(model.current), mode: session.mode } }));
  };

  /* Report where we are to the address bar and to any listener. This runs on
     every page change and every step, but not on a change of mode, which is a
     transition but not a move. */
  const drawPosition = (scroll = false) => {
    render(scroll);
    refit();
    try { history.replaceState(null, "", `#${label(model.current, at(model.current))}`); } catch { }
  };
  const announce = scroll => {
    drawPosition(scroll);
    deck.dispatchEvent(new CustomEvent("vit:move-here", { detail: { index: model.current, step: at(model.current) } }));
  };

  /* One for one with `vit:move-here`, including moves with nothing to animate
     and moves cut short by the next. Opening the overview announces neither. */
  const moveDone = frame =>
    deck.dispatchEvent(new CustomEvent("vit:move-done", { detail: { index: frame, step: at(frame) } }));

  /* The update half of a transition, and the only place the state changes:
     what this leaves behind is what the browser captures. */
  const apply = to => {
    const moved = to !== model.current;
    if (moved) {
      /* A page we are not on shows its work finished, like a handout, so the
         frame being left goes to its last step. Once per move, here, rather
         than by whatever happens to be drawing the rail. */
      settle(model.current);
      model.current = to;
    }
    const scroll = session.mode === "overview" ? "center" : true;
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
  const move = where => {
    const target = clamp(where.frame ?? model.want);
    if (!frames.put(target)) {
      awaited = where;
      frames.need(target).then(() => {
        if (!frames.disposed && awaited === where) move(where);
      }, () => {
        // The loader reported the failure. Stay on the last complete page.
        if (awaited === where) awaited = null;
      });
      return;
    }
    awaited = null;
    const to = target, toMode = where.mode ?? session.mode, was = session.mode;
    const turning = to !== model.want, changing = toMode !== was;
    /* A click on the current preview commits the picture already shown. It
       must neither restore the old step on leave nor replay its animation. */
    if (!turning && !changing && to === model.current && model.peeked?.frame === to && where.step === model.peeked.at) {
      const moved = model.peeked.was !== model.peeked.at;
      model.peeked = null;
      if (moved) { announce(true); moveDone(to); }
      else syncRail();
      return;
    }
    unpeek();
    if (!turning && !changing) {
      if (where.step != null) stepTo(to, where.step);
      return;
    }
    model.want = to;
    session.mode = toMode;
    stepTo(to, where.step ?? (turning ? 0 : at(to)), true);

    /* Dispatched before anything is captured, so another window showing this
       deck can begin its move at the same time. It carries where the deck is
       going, since nothing has been drawn yet. One for
       one with vit:move-done; a change of mode alone is not a move. */
    if (turning) deck.dispatchEvent(new CustomEvent("vit:move-begin",
      { detail: { index: to, step: at(to), mode: session.mode } }));

    const own = slides[Math.max(to, model.current)].dataset.transition;
    const direction = to >= model.current ? "fwd" : "back";
    const faces = changing ? [face(groupOfFrame[to], was), face(groupOfFrame[to], toMode)] : null;
    /* A page's own effects are for a page that is on the screen. In the overview
       it is one thumbnail among many, and turning to another only moves the
       highlight. Running its entrance there would slide the whole grid.

       At the desk it is a box beside the rail, so it is captured as a group of
       its own (`vit-page`): `boxed` drops `view-transition-name` from the root
       and floating chrome so only the page box animates (clipped to the box in
       `deck.css`), while its marks still morph. */
    const boxed = !changing && toMode === "desk";
    const types = changing ? ["overview"]
      : toMode !== "overview" && own && `${own} ${direction}${boxed ? " boxed" : ""}`.split(" ");

    session.transition(canAnimate() && types, capturing => {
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
        session.morph(slides[model.current], slides[to], { fromMarks: manifest.marks, boxed, undo, ready });
      }
    }, () => { if (turning) moveDone(to); });
  };

  /* a position: within the frame we are on it is a step, otherwise a page turn */
  const goto = position => move({ frame: position.frame, step: position.at });
  /* one notch forward/back; in the overview walk frames, ignore steps */
  const advance = direction => {
    const position = session.mode !== "overview" && positions[positionIndex(model.want, at(model.want)) + direction];
    if (position) goto(position); else move({ frame: model.want + direction });
  };

  const steps = createSteps(session, model, { announce, moveDone });
  const { at, stepTo, settle, halt, runAnimations, registerAnimations, refit } = steps;
  const thumbnails = createRail(session, model, steps);
  const { face, unpeek, syncRail, point, invalidatePoint } = thumbnails;

  // Both staged and background frames arrive here once, after connection.
  let resync = false;
  const arrive = index => {
    tween.tag(slides[index]);
    registerAnimations(index);
    if (index !== model.current) settle(index);
    runAnimations(index);
    invalidatePoint(index);
    if (session.mode === "present") prepareNeighbours();
    if (resync) return;
    resync = true;
    queueMicrotask(() => {
      resync = false;
      if (!frames.disposed) syncRail();
    });
  };

  const mount = (step, clocks, pages) => {
    thumbnails.mount();
    frames.activate(frame, playback);
    stepTo(frame, step, true);
    if (session.revision > 0) {
      steps.restoreClocks(frame, clocks);
      deck.dispatchEvent(new CustomEvent("vit:reload", { detail: { pages } }));
      drawPosition();
    } else {
      deck.setAttribute("data-ready", "");
      announce(true);
      moveDone(frame);
    }
  };
  const dispose = () => {
    halt(model.current);
    thumbnails.dispose();
    frames.dispose();
  };
  const playback = {
    model, at, stepTo, move, advance, unpeek, render,
    arrive, mount, dispose, refit, invalidatePoint, prepareNeighbours,
    get current() { return model.current; },
    get moving() { return session.busy > 0; },
    clocks: () => steps.clocks(model.current),
    syncMotion: () => {
      if (!motionAllowed()) halt(model.current);
      runAnimations(model.current);
    },
  };
  return playback;
}

// The shell, controls, presenter API and transition coordinator live for the
// whole session. A save replaces only the playback behind those stable handles.
export function createRuntime(shell) {
  const { deck, mirror } = shell;
  const session = {
    ...shell, active: null, revision: -1, motionAllowed,
    mode: mirror ? "present" : "desk", speed: 1, held: false, busy: 0,
    deckWidth: null, boxDirty: true,
  };
  if (ahead) deck.setAttribute("data-static", "");
  // Listeners belong to the shell. A watch reload swaps session.active.
  const syncMotion = () => session.active?.syncMotion();
  document.addEventListener("visibilitychange", () => {
    syncMotion();
    if (!document.hidden) session.active?.prepareNeighbours();
  });
  reduced.addEventListener("change", syncMotion);
  deck.addEventListener("vit:blackout", syncMotion);
  session.transition = createTransition(session);
  session.morph = createMorph(deck, slide => session.active.invalidatePoint(slide));
  const input = createInput(session);
  root.style.setProperty("--vit-speed", session.speed);
  new ResizeObserver(([entry]) => {
    session.boxDirty = Math.round(entry.contentRect.width) !== session.deckWidth;
    session.active.refit();
  }).observe(deck);

  // The only handoff. The new target has been fetched, sanitized and named
  // off screen. All work from here through the first draw is synchronous.
  function mount(model, { frame, at }, pages) {
    const previous = session.active;
    const clocks = previous?.clocks();
    previous?.dispose();
    shell.install(model);
    session.active = createPlayback(session, model, frame);
    session.revision++;
    session.active.mount(at, clocks, pages);
  }

  function replaceContent(next, frame, position, pages, commit) {
    const previous = session.active;
    const { slides, manifest } = previous.model;
    const boxed = session.mode === "desk";
    const types = canAnimate() && session.mode !== "overview"
      && ["enter-fade", "leave-fade", "fwd", ...(boxed ? ["boxed"] : [])];
    previous.unpeek();
    return new Promise(resolve => {
      let installed = false;
      session.transition(types, capturing => {
        // A new save or navigation can overtake the old snapshot.
        if (next.frames.source.signal.aborted || (types && !capturing)) return false;
        const target = position();
        if (target.frame !== frame) return false;
        commit();
        mount(next, target, pages);
        installed = true;
      }, (undo, ready) => session.morph(slides[previous.current], next.slides[frame], {
        fromMarks: manifest.marks, toMarks: next.manifest.marks, boxed, undo, ready,
      }), () => resolve(installed));
    });
  }

  const vit = {
    deck,
    go: (frame, step) => session.active.move({ frame, step }),
    next: input.next, prev: input.previous,
    get index() { return session.active.current; },
    get revision() { return session.revision; },
    get total() { return session.active.model.slides.length; },
    get pages() { return session.active.model.groups.length; },
    get step() { return session.active.at(vit.index); },
    set step(step) { session.active.stepTo(vit.index, step); },
    get steps() { return session.active.model.stepCount(vit.index); },
    get speed() { return session.speed; },
    set speed(value) {
      session.speed = Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.round(value * 100) / 100));
      root.style.setProperty("--vit-speed", session.speed);
    },
    get version() { return deck.dataset.version || null; },
    get mode() { return session.mode; },
    set mode(mode) { if (["present", "desk", "overview"].includes(mode)) session.active.move({ mode }); },
    label(frame, step) {
      frame ??= vit.index;
      return session.active.model.label(frame, step ?? session.active.at(frame));
    },
    title: frame => session.active.model.groupAt(frame ?? vit.index).title,
    note(frame) {
      const { notes, groupOfFrame } = session.active.model;
      return notes.get(groupOfFrame[frame ?? vit.index]) ?? "";
    },
    progress(frame) {
      frame ??= vit.index;
      return session.active.model.progress(frame, session.active.at(frame));
    },
    after(frame, step) {
      frame ??= vit.index;
      const { positions, positionIndex, groupOfFrame } = session.active.model;
      const position = positions[positionIndex(frame, step ?? session.active.at(frame)) + 1];
      return position && {
        index: position.frame, step: position.at,
        page: groupOfFrame[position.frame] !== groupOfFrame[frame],
      };
    },
    follow: input.follow, tap: input.tap, locate: input.locate,
    wheel: (deltaY, deltaMode = 0) => input.wheel({ deltaY, deltaMode }),
    hold: on => { session.held = !!on; },
    get moving() { return session.busy > 0; },
  };
  return { vit, mount, replaceContent, get active() { return session.active; } };
}
