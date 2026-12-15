import { strokeWriter } from "../ink.js";
import {
  session, root, vit, deck, store, fractionOf, chromes, chromeIn, inkChanged
} from "./session.js";
import { recordDiagPoint, recordDiagRender, finishDiagHold } from "./laser-diag.js";
import { createPlayout } from "./laser-playout.js";

let syncTools, syncSettings, updatePanels;
export function initializeLaser(controls) {
  ({ syncTools, syncSettings, updatePanels } = controls);
  findLaser();
  findLaserLook();
  findTrail();
  initializeStrokes();
  document.addEventListener("pointermove", route);
  document.addEventListener("pointerdown", route);
  document.addEventListener("pointerup", () => { if (!pointOwner && touching) laser.classList.remove("is-on"); });
  document.addEventListener("pointercancel", () => { if (!pointOwner) laser.classList.remove("is-on"); });
}

/* ── laser pointer ───────────────────────────────────────────────────
   The mouse gets a CSS cursor image, in deck.css; touch and pen have no
   cursor to restyle and get a DOM dot, routed by each event's own
   pointerType. `lasing` is presentation state: the overview only tucks the
   cursor or dot away, and it comes back on leaving. */

let lasing = false;
let touching = false;   // whether the latest input was non-mouse
let laser = null;
const findLaser = () => { laser = document.querySelector(".vit-laser"); };

const dot = (x, y) => {
  laser.style.transform = `translate(${x}px,${y}px)`;
  laser.classList.add("is-on");
  if (trailMode === "fade") trail(x, y);
};

/* ── the tracer ──────────────────────────────────────────────────────
   Where the pointer has just been, a segment at a time. It can be no longer
   than the document left room for (the ceiling below), and it takes at most
   one point a frame, or a 1000 Hz mouse would spend the whole tracer inside a
   few milliseconds. */
const FRAME = 16, TRAIL_MIN_DT = 12;
let segments = [], points = [], trailDuration = 0, trailRequest = 0, drawnSegments = 0;

/* Kept ink is page content for this session. Coordinates are fractions of
   the stage, so resizing never walks the saved points. Only the current
   chunk is appended to on input; idle ink schedules no work. */
