/* ── lift marked regions out of the page SVG ──────────────────────────
   view-transition-name is ignored on an SVG child, and Web Animations
   keyframes are CSS, so a region that has to morph or move has to be a CSS box
   of its own: an <svg> beside the page, not a <g> inside it.

   The Typst side laid every region out once, in the page, and wrote down
   where. The page's SVG carries <g data-typst-label="vit:key"> around the
   region's ink (the SVG export writes one for a labelled box), and beside the
   page sits one empty element per region, `.vit-mark`, already placed and
   sized in percent, with the box the page drew the region in, in the page's
   own units, on it (data-vit-box). This moves each group into its element.
   The element sits where the page drew the region, a layer of a stack too
   (its copies are laid out at one origin), and the viewBox is the box the
   page drew, so the ink lands in the element where it was.

   A move, not a measurement: nothing is laid out and nothing is read back from
   the browser's layout (transform.baseVal is the attribute, parsed), so it
   runs while the document is still being parsed, before anything is painted,
   and before the drawings' own elements upgrade and look for their box. The
   region is drawn exactly once, by the page, wherever it ends up.

   Which element is which region: both sides list them in the order the page
   laid them out, per key, so the n-th group of a key goes into the n-th
   element of that key. */

(() => {
  "use strict";

  const svgNamespace = "http://www.w3.org/2000/svg";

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

  const lift = page => {
    const root = page.querySelector(":scope > svg");
    if (!root) return;

    /* the elements, per key, in the order the page wrote them */
    const shells = new Map();
    for (const shell of page.querySelectorAll(":scope > [data-vit-at]")) {
      const key = shell.dataset.vitKey ?? shell.tagName.toLowerCase();
      shells.set(key, [...(shells.get(key) ?? []), shell]);
    }

    /* Every placement is read before anything is moved: once an outer mark is
       in its own element, a mark nested in it would be read against that
       element and not against the page. */
    const plan = [];
    for (const group of root.querySelectorAll("[data-typst-label]")) {
      const label = group.getAttribute("data-typst-label");
      const key = label.startsWith("vit:") ? label.slice(4) : label === "waapi-anim" ? label : null;
      if (key == null) continue;
      /* The Typst side labels exactly the regions it wrote an element for: a
         veiled one, or a mark inside the states of a tween (a node of that
         drawing, which stays with it), carries no label. */
      const shell = shells.get(key)?.shift();
      if (!shell) {
        console.warn(`[vit] region "${key}" has no element to go into and stays in the page`);
        continue;
      }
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
    for (const [key, rest] of shells) {
      if (rest.length) console.warn(`[vit] ${rest.length} element(s) for "${key}" found no region`);
    }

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
     `tween-play` in the document, which is the order the frames laid them out
     in. Moving a group changes that order (a marked one now comes after the
     page's unmarked ones), so the pointers are renumbered to where their
     groups went. This runs before tween's runtime reads them. */
  const plays = selector => [...document.querySelectorAll(selector)];
  const before = plays('[data-typst-label="tween-play"]');

  for (const page of document.querySelectorAll(".vit-page")) lift(page);

  if (before.length) {
    const after = plays('[data-typst-label="tween-play"]');
    for (const pointer of plays(".waapi-decls > tween-play[data-at]")) {
      const group = before[+pointer.dataset.at];
      if (group) pointer.dataset.at = String(after.indexOf(group));
    }
  }
})();
