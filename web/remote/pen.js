import { INK_SCALE } from "../ink.js";

// Only the local preview consumes this short extension of the real tip.
// Limit it in screen pixels, independently of slide size and zoom.
export function prediction(event, previous, tip, bounds) {
  if (!previous) return;
  const points = [tip];
  const samples = event.getPredictedEvents?.();
  const dx = tip.x - previous.x, dy = tip.y - previous.y;
  if (!dx && !dy) return;
  if (samples?.length) {
    for (const sample of samples) {
      if (sample.timeStamp - event.timeStamp > 24 || points.length >= 5) break;
      const x = (sample.clientX - bounds.left) / bounds.width;
      const y = (sample.clientY - bounds.top) / bounds.height;
      if (!Number.isFinite(x) || !Number.isFinite(y)) break;
      points.push({ x, y });
    }
  } else if (!samples) {
    // A short velocity estimate for browsers without predicted events.
    const dt = tip.time - previous.time;
    if (!(dt > 0 && dt <= 32)) return;
    const gain = Math.min(1, 8 / dt);
    points.push({ x: tip.x + dx * gain, y: tip.y + dy * gain });
  }
  if (points.length < 2) return;
  const path = [];
  const unit = n => Math.max(0, Math.min(1, n)) * INK_SCALE;
  for (const { x, y } of points) {
    const distance = Math.hypot((x - tip.x) * bounds.width, (y - tip.y) * bounds.height);
    const k = Math.min(1, 12 / distance);
    path.push(unit(tip.x + (x - tip.x) * k), unit(tip.y + (y - tip.y) * k));
    if (k < 1) break;
  }
  return path.join(" ");
}

// Guard the controls as well as the slide. A secondary palm contact can
// still produce a click after the pen has lifted.
export function palmGuard(root, slide) {
  let writing = false, until = 0;
  const blocked = new Set();
  const guard = event => {
    if (event.pointerType !== "touch") return;
    const id = event.pointerId;
    if (event.type === "pointerdown") {
      blocked.delete(id);
      const broad = Math.max(event.width, event.height) >= 32;
      if (!writing && !(slide.contains(event.target) && (broad || performance.now() < until))) return;
      blocked.add(id);
    } else if (!blocked.delete(id) && !writing) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const finish = event => {
    if (blocked.has(event.pointerId)) setTimeout(() => blocked.delete(event.pointerId), 500);
  };
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  root.addEventListener("pointerdown", guard, options);
  root.addEventListener("click", guard, options);
  root.addEventListener("pointerup", finish, options);
  root.addEventListener("pointercancel", finish, options);
  return {
    start() { writing = true; },
    end() { writing = false; until = performance.now() + 250; },
    dispose() { listeners.abort(); },
  };
}