const svgNamespace = "http://www.w3.org/2000/svg";
const strokePages = new Map(), strokeCopies = new Map();
const inkClicks = new WeakMap();
let trailMode = "fade", strokes = null, strokePage = null, stroke = null;
let inkGesture = null;
let strokeBounds = null, strokeMode = null, strokeTarget = -1, laserColor = "";
const endStroke = () => {
  const changed = !!stroke;
  stroke = null; inkGesture = null;
  if (changed) inkChanged();
};
// A hover or focus change on the PC must not lift a paired pen.
const endMainStroke = () => { if (inkGesture) endStroke(); };
const inkIdentity = (event, source) => `${source}:${event.pointerId}:${event.pointerType}`;
// A drawing press owns its eventual click even if a key switches tools or
// pages before release. Consume that click once, without a timed cooldown.
const guardInkClick = event => {
  if (event.button !== 0 || (!event.pointerType && !event.detail)) return;
  const windowDocument = event.currentTarget, claim = inkClicks.get(windowDocument);
  const claimed = claim && (event.pointerType
    ? event.pointerType === claim.pointerType && event.pointerId === claim.pointerId
    : claim.pointerType === "mouse");
  if (claimed) inkClicks.delete(windowDocument);
  let active = false;
  const control = overControl(event);
  if (!claimed && lasing && trailMode === "keep" && vit.mode === "present"
    && mayPoint(windowDocument) && (!control || control.classList.contains("vit-reach"))) {
    active = windowDocument === document ? !!vit.locate(event.clientX, event.clientY)
      : !!session.parts && !session.speaker.closed && !!fractionOf(event, session.parts.now);
  }
  if (claimed || active) { event.preventDefault(); event.stopPropagation(); }
};
const dragStroke = (fraction, event, source) => {
  if (event.isPrimary === false) return;
  if (!fraction) { endStroke(); return; }
  const identity = inkIdentity(event, source);
  if (event.type === "pointerdown") {
    endStroke();
    if (event.button !== 0 || !(event.buttons & 1)) return;
    inkGesture = identity;
    inkClicks.set(event.currentTarget, { pointerId: event.pointerId, pointerType: event.pointerType });
    event.preventDefault();
  }
  if (inkGesture !== identity) return;
  if (!(event.buttons & 1)) { endStroke(); return; }
  if (event.pointerType === "pen") fraction.pressure = event.pressure || .5;
  keepStroke(fraction, identity);
};
const endPointerStroke = (event, source) => {
  if (inkGesture === inkIdentity(event, source)) endStroke();
};
const pageOf = index => vit.label(index, 0).split(".")[0];
const positionStrokes = (svg, bounds) => {
  if (!svg || !bounds) return;
  Object.assign(svg.style, {
    left: `${bounds.left}px`, top: `${bounds.top}px`,
    width: `${bounds.width}px`, height: `${bounds.height}px`
  });
};
const fitStrokes = () => {
  strokeBounds = deck.getBoundingClientRect();
  positionStrokes(strokes, strokeBounds);
  if (session.parts && !session.speaker.closed) {
    const frame = session.parts.now, bounds = frame.getBoundingClientRect();
    session.parts.strokeBounds = {
      left: bounds.left + frame.clientLeft, top: bounds.top + frame.clientTop,
      width: frame.clientWidth, height: frame.clientHeight
    };
    positionStrokes(session.parts.strokes, session.parts.strokeBounds);
    positionStrokes(session.parts.inkHit, session.parts.strokeBounds);
  }
};
const copyStrokes = () => {
  strokeCopies.clear();
  if (!session.parts || session.speaker.closed) return;
  session.parts.strokes.replaceChildren(...(strokePages.get(strokePage) ?? []).map(line => {
    const copy = session.speaker.document.importNode(line, true);
    strokeCopies.set(line, copy);
    return copy;
  }));
  session.parts.strokes.classList.toggle("has-ink", !!strokePages.get(strokePage)?.length && vit.mode === "present");
};
const showStrokes = (index = vit.moving && strokeTarget >= 0 ? strokeTarget : vit.index) => {
  if (!strokes) return;
  const page = pageOf(index), changing = page !== strokePage;
  if (changing) {
    endStroke();
    strokePage = page;
    inkChanged();
    updatePanels();
    strokes.replaceChildren(...(strokePages.get(page) ?? []));
    copyStrokes();
  }
  strokes.classList.toggle("has-ink", !!strokePages.get(page)?.length);
  if (strokeMode !== vit.mode) {
    endStroke();
    strokeMode = vit.mode;
    fitStrokes();
  }
  if (session.parts && !session.speaker.closed)
    session.parts.strokes.classList.toggle("has-ink", !!strokePages.get(page)?.length && vit.mode === "present");
  if (session.parts && !session.speaker.closed)
    session.parts.inkHit.classList.toggle("is-on", vit.mode === "present");
};
const clearStrokes = () => {
  endStroke();
  strokePages.delete(strokePage);
  inkChanged();
  strokes?.replaceChildren();
  strokes?.classList.remove("has-ink");
  copyStrokes();
  updatePanels();
};
const setTrailMode = mode => {
  endStroke();
  clearTrail();
  trailMode = mode === "keep" ? "keep" : "fade";
  store("vit-trail-mode", trailMode);
  for (const windowChrome of chromes)
    windowChrome.document.body.classList.toggle("vit-keeping", trailMode === "keep");
  syncSettings();
};
const newStrokeChunk = width => {
  const line = document.createElementNS(svgNamespace, "polyline");
  line.setAttribute("stroke", laserColor);
  line.setAttribute("stroke-width", String(width));
  line.setAttribute("vector-effect", "non-scaling-stroke");
  const lines = strokePages.get(strokePage) ?? [];
  if (!lines.length) strokePages.set(strokePage, lines);
  lines.push(line); strokes.appendChild(line);
  if (lines.length === 1) updatePanels();
  if (session.parts && !session.speaker.closed) {
    const copy = session.speaker.document.importNode(line, true);
    session.parts.strokes.appendChild(copy); strokeCopies.set(line, copy);
    session.parts.strokes.classList.add("has-ink");
  }
  strokes.classList.add("has-ink");
  return line;
};
const keepStroke = (fraction, identity) => {
  if (!strokes || !fraction) { endStroke(); return; }
  if (stroke?.identity !== identity)
    stroke = { identity, add: strokeWriter(laserPixels * .22, newStrokeChunk, strokeCopies) };
  stroke.add(fraction);
};
const mayPoint = windowDocument => {
  const { help, panel } = chromeIn(windowDocument);
  return !session.black && !help?.open && !panel?.open;
};
const overControl = event => event.target.closest?.(
  ".vit-bar,.vit-reach,.vit-help,.vit-settings,.vit-rail,.vit-notes,.vit-grip,a,button,input,select,textarea,pre,table,[contenteditable]");
