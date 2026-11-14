/* ── lift marked regions out of the page SVG ──────────────────────────
   view-transition-name is ignored on an SVG child, and Web Animations
   keyframes are CSS, so a region that has to morph or move has to be a CSS box
   of its own: an <svg> beside the page, not a <g> inside it.

   The Typst side laid every region out once, in its frame's page, and wrote
   down where. The page's SVG carries <g data-typst-label="vit:key"> around the
   region's ink (the SVG export writes one for a labelled box), and the deck's
   table `vitRegions` has one row per region: the box the page drew it in, in
   the page's own units (`box`, and its corner `at`). This makes each region's
   element, `.vit-mark`, beside the page, placed and sized in percent of the
   page's own viewBox, and moves the group into it. The element sits where
   the page drew the region, a layer of a stack too (its copies are laid out
   at one origin), and the viewBox is the box the page drew, so the ink lands
   in the element where it was.

   A move, not a measurement: nothing is laid out and nothing is read back from
   the browser's layout (transform.baseVal is the attribute, parsed), so it
   runs the moment a frame's drawing is put in (frames.js says `vit:frame`),
   before anything is painted, and before the drawing's own elements upgrade
   and look for their box. The region is drawn exactly once, by the page,
   wherever it ends up.

   Which row is which region: its id is `frame label n`, the frame's place in
   the deck, the group's label, and which of that label's groups on the frame
   it is, all from 0. Both sides count them in the order the page laid them
   out, so the n-th group of a label is the row with that n. The elements are
   made in the table's order, which is the order the page listed them in. */

