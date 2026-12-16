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
   writes the key, and asserts what it may contain). A mark is a box of its
   own from the moment its frame's drawing is in, so naming is all a frame
   needs, given once, after hoisting, before capture; spread() renames for
   one transition and restores. A name is what the browser pairs on, and only
   one writer may have it while a transition runs: soloize() writes "none"
   over the unpaired ones for the length of one, and a second writer would
   undo that. */
const nameOf = (key, occurrence) => `m-${key}-${occurrence + 1}`;
/* A name each, and whatever its object declared: the pair of effects and the
   names of its settings, as the Typst side wrote them into the manifest. A mark
   that morphs carries them too. Its effects then match no animation rule
   (those want the side, vit-only-new or vit-only-old, which soloize puts in
   front of vit-mo), while the settings still reach its images. */
export const nameMarks = (slide, table) => {
  for (const [key, marks] of marksOf(slide)) {
    const own = table[key];
    marks.forEach((mark, occurrence) => {
      mark.style.viewTransitionName = nameOf(key, occurrence);
      if (own?.transition) mark.style.viewTransitionClass = `vit-mo ${own.transition}`;
    });
  }
};

export function createMorph(deck, invalidatePoint) {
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
        const slide = elements[source].closest(".vit-slide");
        element = elements[source].cloneNode(true);
        elements[source].parentNode.insertBefore(element, elements[source].nextSibling);
        invalidatePoint(slide);
        undo.push(() => { element.remove(); invalidatePoint(slide); });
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
  const soloize = (from, to, undo, leaving, entering) => {
    const names = slide =>
      new Set([...slide.querySelectorAll(".vit-mark")].map(mark => mark.style.viewTransitionName));
    const fromNames = names(from), toNames = names(to);
    const tag = (slide, other, side, table) => {
      for (const mark of slide.querySelectorAll(".vit-mark")) {
        if (other.has(mark.style.viewTransitionName)) continue;
        const was = mark.style.viewTransitionName, classes = mark.style.viewTransitionClass;
        // The two sides may come from different builds of the same deck.
        const own = table[mark.dataset.vitKey];
        if (own?.transition) mark.style.viewTransitionClass = `${side} ${own.transition}`;
        else mark.style.viewTransitionName = "none";
        undo.push(() => { mark.style.viewTransitionName = was; mark.style.viewTransitionClass = classes; });
      }
    };
    tag(from, toNames, "vit-only-old", leaving);
    tag(to, fromNames, "vit-only-new", entering);
  };

  /* A layer of a stack is a fragment of one drawing, laid out as the whole
     drawing with the other layers hidden, so a layer that is on two frames
     around different company keeps what it draws and changes its box. A group
     interpolates its box, and each image stretched into it would smear. So a
     layer on both frames is pinned: both images at their own size, held at the
     anchor the Typst side put in the layer (data-vit-anchor), which is the
     same point of the layer on every frame it is on.

     The group moves and resizes its box with one easing, so an image placed at
     object-position p = Δa / Δs along an axis (a: the point's offset in the
     image, s: the image's size, Δ: new minus old) carries the point along the
     straight line from where it was to where it goes, under both images at
     once: at time t the box has grown by e(t)·Δs, and p of that is e(t)·Δa.
     Where the size does not change and the point moves, no percentage does
     that, so there the images get an animation of their own that moves them by
     e(t)·Δa, started with the group's and eased like it.

     Positions are the page's units (data-vit-box, data-vit-anchor), which the
     percentages do not care about. The pixels the stage shows a unit as are
     read off the element leaving, which is on the stage while this runs. */
  const anchorOf = element => element.dataset.vitAnchor.split(" ").map(Number);
  const boxOf = element => element.dataset.vitBox.split(" ").map(Number);
  const pin = (from, to, undo, ready) => {
    const entering = new Map([...to.querySelectorAll(".vit-mark[data-vit-anchor]")]
      .map(element => [element.style.viewTransitionName, element]));
    const rules = [];
    for (const leaving of from.querySelectorAll(".vit-mark[data-vit-anchor]")) {
      const transitionName = leaving.style.viewTransitionName;
      const arriving = entering.get(transitionName);
      if (!arriving || !transitionName || transitionName === "none") continue;
      const leavingBox = boxOf(leaving), arrivingBox = boxOf(arriving);
      const before = anchorOf(leaving), after = anchorOf(arriving);
      const axes = [0, 1];
      const pointShift = axes.map(axis => (after[axis] - arrivingBox[axis]) - (before[axis] - leavingBox[axis]));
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
          const animation = document.documentElement.animate([{ objectPosition: positionAt(start), easing }, { objectPosition: positionAt(end) }],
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

  return (from, to, { fromMarks, toMarks = fromMarks, boxed, undo, ready }) => {
    if (boxed) {
      deck.style.viewTransitionName = "vit-page";
      undo.push(() => { deck.style.viewTransitionName = ""; });
    }
    balance(from, to, undo);
    soloize(from, to, undo, fromMarks, toMarks);
    pin(from, to, undo, ready);
  };
}
