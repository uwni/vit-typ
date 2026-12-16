export function createRail(session, model, { at, stepTo }) {
  const { rail } = session;
  const { groupOfFrame, groups, slides, frames, positionIndex } = model;
  /* ── the rail ─────────────────────────────────────────────────────────
     Beside the deck, never inside it: a page is one group in the deck and one
     thumbnail in the rail, and neither ever moves. What the thumbnail shows is
     a <use> of the page's own drawing, so the picture in it is the page itself
     rendered once, and pointing it somewhere else is one attribute. */
  const visibleThumbnails = new Set(), warmThumbnails = new Set();
  let railCurrent = null, railPeek = null, railMode = null, thumbnailObserver = null;
  const thumbnailFrame = group => model.peeked && groupOfFrame[model.peeked.frame] === group.index
    ? model.peeked.frame : groupOfFrame[model.current] === group.index ? model.current : group.to - 1;
  const ensureThumbnail = (groupIndex, frame) => {
    const group = groups[groupIndex];
    point(group.stand, frame ?? thumbnailFrame(group));
    return group.stand;
  };
  const warmThumbnail = group => {
    for (let index = Math.max(0, group.index - 1); index <= Math.min(groups.length - 1, group.index + 1); index++) {
      warmThumbnails.add(groups[index]);
    }
  };
  const syncThumbnail = (group, now) => {
    if (!group.thumbnail) return;
    const here = group.index === groupOfFrame[model.current];
    const preview = model.peeked && group.index === groupOfFrame[model.peeked.frame];
    point(group.stand, thumbnailFrame(group));
    group.thumbnail.classList.toggle("is-here", here);
    // Off-screen dots catch up when their thumbnail enters the warm set.
    group.dots?.forEach((dot, index) => {
      const position = group.positions[index];
      dot.classList.toggle("is-on", position.index <= now);
      dot.classList.toggle("is-now", position.index === now);
      dot.classList.toggle("is-peek", !!preview && position.frame === model.peeked.frame && position.at === model.peeked.at);
    });
  };
  const primeThumbnails = () => {
    visibleThumbnails.clear();
    if (!thumbnailObserver) {
      for (const group of groups) if (group.thumbnail) visibleThumbnails.add(group);
      return;
    }
    const bounds = rail.getBoundingClientRect(), desk = session.mode === "desk";
    const left = Math.max(-240, desk ? bounds.left : -240);
    const right = Math.min(innerWidth + 240, desk ? bounds.right : innerWidth + 240);
    const top = Math.max(-240, desk ? bounds.top : -240);
    const bottom = Math.min(innerHeight + 240, desk ? bounds.bottom : innerHeight + 240);
    // Read the newly arranged rail once on mode entry, before any thumbnails
    // are changed. Thereafter scrolling is reported by IntersectionObserver.
    for (const group of groups) {
      const box = group.thumbnail?.getBoundingClientRect();
      if (box?.width && box.height && box.right >= left && box.left <= right && box.bottom >= top && box.top <= bottom) {
        visibleThumbnails.add(group);
      }
    }
  };
  const mount = () => {
    if (!rail) return;
    bindDots();
    if (typeof IntersectionObserver !== "function") {
      for (const group of groups) if (group.thumbnail) visibleThumbnails.add(group);
      return;
    }
    const owners = new WeakMap();
    // A viewport root also respects the rail's scroll clipping at the desk.
    // In the overview the rail grows with the document, so rooting at the rail
    // itself would incorrectly treat every page as visible.
    thumbnailObserver = new IntersectionObserver(entries => {
      if (frames.disposed) return;
      for (const entry of entries) {
        const group = owners.get(entry.target);
        if (entry.isIntersecting) visibleThumbnails.add(group);
        else visibleThumbnails.delete(group);
      }
      if (session.mode !== "present") syncRail();
    }, { root: null, rootMargin: "240px", threshold: 0 });
    for (const group of groups) {
      if (!group.thumbnail) continue;
      owners.set(group.thumbnail, group);
      thumbnailObserver.observe(group.thumbnail);
    }
  };

  const svgElement = (tag, attributes) => {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [attribute, value] of Object.entries(attributes)) element.setAttribute(attribute, value);
    return element;
  };

  /* Aim a thumbnail at a frame.

     Two things the reference needs. The width and height have to be given: the
     source carries its size in points, and left to itself it would draw a
     third too large. And a mark is a frame of its own beside the page rather
     than inside it, so each is drawn into the thumbnail where the page put it:
     `data-vit-at` is the corner, in the page's own units, and the frame states
     its own size in its attributes.

     `data-shows` is the frame and its region version. An unchanged target
     returns before querying any SVG descendants; split/merge clones invalidate
     that frame when they are inserted and removed. */
  const pointVersions = [], pointFrames = new Map();
  const invalidatePoint = frame => {
    if (typeof frame !== "number") frame = slides.indexOf(frame);
    if (frame < 0) return;
    pointVersions[frame] = (pointVersions[frame] ?? 0) + 1;
    pointFrames.delete(frame);
  };
  const point = (stand, frame) => {
    if (!stand || !slides[frame]) return;
    /* the picture is the frame's drawing: put in now if its file has come,
       asked for ahead of the rest and drawn when it arrives (arrive) if not */
    if (!frames.put(frame)) return;
    const shows = `${frame}:${pointVersions[frame] ?? 0}`;
    if (stand.dataset.shows === shows) return;
    let drawing = pointFrames.get(frame);
    if (!drawing) {
      const page = slides[frame].querySelector(".vit-page");
      const source = page?.querySelector(":scope > svg");
      if (!source) return;
      source.id ||= `vit-src-${frame}`;
      const marks = [...page.querySelectorAll("[data-vit-at]")];
      const box = source.getAttribute("viewBox");
      const [, , width, height] = box.split(/\s+/).map(Number);
      drawing = { source, box, width, height, regions: marks.flatMap((mark, index) => {
        const svg = mark.querySelector(":scope > svg");
        if (!svg) return [];
        svg.id ||= `${source.id}-m${index}`;
        const [x, y] = mark.dataset.vitAt.split(/\s+/).map(Number);
        return [{ href: `#${svg.id}`, x, y, width: parseFloat(svg.getAttribute("width")), height: parseFloat(svg.getAttribute("height")) }];
      }) };
      pointFrames.set(frame, drawing);
    }
    stand.dataset.shows = shows;
    stand.setAttribute("viewBox", drawing.box);
    stand.replaceChildren(
      svgElement("use", { href: `#${drawing.source.id}`, width: drawing.width, height: drawing.height }),
      ...drawing.regions.map(region => svgElement("use", region)),
    );
  };

  /* Hover preview: temporarily show a frame at a step in its group's
     thumbnail; null restores. The step is the frame's own state, so it is
     moved for the preview and moved back on leave; syncRail shows it. */
  const unpeek = () => {
    if (model.peeked) stepTo(model.peeked.frame, model.peeked.was, true);
    model.peeked = null;
  };
  const peek = (frame, step) => {
    unpeek();
    if (frame != null) { model.peeked = { frame, was: at(frame), at: step }; stepTo(frame, step, true); }
    syncRail();
  };

  /* Which frame a thumbnail shows: the one being previewed, else the current
     frame while we are on that page, otherwise the last frame (resting at its
     last step once staged). Nothing here moves the deck: it points each
     stand-in at a frame and writes what is on, which is all a rail is.

     `scroll` brings the current thumbnail into view: "center" when the
     overview opens, so you can see where you are, and true (nearest) on a
     move, so the rail does not jump. Hovering a dot passes neither: a preview
     must leave the rail where the reader put it. */
  const syncRail = (scroll = false) => {
    if (!rail) return;
    const selected = groups[groupOfFrame[model.current]];
    const preview = model.peeked ? groups[groupOfFrame[model.peeked.frame]] : null;
    const previous = railCurrent, previousPreview = railPeek;
    const changing = railMode !== session.mode;
    railCurrent = selected;
    railPeek = preview;
    railMode = session.mode;
    if (previous !== selected) previous?.thumbnail?.classList.remove("is-here");
    selected.thumbnail?.classList.add("is-here");
    if (session.mode === "present") return;
    if (scroll) selected.thumbnail?.scrollIntoView({ block: scroll === "center" ? "center" : "nearest" });
    // A mode change must have its pictures before its first paint, even if the
    // observer has not delivered an entry yet. Ordinary moves use its set.
    if (changing) primeThumbnails();
    warmThumbnails.clear();
    for (const group of visibleThumbnails) warmThumbnail(group);
    warmThumbnail(selected);
    if (preview) warmThumbnail(preview);
    if (previous) warmThumbnails.add(previous);
    if (previousPreview) warmThumbnails.add(previousPreview);
    const now = positionIndex(model.current, at(model.current));
    for (const group of warmThumbnails) syncThumbnail(group, now);
  };

  /* The dots pair off with the page's positions in order: the nth dot is the
     nth position. A caption too wide for the rail is clipped to an ellipsis and
     left at that: a tooltip would have to repeat the text the browser laid out,
     which only the browser knows. */
  const bindDots = () => {
    for (const group of groups) {
      if (!group.dots) continue;
      group.dots.forEach((dot, dotIndex) => {
        const position = group.positions[dotIndex];
        dot.vitPosition = position;
        /* hovering swaps the thumbnail to that step, so there is no need to open
           the page to see which step is which */
        dot.addEventListener("pointerenter", () => peek(position.frame, position.at));
      });
      group.strip.addEventListener("pointerleave", () => peek(null));
    }
  };

  /* ── modes ────────────────────────────────────────────────────────── */

  /* Which face of a page a mode shows: the page itself in the deck, or the
     picture of it in the rail. */
  const face = (groupIndex, forMode) => {
    if (forMode !== "overview") return groups[groupIndex].element;
    // The transition's target is known synchronously; it must not wait for an
    // observer, including when a dot chose a frame of another page.
    return ensureThumbnail(groupIndex, groupOfFrame[model.want] === groupIndex ? model.want : undefined);
  };
  const dispose = () => {
    thumbnailObserver?.disconnect();
    thumbnailObserver?.takeRecords();
  };
  return { face, unpeek, syncRail, point, mount, dispose, invalidatePoint };
}
