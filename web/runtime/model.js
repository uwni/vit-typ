import { MAX_SPEED, MIN_SPEED } from "../transitions.js";
import { flattenSteps } from "../source.js";

const root = document.documentElement;
let deck, slides, frameCount;

/* ── group = one page, frame = one layout state of that page ────────
   Navigation walks frames, the overview shows groups. */
const groups = [];         // { element, title, from, to, positions }  `to` exclusive
const groupOfFrame = [];   // frame index → group index
let groupCount = 0;

/* deck(duration:), deck(easing:): read from manifest.json */
let defaultDuration, EASING;
let notesByPage = new Map();

let speed = 1;
const scaledDuration = duration => Math.round(duration / speed);
const setSpeed = value => {
  speed = Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.round(value * 100) / 100));
  root.style.setProperty("--vit-speed", speed);
};

const state = { current: -1, want: -1, mode: "present", peeked: null, busy: 0, held: false };

let reduced, canTransition;
const mirror = window.name.startsWith("vit-mirror");
const ahead = window.name === "vit-mirror-ahead";

const clamp = frame => (frame < 0 ? 0 : frame > frameCount - 1 ? frameCount - 1 : frame);
const arrived = frame => vitFrames.arrived(frame);

const stepOfFrame = [], plans = [], owed = [];
const at = frame => stepOfFrame[frame] || 0;
const inOverview = () => state.mode === "overview";
const atDesk = () => state.mode === "desk";
const presenting = () => state.mode === "present";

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

const POSITIONS = [], pageStart = [], deckStart = [];

let STEPS = [];
const stepCount = frame => STEPS[frame] || 0;

const settings = manifest => {
  STEPS = flattenSteps(manifest);
  defaultDuration = manifest.duration;
  EASING = manifest.easing;
  reduced = matchMedia("(prefers-reduced-motion: reduce)");
  canTransition = typeof document.startViewTransition === "function";
};

const buildModel = manifest => {
  const thumbnails = [...(rail?.children ?? [])];
  const groupElements = [...deck.querySelectorAll(".vit-group")];
  manifest.pages.forEach((page, index) => {
    const element = groupElements[index];
    const thumbnail = thumbnails[index];
    const group = {
      element, thumbnail, index,
      stand: thumbnail?.querySelector(".vit-stand"),
      title: page.title.trim(),
      from: groupOfFrame.length, to: groupOfFrame.length,
    };
    for (const _ of element.querySelectorAll(".vit-slide")) { groupOfFrame.push(index); group.to++; }
    groups.push(group);
  });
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

const positionIndex = (frame, step) => deckStart[frame] + (step ?? at(frame));
const progress = frame =>
  `${POSITIONS.length < 2 ? 100 : (positionIndex(frame) / (POSITIONS.length - 1)) * 100}%`;

const label = (frame, step) => {
  const group = groups[groupOfFrame[frame]];
  return (groupOfFrame[frame] + 1)
    + (group.positions.length > 1 ? `.${pageStart[frame] + (step ?? at(frame)) + 1}` : "");
};

const noteOf = frame => notesByPage.get(groupOfFrame[frame]) ?? "";

let rail = null, plate = null;
const findRail = () => {
  rail = document.querySelector(".vit-rail");
  plate = document.querySelector(".vit-plate");
};

const initializeModel = (manifest, notes) => {
  deck = document.querySelector(".vit-deck");
  slides = deck ? [...deck.querySelectorAll(".vit-slide")] : [];
  frameCount = slides.length;
  if (!frameCount) return false;
  notesByPage = notes ?? new Map();
  settings(manifest);
  findRail();
  buildModel(manifest);
  return true;
};

export {
  root, state, slides, plate, deck, at, label, clamp, groupOfFrame, canTransition, reduced,
  ahead, inOverview, POSITIONS, positionIndex, speed, frameCount, arrived, mirror, groupCount,
  stepCount, setSpeed, groups, noteOf, progress, initializeModel, atDesk, rail, presenting, prepareNeighbours,
  plans, owed, stepOfFrame, scaledDuration, defaultDuration, EASING
};