(() => {
  "use strict";

  const svgNamespace = "http://www.w3.org/2000/svg";
  /* the label of the box a picture passed through goes into */
  const PICTURE = "vit-asset:";

  /* Keep the coordinate systems in which the ancestors clip the region. Each
     clip is applied after that ancestor's transform, so folding a transform
     across it would move the ink without moving the clip. Between clips the
     transforms still collapse to one matrix; with no clips this is the same
     single wrapper as before. Nothing drawn, or any defs, is copied. The
     group's own transform and clip travel with the group. */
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

  /* A region's element, made from its row: a `.vit-mark` carrying the key, or
     the declaration's own element carrying its spec, with the two boxes in the
     page's units, placed and sized in percent of the page, whose size is the
     drawing's own viewBox. */
  const percent = (part, whole) => `${part / whole * 100}%`;
  const make = (label, row, width, height) => {
    const mark = label.startsWith("vit:");
    const shell = document.createElement(mark ? "div" : label);
    const [x, y, regionWidth, regionHeight] = row.box.split(" ").map(Number);
    shell.className = "vit-mark";
    if (mark) shell.dataset.vitKey = label.slice(4);
    else shell.dataset.spec = row.spec;
    shell.dataset.vitAt = row.at;
    shell.dataset.vitBox = row.box;
    shell.setAttribute("style", [
      `left:${percent(x, width)}`, `top:${percent(y, height)}`,
      `width:${percent(regionWidth, width)}`, `height:${percent(regionHeight, height)}`,
    ].join(";"));
    if (row.anchor != null) shell.dataset.vitAnchor = row.anchor;
    return shell;
  };

  /* the table's rows, by frame, in the table's order */
  const rowsOf = new Map();
  for (const [id, row] of Object.entries(vitRegions)) {
    const [frame, label] = id.split(" ");
    if (!rowsOf.has(+frame)) rowsOf.set(+frame, []);
    rowsOf.get(+frame).push({ id, label, row });
  }

  const lift = (page, frame) => {
    const root = page.querySelector(":scope > svg");
    if (!root) return;
    const [, , width, height] = root.getAttribute("viewBox").trim().split(/\s+/).map(Number);

    /* the elements, made in the order the page listed the regions, beside the
       drawing; by id, for the groups to find */
    const shells = new Map();
    for (const { id, label, row } of rowsOf.get(frame) ?? []) {
      const shell = make(label, row, width, height);
      page.appendChild(shell);
      shells.set(id, shell);
    }

    /* Every placement is read before anything is moved: once an outer mark is
       in its own element, a mark nested in it would be read against that
       element and not against the page. */
    const plan = [];
    const counted = new Map();
    for (const group of root.querySelectorAll("[data-typst-label]")) {
      const label = group.getAttribute("data-typst-label");
      if (!label.startsWith("vit:") && label !== "waapi-anim") continue;
      /* The Typst side labels exactly the regions it wrote a row for: a veiled
         one, or a mark inside the states of a tween (a node of that drawing,
         which stays with it), carries no label. */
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

    /* A region inside an animated element moves with it: its element goes
       inside that one's, not beside it, or the keyframes would move a box the
       region has been taken out of. Marks inside marks stay side by side: a
       view transition pairs each on its own. The nearest animated element
       above a group is found before anything is moved, while the groups are
       still nested as the page drew them. */
    const shellOf = new Map(plan.map(placement => [placement.group, placement.shell]));
    for (const placement of plan) {
      for (let ancestor = placement.group.parentNode?.closest("[data-typst-label]"); ancestor;
        ancestor = ancestor.parentNode?.closest("[data-typst-label]")) {
        const ancestorShell = shellOf.get(ancestor);
        if (ancestorShell?.localName === "waapi-anim") { placement.into = ancestorShell; break; }
      }
    }
    for (const id of shells.keys()) console.warn(`[vit] the row "${id}" found no region`);

    for (const { group, shell, wrappers } of plan) {
      const [x, y, width, height] = shell.dataset.vitBox.split(" ").map(Number);
      /* The element's own <svg>, showing the page's units through the box the
         layout gave the region: the region is drawn where the page drew it,
         and the viewBox is what cuts it out. Its width and height are the same
         numbers, for the rail, which draws the region into a thumbnail by them.
         Layout snaps the box to 1/64 px, and xMidYMid meet would then scale
         both axes by the smaller ratio, drifting a wide line's right end off
         the PDF's anti-aliasing. */
      const host = document.createElementNS(svgNamespace, "svg");
      host.setAttribute("viewBox", `${x} ${y} ${width} ${height}`);
      host.setAttribute("width", width);
      host.setAttribute("height", height);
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
      parent.appendChild(group);                   // detaches it from the page svg
      shell.appendChild(host);
    }

    /* Nested last, once every group is out of the page: the percentages the
       page wrote are of the page, so inside another element they are worked
       out again against that element's box, from the corners both carry in
       the page's units (where each goes, and how big each is). */
    for (const { shell, into } of plan) {
      if (!into) continue;
      const [parentX, parentY] = into.dataset.vitAt.split(" ").map(Number);
      const [, , parentWidth, parentHeight] = into.dataset.vitBox.split(" ").map(Number);
      const [x, y] = shell.dataset.vitAt.split(" ").map(Number);
      const [, , width, height] = shell.dataset.vitBox.split(" ").map(Number);
      if (!(parentWidth > 0 && parentHeight > 0)) continue;
      const percent = value => `${value * 100}%`;
      Object.assign(shell.style, {
        left: percent((x - parentX) / parentWidth), top: percent((y - parentY) / parentHeight),
        width: percent(width / parentWidth), height: percent(height / parentHeight),
      });
      into.appendChild(shell);
    }
  };

  /* tween's playing drawings are found by position: the n-th <tween-play>
     pointer the deck wrote (`.waapi-decls`) is for the n-th group labelled
     `tween-play` in the order the frames laid them out, and tween's runtime
     looks its group up in the document the moment the pointer is in it. So
     the pointers are held out of it here, before that runtime is defined, and
     each goes back in when its frame's drawing does, renumbered to where its
     group is then: the drawings come in as their files do, not in order, and
     moving a group changes the order too (a marked one now comes after the
     page's unmarked ones). Which pointers are a frame's, the deck says: how
     many each frame takes (`data-plays`, in document order), so a frame's
     start where those of the frames before it end, in the order its page
     laid them out. */
  const pointers = new Map([...document.querySelectorAll(".waapi-decls > tween-play[data-at]")]
    .map(pointer => [+pointer.dataset.at, pointer]));
  const shelf = document.querySelector(".waapi-decls");
  for (const pointer of pointers.values()) pointer.remove();
  /* how many each frame takes, and where its own start among all of them */
  const plays = (document.querySelector(".vit-deck")?.dataset.plays ?? "").split(" ").filter(Boolean).map(Number);
  const first = [];
  plays.forEach((_, frame) => { first[frame] = frame ? first[frame - 1] + plays[frame - 1] : 0; });

  /* ── pictures passed through ──────────────────────────────────────────
     A picture the deck passes through (`passthrough`) is a file of the bundle
     beside the frames, `assets/<name>`, and the page left an empty box where
     it stands: a group labelled `vit-asset:<name>`, whose origin is the box's
     corner. A frame has come only with its pictures (frames.js), so their
     text is there when the drawing goes in, and goes into every such group
     in the same task: the drawing and its pictures are first shown together.
     It goes in as the frames' own text goes into their pages, with its ids,
     and the references to them, prefixed for the place it goes in (its frame,
     and which of its label's boxes on the frame it is), so no two places
     define one name (frames.js says why). The box is the picture's own size,
     which the picture states in CSS lengths and the browser reads in CSS
     pixels, and the drawing's unit is what its root says (Typst writes a
     point: `viewBox` 1280 wide on `width="1280pt"`), so the text goes in
     scaled by the one to the other. What is above the group places it, and
     scales it if the page scaled the box. Into the group, not beside the
     page: the picture is drawn where the page drew the box, under whatever
     the page drew over it. */
  const fill = (frame, groups) => {
    const root = pages[frame].querySelector(":scope > svg");
    const across = root?.viewBox.baseVal?.width, wide = root?.width.baseVal.value;
    const unit = across > 0 && wide > 0 ? across / wide : 1;
    const counted = new Map();
    for (const group of groups) {
      const label = group.getAttribute("data-typst-label");
      const occurrence = counted.get(label) ?? 0;
      counted.set(label, occurrence + 1);
      /* one that did not load is said by frames.js, and its box stays empty */
      const text = vitFrames.picture(label.slice(PICTURE.length));
      if (text == null) continue;
      group.insertAdjacentHTML("beforeend",
        `<g transform="scale(${unit})">${vitFrames.rename(text, `a${frame}-${occurrence}-`)}</g>`);
    }
  };

  /* a page's frame is its place among the deck's pages, as the table counts */
  const pages = document.querySelectorAll(".vit-page");
  document.addEventListener("vit:frame", ({ detail: { frame } }) => {
    const page = pages[frame];
    const playing = [...page.querySelectorAll('[data-typst-label="tween-play"]')];
    /* in the order the page laid them out, before any is moved */
    const placed = [...page.querySelectorAll(`[data-typst-label^="${PICTURE}"]`)];
    lift(page, frame);
    if (placed.length) fill(frame, placed);
    if (playing.length !== (plays[frame] ?? 0)) {
      console.warn(`[vit] frame ${frame} draws ${playing.length} playing drawings, and the deck counted ${plays[frame] ?? 0}`);
    }
    if (!playing.length) return;
    const all = [...document.querySelectorAll('[data-typst-label="tween-play"]')];
    playing.forEach((group, index) => {
      const pointer = pointers.get((first[frame] ?? 0) + index);
      if (!pointer) return;
      pointer.dataset.at = String(all.indexOf(group));
      shelf.appendChild(pointer);
    });
  });
})();
