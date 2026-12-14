import { deck, store } from "./session.js";

/* ── the desk's two boundaries ────────────────────────────────────────
   Which grip is being dragged is the browser's answer: it hit-tests the grip
   and hands it the pointer, so the rest of the drag arrives there. What is
   read of the pointer is how far it has come, against the size the element
   itself reports; how far it may be taken is the stylesheet's. Without its
   dashes, a property is the name it is remembered under. */
const grips = {
  rail: { of: ".vit-rail", property: "--vit-rail", size: "offsetWidth", axis: "clientX" },
  notes: { of: ".vit-pane", property: "--vit-split", size: "offsetHeight", axis: "clientY" },
};
let held = null;
const grab = event => {
  const grip = event.target.closest?.(".vit-grip");
  if (!grip) return;
  const { of, property, size, axis } = grips[grip.dataset.grip];
  held = { grip, property, axis, base: document.querySelector(of)[size], from: event[axis] };
  grip.setPointerCapture(event.pointerId);
  grip.classList.add("is-held");
};
const pull = event =>
  held && document.body.style.setProperty(held.property, `${held.base + event[held.axis] - held.from}px`);
const drop = () => {
  if (!held) return;
  store(held.property.slice(2), document.body.style.getPropertyValue(held.property));
  held.grip.classList.remove("is-held");
  held = null;
};
/* double-click: back to the size the stylesheet draws */
const reset = event => {
  const grip = event.target.closest?.(".vit-grip");
  if (!grip) return;
  const { property } = grips[grip.dataset.grip];
  document.body.style.removeProperty(property);
  store(property.slice(2), null);
};
export const initializeSplit = () => {
  for (const { property } of Object.values(grips)) {
    const kept = store(property.slice(2));
    if (kept) document.body.style.setProperty(property, kept);
  }
  document.addEventListener("pointerdown", grab);
  document.addEventListener("pointermove", pull);
  document.addEventListener("pointerup", drop);
  document.addEventListener("pointercancel", drop);
  document.addEventListener("dblclick", reset);
};