const initializeStrokes = () => {
  strokes = document.querySelector(".vit-strokes");
  if (!strokes) return;
  strokes.setAttribute("viewBox", "0 0 1000 1000");
  strokes.setAttribute("preserveAspectRatio", "none");
  setTrailMode(store("vit-trail-mode"));
  showStrokes();
  new ResizeObserver(fitStrokes).observe(deck);
  addEventListener("resize", fitStrokes);
  document.addEventListener("scroll", fitStrokes, true);
  addEventListener("blur", endMainStroke);
  root.addEventListener("pointerleave", endMainStroke);
  for (const type of ["pointercancel", "pointerup"])
    document.addEventListener(type, event => endPointerStroke(event, "main"));
  deck.addEventListener("vit:move-begin", event => {
    endStroke(); strokeTarget = event.detail.index; showStrokes(strokeTarget);
  });
  deck.addEventListener("vit:move-here", endStroke);
};

/* ── what the laser looks like ───────────────────────────────────────
   deck.css owns the drawing; this owns the colour and the size. Its URL and
   its ink are read once, so no colour or size is written here. */
/* All four are the document's: deck(laser:) writes them into the stylesheet
   and findLaserLook() reads them back. There are no defaults here, because a
   second copy of a value would be a second thing to change. */
let laserUrl = "", laserInk = "", laserSize = 0, laserPixels = 0, laserTrail = 0;
const encodeColor = color => "%23" + color.replace("#", "").toLowerCase();

const applyLaser = () => {
  const ink = store("vit-ink") ?? laserInk;
  endStroke();
  laserColor = ink;
  const size = laserPixels = +(store("vit-size") ?? laserSize);
  root.style.setProperty("--vit-laser-ink", ink);
  root.style.setProperty("--vit-laser-size", `${size}px`);
  root.style.setProperty("--vit-laser-hot", String(size / 2));
  root.style.setProperty("--vit-laser", laserUrl
    .replaceAll(encodeColor(laserInk), encodeColor(ink))
    .replace(/width='\d+' height='\d+'/, `width='${size}' height='${size}'`));
};

const findLaserLook = () => {
  const css = getComputedStyle(root);
  laserUrl = css.getPropertyValue("--vit-laser").trim();
  laserInk = css.getPropertyValue("--vit-laser-ink").trim();
  laserSize = parseFloat(css.getPropertyValue("--vit-laser-size")) || laserSize;
  laserTrail = parseFloat(css.getPropertyValue("--vit-laser-trail")) || 0;
  applyLaser();
};

const findTrail = () => {
  segments = [...(document.querySelector(".vit-trail")?.children ?? [])];
  const kept = parseInt(store("vit-trail"), 10);
  setTrail(Number.isFinite(kept) ? kept : laserTrail);
};

const setTrail = duration => {
  trailDuration = Math.min(Math.max(Math.round(duration) || 0, 0), segments.length * FRAME);
  store("vit-trail", trailDuration);
  if (!trailDuration) clearTrail();
  syncSettings();
};

const clearTrail = () => {
  if (!points.length && !trailRequest && !drawnSegments) return;
  if (trailRequest) cancelAnimationFrame(trailRequest);
  trailRequest = 0;
  points.length = 0;
  for (let index = 0; index < drawnSegments; index++) segments[index].removeAttribute("d");
  drawnSegments = 0;
};

/* Newest segment first, so the piece at the dot is always segments[0] and the
   tail runs off the end of what there is. Keeps drawing after the pointer
   stops, until the last point has aged out. */
const drawTrail = () => {
  trailRequest = 0;
  const now = performance.now();
  while (points.length && now - points[0].time > trailDuration) points.shift();
  const count = Math.max(0, Math.min(segments.length, points.length - 1));
  for (let index = 0; index < count; index++) {
    const newer = points[points.length - 1 - index], older = points[points.length - 2 - index];
    const left = 1 - (now - older.time) / trailDuration;   // 1 at the dot, 0 at the tail
    segments[index].setAttribute("d", `M${older.x} ${older.y}L${newer.x} ${newer.y}`);
    /* The tracer is the dot's own streak, so it is drawn to the dot's size,
       and it thins to nothing at the tail. That, and the oldest point
       dropping off, is the whole fade. */
    segments[index].setAttribute("stroke-width", (laserPixels * 0.22 * left * left).toFixed(2));
  }
  for (let index = count; index < drawnSegments; index++) segments[index].removeAttribute("d");
  drawnSegments = count;
  if (points.length) trailRequest = requestAnimationFrame(drawTrail);
};

