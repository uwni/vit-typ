import { presenter, windowPorts } from "./presenter.js";

/* ── vit · chrome ──────────────────────────────────────────────────
   Everything that floats over the deck: the toolbar, the laser pointer and
   its tracer, the settings panel, the key help, the black screen, the speaker
   view. It is written against `window.vit` and the events the deck fires, and
   against nothing else. The deck does not know this file exists, and a
   document that leaves it out is a deck without chrome rather than a broken
   one.

   What the presenter chooses lives here and in their browser: how fast the
   deck moves, what the laser looks like, how long its tracer lasts, light or
   dark. The document says where each of those starts; the deck itself only
   has a speed.                                                             */

(() => {
  "use strict";

  const root = document.documentElement;
  const prefersLight = matchMedia("(prefers-color-scheme: light)");
  let vit = null, deck = null;

  /* One reader and one writer for everything the presenter chooses. */
  const store = (key, value) => {
    try {
      if (value === undefined) return localStorage.getItem(key);
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch { }
    return value;
  };

  /* Where in a box a pointer is, as two fractions; outside it, nothing. The
     speaker view's preview is a box like any other. */
  const fractionOf = (pointer, element) => {
    const bounds = element.getBoundingClientRect();
    const x = (pointer.clientX - bounds.left) / bounds.width;
    const y = (pointer.clientY - bounds.top) / bounds.height;
    return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
  };

  /* The presenter's own pace, remembered by their browser. The deck divides
     every duration by it and knows nothing else about it. */
  const setSpeed = value => {
    vit.speed = value;
    store("vit-speed", vit.speed);
    tellPace();
    syncSettings();
    flash(`${vit.speed}×`);
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else root.requestFullscreen().catch(() => { });
  };

  /* black screen (b / .): everything in the body is hidden so the audience looks at the presenter; the keys still work */
  let black = false;
  const toggleBlack = () => {
    endStroke();
    black = !black;
    document.body.classList.toggle("vit-black", black);
    refresh();
  };

  /* ── one window's chrome ──────────────────────────────────────────────
     The main window has a set of it and the speaker view another: a toolbar,
     the key table, the settings panel. What they set is shared (the deck, and
     what the presenter has chosen), but what they *show* is each their own, and
     a panel opened from a toolbar belongs on that toolbar's screen rather than
     on the audience's. So there is one record per window and everything that
     refreshes the chrome walks the list; wireChrome() below makes one.

     A control in the panel names what it sets in data-set, and appears in DIALS
     once: how to read it, how to apply it, and how to say it. */
  const chromes = [];
  const chromeIn = windowDocument =>
    chromes.find(windowChrome => windowChrome.document === windowDocument) ?? chromes[0] ?? {};

  const toggleHelp = windowDocument => {
    endStroke();
    const { help } = chromeIn(windowDocument);
    if (help) help.open ? help.close() : help.showModal();
  };

  const DIALS = {
    speed: {
      read: () => vit.speed,
      write: value => setSpeed(+value),
      say: value => `${(+value).toFixed(2).replace(/\.?0+$/, "")}×`,
    },
    trail: {
      read: () => trailDuration,
      write: value => setTrail(+value),
      say: value => trailMode === "keep" ? "∞" : (+value ? `${+value} ms` : "off"),
    },
    "trail-mode": {
      read: () => trailMode,
      write: value => setTrailMode(value),
    },
    ink: {
      read: () => store("vit-ink") ?? laserInk,
      write: value => { store("vit-ink", value); applyLaser(); },
      say: value => String(value).toUpperCase(),
    },
    size: {
      read: () => +(store("vit-size") ?? laserSize),
      write: value => { store("vit-size", +value); applyLaser(); },
      say: value => `${+value} px`,
    },
    theme: {
      read: () => store("vit-theme") ?? deck.dataset.theme,
      write: value => { store("vit-theme", value); applyTheme(); },
    },
  };

  /* the controls show what is in force, whatever changed it: a key, a panel in
     another window, or the deck itself */
  const syncSettings = () => {
    refresh();
    for (const { panel } of chromes) {
      if (!panel?.open) continue;
      for (const control of panel.querySelectorAll("[data-set]")) {
        const dial = DIALS[control.dataset.set];
        if (!dial) continue;
        const value = dial.read();
        if (control.tagName === "INPUT") {
          control.value = value;
          if (control.dataset.set === "trail") control.disabled = trailMode === "keep";
        }
        else for (const button of control.children) {
          button.setAttribute("aria-pressed", String(button.dataset.value === value));
        }
        const readout = panel.querySelector(`[data-out="${control.dataset.set}"]`);
        if (readout && dial.say) readout.textContent = dial.say(value);
      }
      const clear = panel.querySelector('[data-act="clear-strokes"]');
      if (clear) clear.disabled = !(strokePages.get(strokePage)?.length);
    }
  };

  const toggleSettings = windowDocument => {
    endStroke();
    const { panel } = chromeIn(windowDocument);
    if (!panel) return;
    if (panel.open) panel.close();
    else { panel.showModal(); syncSettings(); }
  };

  const resetSettings = () => {
    for (const key of ["vit-speed", "vit-trail", "vit-trail-mode", "vit-ink", "vit-size", "vit-theme"]) store(key, null);
    setSpeed(1);
    setTrail(laserTrail);
    setTrailMode("fade");
    applyLaser();
    applyTheme();
    syncSettings();
  };

  /* ── toolbar ─────────────────────────────────────────────────────────
     A name of its own keeps a page transition from carrying it along: it is
     captured as its own group and that group is told not to animate, so it
     stays put and in sight while the page moves under it. There are two: the
     main window's, which auto-hides, and the speaker view's, which does not.
     Each button names what it does in data-act, and syncTools() refreshes them
     together. */

  /* A download link with no address wants the .pdf beside this page: this
     page's own address is the one thing about the link only the browser knows.
     The name ends where a query or a fragment starts, and a deck opened at
     #12.3 is the ordinary case. A deck is a directory with its page in
     index.html, which a server also gives at the directory's own address. */
  const pdfLink = () => {
    const page = /^[^?#]*/.exec(location.href)[0].replace(/\/$/, "/index.html");
    const match = /^(.*)\.x?html?$/i.exec(page);
    return match ? `${match[1]}.pdf` : "";
  };

  /* A button with two faces shows one of them, and wears its words: what it
     does now, or what it will. Both faces are in the document. */
  const showFace = (button, faceName) => {
    for (const icon of button.querySelectorAll("[data-icon]")) icon.hidden = icon.dataset.icon !== faceName;
    const shown = button.querySelector(`[data-icon="${faceName}"]`);
    if (!shown) return;
    button.title = shown.dataset.title;
    button.setAttribute("aria-label", shown.dataset.title);
  };

  // The controller and the stage use the same pairing and QR code. Loading
  // it on demand keeps it out of the initial page and both speaker previews.
  let showRemote;
  const openRemote = () => {
    const button = bar?.querySelector('[data-act="remote"]');
    if (!button || button.disabled || black || document.querySelector("dialog[open]")) return;
    if (window.vitRemote) {
      showRemote ??= window.vitRemote.pairing(vit, button);
      showRemote();
      return;
    }
    button.disabled = true;
    const script = document.createElement("script");
    script.src = "controller/app.js";
    script.onload = script.onerror = () => {
      button.disabled = false;
      if (window.vitRemote?.pairing) return openRemote();
      script.remove();
      window.alert("Remote unavailable. Check that controller/app.js is beside the deck, then try again.");
    };
    document.head.append(script);
  };

  /* Everything of the chrome that this window has, wired and remembered. A
     window that has none of it (a preview inside the speaker view) gets a
     record of nothing, and the loops that walk the list skip it. */
  const wireChrome = windowDocument => {
    const windowChrome = {
      document: windowDocument,
      bar: windowDocument.querySelector(".vit-bar"),
      help: windowDocument.querySelector(".vit-help"),
      panel: windowDocument.querySelector(".vit-settings"),
    };
    chromes.push(windowChrome);
    windowDocument.addEventListener("pointerdown", event => {
      if (event.isPrimary !== false) inkClicks.delete(windowDocument);
    }, true);
    windowDocument.addEventListener("click", guardInkClick, true);
    for (const type of ["click", "wheel"]) windowDocument.addEventListener(type, guardPointer, true);

    if (windowChrome.bar) {
      windowChrome.count = windowChrome.bar.querySelector(".vit-count");
      const acts = {
        desk: () => { vit.mode = vit.mode === "desk" ? "present" : "desk"; },
        overview: () => { vit.mode = vit.mode === "overview" ? "present" : "overview"; },
        laser: toggleLaser,
        speaker: openSpeaker,
        remote: openRemote,
        settings: () => toggleSettings(windowDocument),
        "clear-strokes": clearStrokes,
        full: toggleFullscreen,
      };
      for (const [act, run] of Object.entries(acts)) {
        const button = windowChrome.bar.querySelector(`[data-act="${act}"]`);
        if (!button) continue;
        windowChrome[act] = button;
        button.addEventListener("click", event => { event.stopPropagation(); run(); });
      }
      const download = windowChrome.bar.querySelector(".vit-dl");
      if (download) {
        if (!download.getAttribute("href")) {
          const href = pdfLink();
          if (href) download.href = href;
          else download.remove();             // no name to build one from
        }
        download.addEventListener("click", event => event.stopPropagation());
      }
    }

    windowChrome.help?.addEventListener("click", () => windowChrome.help.close());
    windowChrome.panel?.addEventListener("input", event => {
      const dial = DIALS[event.target.dataset.set];
      if (dial) { dial.write(event.target.value); syncSettings(); }
    });
    windowChrome.panel?.addEventListener("click", event => {
      if (event.target === windowChrome.panel) { windowChrome.panel.close(); return; }   // the backdrop
      if (event.target.closest('[data-act="clear-strokes"]')) { clearStrokes(); return; }
      const segment = event.target.closest(".vit-seg [data-value]");
      if (segment) {
        DIALS[segment.parentNode.dataset.set].write(segment.dataset.value);
        syncSettings();
        return;
      }
      if (event.target.closest('[data-act="reset"]')) resetSettings();
    });
    return windowChrome;
  };

  /* ── when the toolbar is out ──────────────────────────────────────────
     CSS owns the rule (deck.css); what it cannot see is the pointer, since a
     hidden toolbar is not hit-testable and what the pointer arrives on is
     `.vit-reach`, the patch of page beneath it. So one class carries the
     browser's answer. While the deck moves nothing is hit-tested, so there is
     no new answer and the last one stands. */
  let bar = null;

  const reached = event => {
    if (vit.moving) return;
    bar?.classList.toggle("is-reached",
      event.type === "pointerover" && !!event.target.closest?.(".vit-reach, .vit-bar"));
  };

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
  const FRAME = 16;
  let segments = [], points = [], trailDuration = 0, trailRequest = 0;

  /* Kept ink is page content for this session. Coordinates are fractions of
     the stage, so resizing never walks the saved points. Only the current
     chunk is appended to on input; idle ink schedules no work. */
  const svgNamespace = "http://www.w3.org/2000/svg", STROKE_POINTS = 128;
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
  // A hover or focus change on the Mac must not lift a paired pen.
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
        : !!speakerParts && !speaker.closed && !!fractionOf(event, speakerParts.now);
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
    keepStroke(fraction, identity);
  };
  const endPointerStroke = (event, source) => {
    if (inkGesture === inkIdentity(event, source)) endStroke();
  };
  const pageOf = index => vit.label(index, 0).split(".")[0];
  const positionStrokes = (svg, bounds) => {
    if (!svg || !bounds) return;
    Object.assign(svg.style, { left: `${bounds.left}px`, top: `${bounds.top}px`,
      width: `${bounds.width}px`, height: `${bounds.height}px` });
  };
  const fitStrokes = () => {
    strokeBounds = deck.getBoundingClientRect();
    positionStrokes(strokes, strokeBounds);
    if (speakerParts && !speaker.closed) {
      const frame = speakerParts.now, bounds = frame.getBoundingClientRect();
      speakerParts.strokeBounds = { left: bounds.left + frame.clientLeft, top: bounds.top + frame.clientTop,
        width: frame.clientWidth, height: frame.clientHeight };
      positionStrokes(speakerParts.strokes, speakerParts.strokeBounds);
      positionStrokes(speakerParts.inkHit, speakerParts.strokeBounds);
    }
  };
  const copyStrokes = () => {
    strokeCopies.clear();
    if (!speakerParts || speaker.closed) return;
    speakerParts.strokes.replaceChildren(...(strokePages.get(strokePage) ?? []).map(line => {
      const copy = speaker.document.importNode(line, true);
      strokeCopies.set(line, copy);
      return copy;
    }));
    speakerParts.strokes.classList.toggle("has-ink", !!strokePages.get(strokePage)?.length && vit.mode === "present");
  };
  const showStrokes = (index = vit.moving && strokeTarget >= 0 ? strokeTarget : vit.index) => {
    if (!strokes) return;
    const page = pageOf(index), changing = page !== strokePage;
    if (changing) {
      endStroke();
      strokePage = page;
      inkChanged();
      strokes.replaceChildren(...(strokePages.get(page) ?? []));
      copyStrokes();
    }
    strokes.classList.toggle("has-ink", !!strokePages.get(page)?.length);
    if (strokeMode !== vit.mode) {
      endStroke();
      strokeMode = vit.mode;
      fitStrokes();
    }
    if (speakerParts && !speaker.closed)
      speakerParts.strokes.classList.toggle("has-ink", !!strokePages.get(page)?.length && vit.mode === "present");
    if (speakerParts && !speaker.closed)
      speakerParts.inkHit.classList.toggle("is-on", vit.mode === "present");
  };
  const clearStrokes = () => {
    endStroke();
    strokePages.delete(strokePage);
    inkChanged();
    strokes?.replaceChildren();
    strokes?.classList.remove("has-ink");
    copyStrokes();
    syncSettings();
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
  const addVertex = (line, fraction) => {
    const point = line.ownerSVGElement.createSVGPoint();
    point.x = fraction.x * 1000; point.y = fraction.y * 1000;
    line.points.appendItem(point);
  };
  const newStrokeChunk = fraction => {
    const line = document.createElementNS(svgNamespace, "polyline");
    line.setAttribute("stroke", laserColor);
    line.setAttribute("stroke-width", String(laserPixels * .22));
    line.setAttribute("vector-effect", "non-scaling-stroke");
    const lines = strokePages.get(strokePage) ?? [];
    if (!lines.length) strokePages.set(strokePage, lines);
    lines.push(line); strokes.appendChild(line);
    addVertex(line, fraction);
    if (speakerParts && !speaker.closed) {
      const copy = speaker.document.importNode(line, true);
      speakerParts.strokes.appendChild(copy); strokeCopies.set(line, copy);
      speakerParts.strokes.classList.add("has-ink");
    }
    strokes.classList.add("has-ink");
    return line;
  };
  const keepStroke = (fraction, identity) => {
    if (!strokes || !fraction) { endStroke(); return; }
    if (stroke?.identity !== identity) stroke = { identity, line: newStrokeChunk(fraction), last: fraction };
    else if (stroke.last.x === fraction.x && stroke.last.y === fraction.y) return;
    if (stroke.line.points.numberOfItems >= STROKE_POINTS) stroke.line = newStrokeChunk(stroke.last);
    addVertex(stroke.line, fraction);
    const copy = strokeCopies.get(stroke.line);
    if (copy) addVertex(copy, fraction);
    stroke.last = fraction;
  };
  const mayPoint = windowDocument => {
    const { help, panel } = chromeIn(windowDocument);
    return !black && !help?.open && !panel?.open;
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
    if (!points.length && !trailRequest) return;
    if (trailRequest) cancelAnimationFrame(trailRequest);
    trailRequest = 0;
    points.length = 0;
    for (const segment of segments) segment.removeAttribute("d");
  };

  /* Newest segment first, so the piece at the dot is always segments[0] and the
     tail runs off the end of what there is. Keeps drawing after the pointer
     stops, until the last point has aged out. */
  const drawTrail = () => {
    trailRequest = 0;
    const now = performance.now();
    while (points.length && now - points[0].time > trailDuration) points.shift();
    for (let index = 0; index < segments.length; index++) {
      const newer = points[points.length - 1 - index], older = points[points.length - 2 - index];
      if (!older || !newer) { segments[index].removeAttribute("d"); continue; }
      const left = 1 - (now - older.time) / trailDuration;   // 1 at the dot, 0 at the tail
      segments[index].setAttribute("d", `M${older.x} ${older.y}L${newer.x} ${newer.y}`);
      /* The tracer is the dot's own streak, so it is drawn to the dot's size,
         and it thins to nothing at the tail. That, and the oldest point
         dropping off, is the whole fade. */
      segments[index].setAttribute("stroke-width", (laserPixels * 0.22 * left * left).toFixed(2));
    }
    if (points.length) trailRequest = requestAnimationFrame(drawTrail);
  };

  const trail = (x, y) => {
    if (!trailDuration || !segments.length) return;
    const now = performance.now(), last = points[points.length - 1];
    if (last && now - last.time < FRAME) { last.x = x; last.y = y; }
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
  let pointOwner = null;
  const stopPoint = () => {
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

  const syncTools = () => {
    refresh();
    const text = `${vit.label()} / ${vit.pages}${vit.speed === 1 ? "" : ` · ${vit.speed}×`}`;   // a multiplier survives reloads: keep it in sight
    const fullscreen = !!document.fullscreenElement;
    for (const windowChrome of chromes) {
      if (!windowChrome.bar) continue;
      windowChrome.document.body.classList.toggle("vit-lasing", lasing);   // the speaker window's cursor follows too
      windowChrome.document.body.classList.toggle("vit-keeping", trailMode === "keep");
      windowChrome.count.textContent = text;
      /* a toolbar is what it carries: the speaker view's has no say in what the
         audience is shown, so it has none of those buttons to refresh */
      if (windowChrome.desk) showFace(windowChrome.desk, vit.mode === "desk" ? "play" : "desk");
      windowChrome.overview?.setAttribute("aria-pressed", String(vit.mode === "overview"));
      windowChrome.laser?.setAttribute("aria-pressed", String(lasing));
      if (windowChrome.full) showFace(windowChrome.full, fullscreen ? "unfull" : "full");
    }
  };

  /* flash something (the speed multiplier, say) where the counter is; syncTools writes the page number back after 900ms */
  let flashTimer = null;
  const flash = text => {
    for (const windowChrome of chromes) if (windowChrome.count) windowChrome.count.textContent = text;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(syncTools, 900);
  };

  /* Chrome theme: deck(theme:) fixes it, auto follows the system. Only the
     verdict lands on <html data-theme>; every colour is a token in deck.css,
     and the speaker window copies the same tokens. */
  let speaker = null, speakerParts = null;

  let began = 0;
  const onStage = () => { if (!began && vit.mode === "present") began = Date.now(); };
  const applyTheme = () => {
    const theme = store("vit-theme") ?? deck.dataset.theme;
    root.dataset.theme = theme === "auto" ? (prefersLight.matches ? "light" : "dark") : theme;
    if (speaker && !speaker.closed) speaker.document.documentElement.dataset.theme = root.dataset.theme;
  };
  const initializeTheme = () => {
    prefersLight.addEventListener("change", applyTheme);
    applyTheme();
  };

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
  const initializeSplit = () => {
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

  /* ── speaker view ────────────────────────────────────────────────────
     A separate window for another screen. "Current" and "next" are two iframes
     loading this very HTML, positioned by #hash, so there is no second renderer
     and the real transitions play there too. The window is about:blank and
     same-origin, so its own DOM is built directly; the iframes are never
     touched, only their src changes. Sync is the vit:move-here events. */

  /* The stage owns navigation, time and ink. A second window and a paired
     device both exchange typed messages through send/receive. Only the
     local speaker gets HTML notes, live frames and direct copies of strokes. */
  const clients = new Set();
  const refresh = () => { for (const client of clients) client.sync(); };
  const inkChanged = () => { for (const client of clients) client.ink(); };

  const connect = (port, { live = false } = {}) => {
    let last = "", page = "", sent = 0;
    const identity = { live };
    const ink = () => {
      if (live) return;
      const lines = strokePages.get(strokePage) ?? [];
      if (page !== strokePage || sent > lines.length || !lines.length) {
        page = strokePage;
        sent = 0;
        port.send({ type: "clear" });
      }
      for (; sent < lines.length; sent++) {
        const line = lines[sent];
        port.send({ type: "line", points: line.getAttribute("points"),
          color: line.getAttribute("stroke"), width: +line.getAttribute("stroke-width") });
      }
    };
    const sync = () => {
      const label = vit.label();
      const key = [label, vit.mode, vit.speed, black, began, laserColor, laserPixels, lasing, trailMode].join("/");
      if (last === key) return;
      last = key;
      const next = vit.after();
      const note = document.createElement("template");
      if (!live) {
        note.innerHTML = vit.note();
        for (const el of note.content.querySelectorAll("p,li,br")) el.after("\n");
      }
      port.send({
        type: "state", label, pages: vit.pages, title: vit.title(), mode: vit.mode,
        index: vit.index, step: vit.step, after: next, progress: vit.progress(),
        notes: note.content.textContent.trim(), first: vit.index === 0 && vit.step === 0,
        next: next ? vit.label(next.index, next.step) : null, speed: vit.speed, black,
        elapsed: began ? Date.now() - began : null, color: laserColor, width: laserPixels * .22,
        drawing: lasing && trailMode === "keep",
      });
      if (page !== strokePage) ink();
    };
    const release = () => {
      if (stroke?.identity === identity) endStroke();
      if (pointOwner === identity) stopPoint();
    };
    const receive = message => {
      if (!message || typeof message !== "object") return;
      const { type, value, x, y } = message;
      if (type === "ping" && Number.isFinite(value)) { port.send({ type: "pong", value }); return; }
      if (type === "release") {
        release();
        if (Number.isInteger(value)) port.send({ type: "finished", value });
        return;
      }
      if (type === "timer") { began = Date.now(); refresh(); return; }
      if (document.querySelector("dialog[open]")) return;
      if (type === "blank") { toggleBlack(); return; }
      if (black) return;
      switch (type) {
        case "next": vit.next(); break;
        case "prev": vit.prev(); break;
        case "tap": if (Number.isFinite(x)) vit.tap(x); break;
        case "wheel": if (Number.isFinite(value)) vit.wheel(value, message.unit); break;
        case "mode": vit.mode = value; break;
        case "page":
          if (Number.isInteger(value) && value > 0 && value <= vit.pages) {
            let frame = 0;
            while (frame < vit.total && Number(vit.label(frame, 0).split(".")[0]) !== value) frame++;
            if (frame < vit.total) vit.go(frame, 0);
          }
          break;
        case "speed": if (Number.isFinite(value) && value >= .25 && value <= 4) setSpeed(value); break;
        case "clear": if (!message.label || message.label === vit.label()) clearStrokes(); break;
        case "draw":
          if (live) {
            const draw = !(lasing && trailMode === "keep");
            if (draw) { store("vit-trail-mode", "keep"); setTrailMode("keep"); }
            if (lasing !== draw) toggleLaser();
          }
          break;
        case "point": case "down": case "move": {
          if (vit.mode !== "present" || message.label !== vit.label() || !Number.isFinite(x)
              || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) return;
          if (type === "point") {
            const bounds = strokeBounds ?? deck.getBoundingClientRect();
            if (pointOwner !== identity) {
              clearTrail();
              pointOwner = identity;
              document.body.classList.add("vit-pointing");
            }
            dot(bounds.left + x * bounds.width, bounds.top + y * bounds.height);
            return;
          }
          if (type === "down") endStroke();
          else if (stroke?.identity !== identity) return;
          keepStroke({ x, y }, identity);
          break;
        }
      }
    };
    const client = { sync, ink };
    clients.add(client);
    port.receive(receive);
    sync();
    return () => { clients.delete(client); port.receive(null); release(); };
  };
  const openSpeaker = () => {
    if (speaker && !speaker.closed) { speaker.focus(); return; }
    speaker = open("", "vit-speaker", "popup,width=1040,height=640");
    if (!speaker) { console.warn("[vit] the speaker view was blocked by the browser; allow pop-ups for this page."); return; }

    /* Keep the deck's size, easing, toolbar and theme in the popup. */
    const speakerDocument = speaker.document;
    speakerDocument.head.innerHTML = `<style>${document.getElementById("vit-style").textContent}</style>`;
    speakerDocument.documentElement.className = "vit-speaker";
    speakerDocument.documentElement.dataset.theme = root.dataset.theme;
    speakerDocument.title = `Speaker view · ${document.title}`;
    const template = speakerDocument.importNode(document.querySelector("template.vit-speaker-body").content, true);
    for (const dialog of document.querySelectorAll(".vit-help, .vit-settings")) {
      const copy = speakerDocument.body.appendChild(speakerDocument.importNode(dialog, true));
      copy.removeAttribute("open");
    }
    const [stagePort, speakerPort] = windowPorts(speaker);
    const rootView = speakerDocument.body.appendChild(speakerDocument.createElement("div"));
    const dispose = presenter(rootView, speakerPort, state => {
      if (state.type === "state") rootView.querySelector("#pen").setAttribute("aria-pressed", String(state.drawing));
    });
    rootView.querySelector(".brand span").textContent = "speaker";
    rootView.querySelector("#end").remove();
    rootView.querySelector(".tools").append(template.querySelector(".vit-bar"));
    rootView.querySelector("#current").append(template.querySelector('[name="vit-mirror"]'));
    rootView.querySelector("#following").append(template.querySelector('[name="vit-mirror-ahead"]'));
    rootView.querySelector("#pen").onclick = () => speakerPort.send({ type: "draw" });
    const disconnect = connect(stagePort, { live: true });
    speakerParts = {
      note: rootView.querySelector(".vit-notes"),
      now: speakerDocument.querySelector("main iframe"), next: speakerDocument.querySelector("aside iframe"),
      strokes: speakerDocument.createElementNS(svgNamespace, "svg"), strokeBounds: null,
      inkHit: speakerDocument.createElement("div"),
    };
    speakerParts.strokes.classList.add("vit-strokes");
    speakerParts.strokes.setAttribute("aria-hidden", "true");
    speakerParts.strokes.setAttribute("viewBox", "0 0 1000 1000");
    speakerParts.strokes.setAttribute("preserveAspectRatio", "none");
    speakerDocument.body.appendChild(speakerParts.strokes);
    speakerParts.inkHit.className = "vit-ink-hit";
    speakerParts.inkHit.setAttribute("aria-hidden", "true");
    speakerDocument.body.appendChild(speakerParts.inkHit);
    copyStrokes(); fitStrokes();
    speakerParts.inkHit.classList.toggle("is-on", vit.mode === "present");
    new speaker.ResizeObserver(fitStrokes).observe(speakerParts.now);
    speaker.addEventListener("resize", fitStrokes);
    speakerDocument.addEventListener("scroll", fitStrokes, true);
    for (const frame of [speakerParts.now, speakerParts.next]) frame.addEventListener("load", tellPace);
    // Only the two live local previews may ask for the selected SVG files.
    // The phone receives thumbnails through the separate presenter port.
    const sendFiles = async event => {
      if (event.data?.vit !== "files" || !event.ports[0]) return;
      if (![speakerParts.now, speakerParts.next].some(frame => frame.contentWindow === event.source)) return;
      event.ports[0].postMessage(await vitFrames.local);
      event.ports[0].close();
    };
    if (vitFrames.local) window.addEventListener("message", sendFiles);

    /* The speaker's tools stay in the header. */
    const speakerChrome = wireChrome(speakerDocument);
    speaker.addEventListener("pagehide", () => {
      window.removeEventListener("message", sendFiles);
      disconnect(); dispose();
      chromes.splice(chromes.indexOf(speakerChrome), 1);
      strokeCopies.clear();
    });

    /* A key pressed here is a key pressed at the deck, so this window doubles
       as a remote. The exception is the chrome's own keys, which act on the
       window they were pressed in: the help and the settings belong where the
       presenter is looking, not on the audience's screen. */
    speakerDocument.addEventListener("keydown", guard, true);
    speakerDocument.addEventListener("keydown", event => {
      if (event.metaKey || event.ctrlKey || event.altKey || typing(event.target) || KEYS[event.key]) return;
      event.preventDefault();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: event.key, cancelable: true }));
    });
    speakerDocument.addEventListener("keydown", onKey);

    /* The "current" preview stands in for the main deck: clicking it is
       clicking the deck (same fractionOf/tap), and moving over it with the laser on
       points on the main window. That window has no mouse whose cursor could
       change, so it gets the DOM dot; coordinates map preview box → main deck
       box proportionally. */
    speakerDocument.addEventListener("click", event => {
      /* a link in the notes to an element of the deck takes the deck there */
      if (vit.follow(event.target.closest("a[href]"))) { event.preventDefault(); return; }
      if (!mayPoint(speakerDocument) || event.target.closest("a, button")) return;
      if (lasing && event.pointerType !== "mouse") return;
      const fraction = fractionOf(event, speakerParts.now);
      if (fraction) speakerPort.send({ type: "tap", x: fraction.x });
    });
    speakerDocument.addEventListener("wheel", event => {
      if (mayPoint(speakerDocument) && !event.ctrlKey && fractionOf(event, speakerParts.now)) speakerPort.send({ type: "wheel", value: event.deltaY, unit: event.deltaMode });
    }, { passive: true });
    let pen = null;
    const lift = () => { pen = null; speakerPort.send({ type: "release" }); };
    const pointFromSpeaker = event => {
      if (event.isPrimary === false) return;
      if (!lasing || vit.mode !== "present" || !mayPoint(speakerDocument) || overControl(event)) {
        lift(); return;
      }
      const point = fractionOf(event, speakerParts.now);
      if (!point) { lift(); return; }
      const send = type => speakerPort.send({ type, label: vit.label(), ...point });
      send("point");
      if (trailMode !== "keep") return;
      if (event.type === "pointerdown" && event.button === 0 && (event.buttons & 1)) {
        pen = event.pointerId;
        inkClicks.set(speakerDocument, { pointerId: pen, pointerType: event.pointerType });
        event.preventDefault();
        send("down");
      } else if (event.pointerId === pen) {
        if (event.buttons & 1) send("move"); else lift();
      }
    };
    for (const type of ["pointermove", "pointerdown"]) speakerDocument.addEventListener(type, pointFromSpeaker);
    for (const type of ["pointerup", "pointercancel"]) speakerDocument.addEventListener(type, event => {
      if (pen == null || pen === event.pointerId) lift();
    });
    speaker.addEventListener("blur", lift);
    speakerDocument.documentElement.addEventListener("pointerleave", lift);

    syncSpeaker();
    syncTools();
    /* The audience's screen wants nothing on it, and still believes the
       pointer is on its toolbar. */
    bar?.classList.remove("is-reached");
  };

  /* Only the src changes: a navigation that differs from the current URL by
     the fragment alone does not reload, the deck inside gets hashchange and
     follows. */
  const show = (frame, hash) => {
    const url = new URL(location.href);
    url.hash = hash;
    if (frame.getAttribute("src") !== url.href) frame.src = url.href;
  };

  /* The "next" preview shows what the audience will see next: still within
     this page (next frame, or next step of an element animation) it is the
     next step; only past the page is it the next page. */
  /* Their src changes by fragment alone after the first, which is no reload,
     so `load` is the once each preview is ready to listen. */
  const tellPace = () => {
    if (!speakerParts || speaker.closed) return;
    for (const frame of [speakerParts.now, speakerParts.next]) {
      frame.contentWindow?.postMessage({ vit: "speed", speed: vit.speed }, "*");
    }
  };

  const syncSpeaker = position => {
    if (!speakerParts || speaker.closed) return;
    const index = position?.index, step = position?.step;
    const upcoming = vit.after(index, step);
    speakerParts.note.innerHTML = vit.note(index);
    show(speakerParts.now, vit.label(index, step));
    speakerParts.next.hidden = !upcoming;
    if (upcoming) show(speakerParts.next, vit.label(upcoming.index, upcoming.step));
  };

  const initializeSpeaker = () => {
    /* `begin` is where the deck is going, said before it captures: aimed at
       then, the mirror starts alongside the audience rather than behind them.
       `ready` is where it is, and corrects the aim when a move was overtaken. */
    deck.addEventListener("vit:move-begin", event => syncSpeaker(event.detail));
    deck.addEventListener("vit:move-here", () => syncSpeaker());
    /* close it when the main window goes, so no window is left out of sync */
    addEventListener("pagehide", () => { if (speaker && !speaker.closed) speaker.close(); });
  };

  /* ── the page's notes, beside it at the desk ─────────────────────────
     Read off the deck; the layout carries them and never shows them. */
  let notes = null;
  const syncNotes = () => { if (notes) notes.innerHTML = vit.note(); };

  /* ── keys ─────────────────────────────────────────────────────────────
     The chrome's own, and the modal guard. A black screen and an open dialog
     are modal: only their own keys act, and the deck must not hear the rest.
     Keys are caught on the way down, so it does not matter who bound a listener
     first. */
  const KEYS = {
    f: toggleFullscreen,
    l: toggleLaser,
    c: clearStrokes,
    s: openSpeaker,
    r: openRemote,
    R: openRemote,
    b: toggleBlack,
    ".": toggleBlack,
    "?": windowDocument => toggleHelp(windowDocument),
    ",": windowDocument => toggleSettings(windowDocument),
    "-": () => setSpeed(vit.speed / 1.25),
    "=": () => setSpeed(vit.speed * 1.25),
    "+": () => setSpeed(vit.speed * 1.25),
    0: () => setSpeed(1),
  };

  const typing = target =>
    target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

  /* A captured page receives pointer events at the document root. Its modal
     chrome still owns those events; ordinary dialog controls keep bubbling. */
  const guardPointer = event => {
    const windowDocument = event.currentTarget;
    const { help, panel } = chromeIn(windowDocument);
    const atRoot = event.target === windowDocument.documentElement || event.target === windowDocument.body;
    if ((black && !event.target.closest?.("#blank")) || (atRoot && (help?.open || panel?.open))) event.stopPropagation();
  };

  const guard = event => {
    if (event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return;
    const windowDocument = event.currentTarget, { help, panel, bar: their } = chromeIn(windowDocument);
    /* A button with the keyboard on it is being used, and the keys it acts on
       are its own: the deck must not take them. Propagation stops, so the deck
       never hears them; the default is left alone, so the button is pressed. */
    if ((their?.querySelector(":focus-visible") || event.target.closest?.(".vit-presenter button:focus-visible"))
      && (event.key === "Enter" || event.key === " ")) {
      event.stopPropagation();
      return;
    }
    const own = black
      ? { b: toggleBlack, ".": toggleBlack, Escape: toggleBlack }
      : help?.open
        ? { "?": () => toggleHelp(windowDocument) }        // Escape is the dialog's own
        : panel?.open
          ? { ",": () => toggleSettings(windowDocument) }
          : null;
    if (!own) return;
    event.stopPropagation();
    if (own[event.key]) { event.preventDefault(); own[event.key](); }
  };

  const onKey = event => {
    if (event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return;
    const run = KEYS[event.key];
    if (run === openRemote && event.repeat) return;
    if (run) { event.preventDefault(); run(event.currentTarget); }
  };

  /* ── start ────────────────────────────────────────────────────────────
     The deck says when it is live. Either preview inside the speaker view is
     driven by the window that opened it, so it skips all of this. */

  const start = () => {
    vit = window.vit;
    deck = vit.deck;
    if (window.name.startsWith("vit-mirror")) {
      for (const element of document.querySelectorAll(".vit-bar, body > .vit-notes, .vit-help, .vit-settings, .vit-laser, .vit-trail, .vit-strokes, template.vit-speaker-body")) element.remove();
      /* A preview shows what the audience is shown, so it needs the pace the
         presenter set, since speed divides a transition and a drawing alike.
         The pace is sent to it rather than looked up: over file:// every other window is another
         origin. Its maker is the deck's window, not the one it sits in, and
         the speaker view holds no script, so the sender to trust is
         `parent.opener`, readable across origins when nothing else there is.
         Nothing else the presenter chooses reaches a preview. */
      let maker = null;
      try { maker = parent.opener; } catch { }
      addEventListener("message", event => {
        if (event.source === maker && event.data?.vit === "speed") vit.speed = event.data.speed;
      });
      return;
    }
    notes = document.querySelector("body > .vit-notes");
    if (document.getElementById("vit-archive")) {
      // The optional single-file export omits the handout.
      document.querySelector(".vit-bar .vit-dl")?.remove();
      document.querySelector(".vit-speaker-body")?.content.querySelector(".vit-dl")?.remove();
    }
    document.addEventListener("fullscreenchange", syncTools);
    bar = wireChrome(document).bar;
    /* every arrival anywhere, and the one departure that is real */
    for (const eventType of ["pointerover", "pointerleave"]) {
      document.documentElement.addEventListener(eventType, reached);
    }
    findLaser();
    findLaserLook();
    findTrail();
    initializeStrokes();
    initializeTheme();
    initializeSplit();
    initializeSpeaker();
    vit.connect = connect;
    document.addEventListener("keydown", guard, true);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointermove", route);
    document.addEventListener("pointerdown", route);
    document.addEventListener("pointerup", () => { if (!pointOwner && touching) laser.classList.remove("is-on"); });
    document.addEventListener("pointercancel", () => { if (!pointOwner) laser.classList.remove("is-on"); });
    /* the deck draws itself and says so; everything here is drawn from that */
    deck.addEventListener("vit:drawn", () => {
      onStage();
      showStrokes();
      syncTools();
      syncNotes();
      drawLaser();
    });
    onStage();   // a deck already on stage when the chrome wires up
    const kept = parseFloat(store("vit-speed"));
    if (kept) vit.speed = kept;
    syncTools();
    syncNotes();
  };

  if (window.vit) start();
  else document.addEventListener("vit:ready", start, { once: true });
})();
