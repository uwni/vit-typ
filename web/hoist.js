/* ── lift marked regions out of the page SVG ──────────────────────────
   view-transition-name is ignored on an SVG child, and Web Animations
   keyframes are CSS, so a region that has to morph or move has to be a CSS box
   of its own: an <svg> beside the page, not a <g> inside it.

   Reads the region table and per-frame playing-tween declarations from
   manifest.json, lifts labelled groups into positioned `.vit-mark` /
   `<waapi-anim>` boxes when frames.js inserts a drawing, injects sanitized
   passthrough SVGs into `vit-asset:*` boxes, and starts `tween-play` groups
   directly without needing global `.waapi-decls` pointer remapping. */

export function createHoist(manifest) {
  const svgNamespace = "http://www.w3.org/2000/svg";
  const PICTURE = "vit-asset:";

  const above = (element, root) => {
    let matrix = new DOMMatrix();
    const chain = [], wrappers = [];
    for (let ancestor = element.parentNode; ancestor && ancestor !== root; ancestor = ancestor.parentNode) {
      chain.unshift(ancestor);
    }
    for (const ancestor of chain) {
      const transform = ancestor.transform?.baseVal?.consolidate();
      if (transform) matrix = matrix.multiply(DOMMatrix.fromMatrix(transform.matrix));
      const clip = ancestor.getAttribute("clip-path");
      if (clip && clip !== "none") {
        wrappers.push({ matrix, clip });
        matrix = new DOMMatrix();
      }
    }
    wrappers.push({ matrix });
    return wrappers;
  };

  const percent = (part, whole) => `${part / whole * 100}%`;
  const make = (label, row, width, height) => {
    const mark = label.startsWith("vit:");
    const spec = typeof row.spec === "string" ? JSON.parse(row.spec) : row.spec;
    // Path followers use waapi.follow directly. The revision owns the resulting
    // layout callback, which a self-starting waapi-anim would keep for the window.
    const shell = document.createElement(mark || spec?.follow ? "div" : label);
    const [x, y, regionWidth, regionHeight] = row.box.split(" ").map(Number);
    shell.className = "vit-mark";
    if (mark) shell.dataset.vitKey = label.slice(4);
    else if (spec?.follow) {
      shell.classList.add("vit-follow");
      shell.vitFollow = spec;
    } else shell.dataset.spec = JSON.stringify(spec ?? {});
    shell.dataset.vitAt = row.at;
    shell.dataset.vitBox = row.box;
    shell.setAttribute("style", [
      `left:${percent(x, width)}`, `top:${percent(y, height)}`,
      `width:${percent(regionWidth, width)}`, `height:${percent(regionHeight, height)}`,
    ].join(";"));
    if (row.anchor != null) shell.dataset.vitAnchor = row.anchor;
    return shell;
  };

  const rowsOf = new Map();
  for (const [id, row] of Object.entries(manifest.regions ?? {})) {
    const [frame, label] = id.split(" ");
    if (!rowsOf.has(+frame)) rowsOf.set(+frame, []);
    rowsOf.get(+frame).push({ id, label, row });
  }

  const lift = (page, frame) => {
    const root = page.querySelector(":scope > svg");
    if (!root) return;
    const [, , width, height] = root.getAttribute("viewBox").trim().split(/\s+/).map(Number);

    const shells = new Map();
    for (const { id, label, row } of rowsOf.get(frame) ?? []) {
      const shell = make(label, row, width, height);
      page.appendChild(shell);
      shells.set(id, shell);
    }

    const plan = [];
    const counted = new Map();
    for (const group of root.querySelectorAll("[data-typst-label]")) {
      const label = group.getAttribute("data-typst-label");
      if (!label.startsWith("vit:") && label !== "waapi-anim") continue;
      const occurrence = counted.get(label) ?? 0;
      counted.set(label, occurrence + 1);
      const id = `${frame} ${label} ${occurrence}`;
      const shell = shells.get(id);
      if (!shell) {
        console.warn(`[vit] region "${id}" has no row and stays in the page`);
        continue;
      }
      shells.delete(id);
      plan.push({ group, shell, wrappers: above(group, root) });
    }

    const shellOf = new Map(plan.map(placement => [placement.group, placement.shell]));
    for (const placement of plan) {
      for (let ancestor = placement.group.parentNode?.closest("[data-typst-label]"); ancestor;
        ancestor = ancestor.parentNode?.closest("[data-typst-label]")) {
        const ancestorShell = shellOf.get(ancestor);
        if (ancestorShell?.matches("waapi-anim, .vit-follow")) { placement.into = ancestorShell; break; }
      }
    }
    for (const id of shells.keys()) console.warn(`[vit] the row "${id}" found no region`);

    for (const { group, shell, wrappers } of plan) {
      const [x, y, regionWidth, regionHeight] = shell.dataset.vitBox.split(" ").map(Number);
      const host = document.createElementNS(svgNamespace, "svg");
      host.setAttribute("viewBox", `${x} ${y} ${regionWidth} ${regionHeight}`);
      host.setAttribute("width", regionWidth);
      host.setAttribute("height", regionHeight);
      host.setAttribute("preserveAspectRatio", "none");
      let parent = host;
      for (const { matrix, clip } of wrappers) {
        const wrapper = document.createElementNS(svgNamespace, "g");
        wrapper.setAttribute("transform",
          `matrix(${[matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f].join(" ")})`);
        if (clip) wrapper.setAttribute("clip-path", clip);
        parent.appendChild(wrapper);
        parent = wrapper;
      }
      parent.appendChild(group);
      shell.appendChild(host);
    }

    for (const { shell, into } of plan) {
      if (!into) continue;
      const [parentX, parentY] = into.dataset.vitAt.split(" ").map(Number);
      const [, , parentWidth, parentHeight] = into.dataset.vitBox.split(" ").map(Number);
      const [x, y] = shell.dataset.vitAt.split(" ").map(Number);
      const [, , childWidth, childHeight] = shell.dataset.vitBox.split(" ").map(Number);
      if (!(parentWidth > 0 && parentHeight > 0)) continue;
      const pct = value => `${value * 100}%`;
      Object.assign(shell.style, {
        left: pct((x - parentX) / parentWidth), top: pct((y - parentY) / parentHeight),
        width: pct(childWidth / parentWidth), height: pct(childHeight / parentHeight),
      });
      into.appendChild(shell);
    }
  };

  const fill = (page, frame, groups, frames) => {
    const root = page.querySelector(":scope > svg");
    const across = root?.viewBox.baseVal?.width, wide = root?.width.baseVal.value;
    const unit = across > 0 && wide > 0 ? across / wide : 1;
    const counted = new Map();
    for (const group of groups) {
      const label = group.getAttribute("data-typst-label");
      const occurrence = counted.get(label) ?? 0;
      counted.set(label, occurrence + 1);
      const text = frames.picture(label.slice(PICTURE.length));
      if (text == null) continue;
      const renamed = frames.rename(text, `a${frame}-${occurrence}-`);
      const wrapped = document.createElementNS(svgNamespace, "g");
      wrapped.setAttribute("transform", `scale(${unit})`);
      wrapped.append(frames.parseSvg(renamed));
      group.appendChild(wrapped);
    }
  };

  const playsByFrame = manifest.plays ?? {};
  return (page, frame, frames) => {
    const playing = [...page.querySelectorAll('[data-typst-label="tween-play"]')];
    const placed = [...page.querySelectorAll(`[data-typst-label^="${PICTURE}"]`)];
    lift(page, frame);
    if (placed.length) fill(page, frame, placed, frames);
    const specs = playsByFrame[String(frame)] ?? [];
    if (playing.length !== specs.length) {
      console.warn(`[vit] frame ${frame} draws ${playing.length} playing drawings, and the deck counted ${specs.length}`);
    }
    if (!playing.length || !window.tween) return;
    // Keep Typst's order from before lifting. Start only once connected:
    // moving a pre-animated subtree into the document can drop its animations.
    return () => playing.forEach((group, index) => {
      const spec = specs[index];
      if (spec) window.tween.start(group, spec);
    });
  };
}
