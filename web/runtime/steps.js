export function createSteps(session, model, { announce, moveDone }) {
  const { slides, frames, stepCount, manifest } = model;
  const canPlay = frame => frame === model.current && !session.busy
    && session.mode !== "overview" && session.motionAllowed();
  const plans = [], owed = [], stepOfFrame = [];
  const at = frame => stepOfFrame[frame] ?? 0;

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
    /* nothing to step yet: the frame is put at rest when it arrives (arrive) */
    if (!frames.arrived(frame)) return;
    const plan = stepsOf(frame), from = at(frame);
    step = Math.max(0, Math.min(plan.count, step));
    if (step === from) return;
    stepOfFrame[frame] = step;
    halt(frame);
    let mine = [];
    const live = !instant && canPlay(frame);
    for (const mark of plan.marks) {
      if (mark.plays) continue;
      const oldIndex = Math.min(from, mark.states.length - 1);
      const newIndex = Math.min(step, mark.states.length - 1);
      mark.states.forEach((state, stateIndex) => {
        state.style.display = stateIndex === newIndex ? "inline" : "none";
      });
      if (oldIndex === newIndex || !live) continue;
      const timing = {
        duration: Math.round(manifest.duration / session.speed), delay: 0, iterations: 1, direction: "normal", easing: manifest.easing,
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
    if (!instant && frame === model.current) {
      announce(true);
      const done = mine.map(animation => animation.finished.catch(() => { }));
      if (done.length) Promise.all(done).then(() => {
        if (!frames.disposed) moveDone(model.current);
      });
      else moveDone(model.current);
    }
  };

  /* Cut a running step short. The new state already rests on its own
     attributes, so cancelling is jumping to the end. */
  const halt = frame => {
    if (!stepCount(frame)) return;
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
     those.

     Only a frame with something in it that runs by itself is asked for its
     animations: a drawing that plays its states (tween) or an element that
     moves (waapi, its own element since the drawing came in), looked for once,
     as the drawing comes in (arrive). Asking the browser makes it bring the
     whole document's style up to date first, and done for every drawing as it
     came in, that was most of what putting the deck's drawings in cost; most
     frames have neither, and nothing to hold or let run. */

  const runs = [], tracks = [], liveOfFrame = [];
  const registerAnimations = frame => {
    const slide = slides[frame];
    runs[frame] = !!slide.querySelector('[data-typst-label="tween-play"], waapi-anim');
    for (const element of slide.querySelectorAll(".vit-follow")) {
      const spec = element.vitFollow;
      if (!spec) continue;
      const path = slide.querySelector(`[data-typst-label="waapi-track:${CSS.escape(spec.follow)}"] path`);
      if (!path) continue;
      const role = spec.name ? `waapi:${spec.name}` : "waapi";
      const run = waapi.follow(element, path, { ...spec, role });
      (tracks[frame] ??= []).push(run.fit);
      runs[frame] = true;
    }
  };
  // Keep a playing drawing's clock across a rebuild. Step animations instead
  // settle on the selected step, just as they do when navigating away.
  // CSS owns its playback state. Calling play() on a CSSAnimation would
  // override animation-play-state, including an author's explicit pause.
  const playing = frame => runs[frame] ? waapi.of(slides[frame]).filter(a =>
    a.id !== STEP && !(a instanceof CSSAnimation) && !(a instanceof CSSTransition)) : [];
  const clocks = frame => {
    const times = new Map();
    for (const { id, currentTime } of playing(frame)) {
      if (!times.has(id)) times.set(id, []);
      times.get(id).push(currentTime);
    }
    return times;
  };
  const restoreClocks = (frame, times) => {
    for (const animation of playing(frame)) {
      const time = times.get(animation.id)?.shift();
      if (time != null) animation.currentTime = time;
    }
  };
  /* Only the active frame has a visible path to measure after layout. */
  const refit = () => {
    for (const fit of tracks[model.current] ?? []) fit();
  };
  const runAnimations = frame => {
    const live = canPlay(frame);
    if (frame === model.current) slides[frame].classList.toggle("is-paused", !live);
    if (liveOfFrame[frame] === live) return;
    liveOfFrame[frame] = live;
    for (const animation of playing(frame)) live ? animation.play() : animation.pause();
  };

  /* A frame at rest is at its last step: a page we are not on shows its work
     finished, like a handout. Free for a frame with no steps, which is most. */
  const settle = frame => { if (stepCount(frame)) stepTo(frame, stepCount(frame), true); };
  return { at, stepTo, settle, halt, runAnimations, registerAnimations, refit, clocks, restoreClocks };
}