const trail = (x, y) => {
  if (!trailDuration || !segments.length) return;
  const now = performance.now(), last = points[points.length - 1];
  if (last && now - last.time < TRAIL_MIN_DT) { last.x = x; last.y = y; }
  else points.push({ x, y, time: now });
  if (points.length > segments.length + 1) points.shift();
  if (!trailRequest) trailRequest = requestAnimationFrame(drawTrail);
};

/* The mouse's dot is the cursor, so there is nothing to place, but the
   tracer is drawn here whichever pointer is in use. */
/* What the pointer is for is state: whether the laser is on, and whether the
   pointer that last moved has a cursor of its own to restyle. What that looks
   like is drawn from it, by the same rule as the toolbar: whenever the state
   changes, not only when the pointer moves. Drawn on pointer moves alone, the
   dot is left behind on the screen when the deck changes mode under it. */
let pointOwner = null, playout = null, playoutRaf = 0;
const stopPlayout = () => {
  if (playoutRaf) cancelAnimationFrame(playoutRaf);
  playoutRaf = 0;
  playout = null;
};
const stepPlayout = () => {
  playoutRaf = 0;
  if (!playout || !pointOwner) return;
  const now = performance.now();
  const sample = playout.step(now);
  if (sample) {
    const bounds = strokeBounds ?? deck.getBoundingClientRect();
    const px = bounds.left + sample.x * bounds.width, py = bounds.top + sample.y * bounds.height;
    dot(px, py);
    recordDiagRender(pointOwner, px, py, sample.mode, sample.delayMs, now);
  }
  playoutRaf = requestAnimationFrame(stepPlayout);
};
const stopPoint = () => {
  stopPlayout();
  if (pointOwner) finishDiagHold(pointOwner);
  pointOwner = null;
  document.body.classList.remove("vit-pointing");
  laser.classList.remove("is-on");
};
const drawLaser = () => {
  if (!laser) return;
  const live = lasing && vit.mode === "present";
  document.body.classList.toggle("vit-lasing", lasing);
  document.body.classList.toggle("vit-nomouse", touching);
  if (pointOwner) {
    if (vit.mode === "present" && (!pointOwner.live || live)) return;
    stopPoint();
  }
  /* the mouse is given the cursor image, in deck.css; the dot is for a pointer
     that has no cursor to restyle, and only while it has somewhere to be */
  if (!(live && touching)) laser.classList.remove("is-on");
  if (!live) { clearTrail(); endMainStroke(); }
};

/* Which pointer is in use, and where it is. Both are the event's own, and both
   survive a transition. A transition takes away a pointer's *target*, not
   its position. */
const route = event => {
  touching = !(event.pointerType === "mouse" || event.pointerType === "");
  drawLaser();
  if (pointOwner || !lasing || vit.mode !== "present") return;
  if (trailMode === "keep") {
    if (event.isPrimary === false) return;
    const fraction = mayPoint(document) && !overControl(event) ? vit.locate(event.clientX, event.clientY) : null;
    if (!fraction) { endMainStroke(); if (touching) laser.classList.remove("is-on"); return; }
    if (touching) dot(event.clientX, event.clientY);
    dragStroke(fraction, event, "main");
    return;
  }
  if (touching) dot(event.clientX, event.clientY);
  else trail(event.clientX, event.clientY);
};

const toggleLaser = () => {
  endStroke();
  lasing = !lasing;
  vit.hold(lasing);   // while it is out, a press on the page points rather than turns
  drawLaser();
  syncTools();
};

export function pointAt(identity, x, y, message) {
  const bounds = strokeBounds ?? deck.getBoundingClientRect();
  const starting = pointOwner !== identity;
  if (starting) {
    stopPlayout();
    clearTrail();
    pointOwner = identity;
    document.body.classList.add("vit-pointing");
  }
  const px = bounds.left + x * bounds.width, py = bounds.top + y * bounds.height;
  recordDiagPoint(identity, x, y, px, py, message);
  if (identity?.live) {
    dot(px, py);
    return;
  }
  const now = performance.now();
  playout ??= createPlayout();
  playout.push(x, y, message?.t, now);
  if (!playoutRaf) playoutRaf = requestAnimationFrame(stepPlayout);
  if (starting) {
    playout.step(now);
    dot(px, py);
  }
}

export {
  endStroke, trailDuration, setTrail, trailMode, setTrailMode, laserInk, applyLaser,
  laserSize, strokePages, strokePage, laserTrail, toggleLaser, clearStrokes, inkClicks,
  guardInkClick, lasing, showStrokes, drawLaser, laserColor, laserPixels, stroke, pointOwner,
  stopPoint, keepStroke, svgNamespace, copyStrokes, fitStrokes, strokeCopies, mayPoint,
  overControl
};
