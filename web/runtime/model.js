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
const state = { current: -1, want: -1, mode: "present", peeked: null, busy: 0, held: false };

let reduced, canTransition;
/* A preview inside the speaker view: it presents, and shows no rail. One of
   the two runs ahead of the audience, with nothing yet to be in step with,
   so a page change lands there at once; the other is a mirror and plays it
   out, which is what keeps its drawings in step with theirs. */
const mirror = window.name.startsWith("vit-mirror");
const ahead = window.name === "vit-mirror-ahead";

const clamp = frame => (frame < 0 ? 0 : frame > frameCount - 1 ? frameCount - 1 : frame);

/* Parsed drawings keep their state even when detached from the document. */
const arrived = frame => vitFrames.arrived(frame);

/* A frame's own state, by frame: which step it is on, what its drawings are
   (worked out once, when it is first stepped), and what a cross-fade in
   progress owes to put back. On the model's side, not written onto the nodes:
   an index into these is the same index the rest of the model uses. */
const stepOfFrame = [], plans = [], owed = [];
const at = frame => stepOfFrame[frame] || 0;
const inOverview = () => state.mode === "overview";
const atDesk = () => state.mode === "desk";
const presenting = () => state.mode === "present";

/* A jump or an interrupted turn can change the destination before idle.
   Use the final position without requesting any drawings early. */
let prepared = new Set(), queued = false;
const prepareNeighbours = () => {
  if (state.busy || queued) return;
  queued = true;
  const prepare = () => {
    queued = false;
    if (state.busy) return;
    const { current } = state;
    const nearby = new Set(ahead ? [current] : [current - 1, current, current + 1]);
    if (presenting()) vitFrames.retain(nearby);
    if (ahead) return;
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
      element, thumbnail, index: groups.length,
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

let rail = null, plate = null;
const findRail = () => {
  rail = document.querySelector(".vit-rail");
  plate = document.querySelector(".vit-plate");
};

const initializeModel = () => {
  deck = document.querySelector(".vit-deck");
  slides = deck ? [...deck.querySelectorAll(".vit-slide")] : [];
  frameCount = slides.length;
  if (!frameCount) return;
  settings();
  /* a preview only presents: the rail belongs to the window driving it */
  if (mirror) document.querySelector(".vit-rail")?.remove();
  findRail();
  buildModel();
  return true;
};

export {
  root, state, slides, plate, deck, at, label, clamp, groupOfFrame, canTransition, reduced,
  ahead, inOverview, POSITIONS, positionIndex, speed, frameCount, arrived, mirror, groupCount,
  stepCount, setSpeed, groups, noteOf, progress, initializeModel, atDesk, rail, presenting, prepareNeighbours,
  plans, owed, stepOfFrame, scaledDuration, defaultDuration, EASING
};
