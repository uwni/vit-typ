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
    black = !black;
    document.body.classList.toggle("vit-black", black);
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
      say: value => (+value ? `${+value} ms` : "off"),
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
    for (const { panel } of chromes) {
      if (!panel?.open) continue;
      for (const control of panel.querySelectorAll("[data-set]")) {
        const dial = DIALS[control.dataset.set];
        if (!dial) continue;
        const value = dial.read();
        if (control.tagName === "INPUT") control.value = value;
        else for (const button of control.children) {
          button.setAttribute("aria-pressed", String(button.dataset.value === value));
        }
        const readout = panel.querySelector(`[data-out="${control.dataset.set}"]`);
        if (readout && dial.say) readout.textContent = dial.say(value);
      }
    }
  };

  const toggleSettings = windowDocument => {
    const { panel } = chromeIn(windowDocument);
    if (!panel) return;
    if (panel.open) panel.close();
    else { panel.showModal(); syncSettings(); }
  };

  const resetSettings = () => {
    for (const key of ["vit-speed", "vit-trail", "vit-ink", "vit-size", "vit-theme"]) store(key, null);
    setSpeed(1);
    setTrail(laserTrail);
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
     #12.3 is the ordinary case. */
  const pdfLink = () => {
    const match = /^([^?#]*)\.x?html?(?=[?#]|$)/i.exec(location.href);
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

    if (windowChrome.bar) {
      windowChrome.count = windowChrome.bar.querySelector(".vit-count");
      const acts = {
        desk: () => { vit.mode = vit.mode === "desk" ? "present" : "desk"; },
        overview: () => { vit.mode = vit.mode === "overview" ? "present" : "overview"; },
        laser: toggleLaser,
        speaker: openSpeaker,
        settings: () => toggleSettings(windowDocument),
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
    trail(x, y);
  };

  /* ── the tracer ──────────────────────────────────────────────────────
     Where the pointer has just been, a segment at a time. It can be no longer
     than the document left room for (the ceiling below), and it takes at most
     one point a frame, or a 1000 Hz mouse would spend the whole tracer inside a
     few milliseconds. */
  const FRAME = 16;
  let segments = [], points = [], trailDuration = 0, trailRequest = 0;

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
  const drawLaser = () => {
    if (!laser) return;
    const live = lasing && vit.mode === "present";
    document.body.classList.toggle("vit-lasing", lasing);
    document.body.classList.toggle("vit-nomouse", touching);
    /* the mouse is given the cursor image, in deck.css; the dot is for a pointer
       that has no cursor to restyle, and only while it has somewhere to be */
    if (!(live && touching)) laser.classList.remove("is-on");
    if (!live) clearTrail();
  };

  /* Which pointer is in use, and where it is. Both are the event's own, and both
     survive a transition. A transition takes away a pointer's *target*, not
     its position. */
  const route = event => {
    touching = !(event.pointerType === "mouse" || event.pointerType === "");
    drawLaser();
    if (!lasing || vit.mode !== "present") return;
    if (touching) dot(event.clientX, event.clientY);
    else trail(event.clientX, event.clientY);
  };

  const toggleLaser = () => {
    lasing = !lasing;
    vit.hold(lasing);   // while it is out, a press on the page points rather than turns
    drawLaser();
    syncTools();
  };

  const syncTools = () => {
    const text = `${vit.label()} / ${vit.pages}${vit.speed === 1 ? "" : ` · ${vit.speed}×`}`;   // a multiplier survives reloads: keep it in sight
    const fullscreen = !!document.fullscreenElement;
    for (const windowChrome of chromes) {
      if (!windowChrome.bar) continue;
      windowChrome.document.body.classList.toggle("vit-lasing", lasing);   // the speaker window's cursor follows too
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

  const tick = () => {
    const elapsed = began ? Math.round((Date.now() - began) / 1000) : 0;
    const hours = Math.floor(elapsed / 3600);
    const minutes = Math.floor((elapsed % 3600) / 60), seconds = elapsed % 60;
    speakerParts.clock.textContent =
      `${hours ? `${hours}:` : ""}${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  };

  const openSpeaker = () => {
    if (speaker && !speaker.closed) { speaker.focus(); return; }
    speaker = open("", "vit-speaker", "popup,width=1040,height=640");
    if (!speaker) { console.warn("[vit] the speaker view was blocked by the browser; allow pop-ups for this page."); return; }

    /* the same stylesheet as this document's, as it is (its speaker rules are under .vit-speaker, the layout's size, background and easing open it), the same theme */
    const speakerDocument = speaker.document;
    speakerDocument.head.innerHTML = `<style>${document.getElementById("vit-style").textContent}</style>`;
    speakerDocument.documentElement.className = "vit-speaker";
    speakerDocument.documentElement.dataset.theme = root.dataset.theme;
    speakerDocument.title = `Speaker view · ${document.title}`;
    /* the window's whole body, its toolbar included, and the same two dialogs:
       the elements themselves, cloned, so there is no second copy of the markup
       to keep in step */
    speakerDocument.body.appendChild(
      speakerDocument.importNode(document.querySelector("template.vit-speaker-body").content, true));
    for (const dialog of document.querySelectorAll(".vit-help, .vit-settings")) {
      const copy = speakerDocument.body.appendChild(speakerDocument.importNode(dialog, true));
      copy.removeAttribute("open");
    }
    speakerParts = {
      page: speakerDocument.querySelector("header b"), title: speakerDocument.querySelector("header span"),
      clock: speakerDocument.querySelector("time"), note: speakerDocument.querySelector(".vit-notes"),
      now: speakerDocument.querySelector("main iframe"), next: speakerDocument.querySelector("aside iframe"),
      nextCaption: speakerDocument.querySelector("aside small"), progress: speakerDocument.querySelector(".prog i"),
    };
    for (const frame of [speakerParts.now, speakerParts.next]) frame.addEventListener("load", tellPace);
    speakerParts.clock.addEventListener("click", () => { began = Date.now(); tick(); });
    const timer = setInterval(() => {
      if (speaker.closed) { clearInterval(timer); return; }
      tick();
    }, 1000);

    /* its own chrome, wired like the main window's; the toolbar sits bottom
       right and does not auto-hide, because nobody but the presenter sees it */
    const speakerChrome = wireChrome(speakerDocument);
    speaker.addEventListener("pagehide", () => chromes.splice(chromes.indexOf(speakerChrome), 1));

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
      if (event.target.closest("a, button")) return;
      const fraction = fractionOf(event, speakerParts.now);
      if (fraction) vit.tap(fraction.x);
    });
    speakerDocument.addEventListener("wheel", event => {
      if (fractionOf(event, speakerParts.now)) vit.wheel(event.deltaY);
    }, { passive: true });
    speakerDocument.addEventListener("pointermove", event => {
      if (!lasing || vit.mode !== "present") return;
      const fraction = fractionOf(event, speakerParts.now);
      if (!fraction) { laser.classList.remove("is-on"); return; }
      const deckBounds = deck.getBoundingClientRect();
      dot(deckBounds.left + fraction.x * deckBounds.width, deckBounds.top + fraction.y * deckBounds.height);
    });
    speakerDocument.documentElement.addEventListener("pointerleave", () => laser.classList.remove("is-on"));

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
    speakerParts.page.textContent = `${vit.label(index, step)} / ${vit.pages}`;
    speakerParts.progress.style.width = vit.progress(index);
    speakerParts.title.textContent = vit.title(index);
    show(speakerParts.now, vit.label(index, step));
    speakerParts.next.hidden = !upcoming;
    speakerParts.nextCaption.textContent = !upcoming ? "Last page" : upcoming.page ? "Next page" : "Next step";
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
    s: openSpeaker,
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

  const guard = event => {
    if (event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return;
    const windowDocument = event.currentTarget, { help, panel, bar: their } = chromeIn(windowDocument);
    /* A button with the keyboard on it is being used, and the keys it acts on
       are its own: the deck must not take them. Propagation stops, so the deck
       never hears them; the default is left alone, so the button is pressed. */
    if (their?.querySelector(":focus-visible") && (event.key === "Enter" || event.key === " ")) {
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
    if (run) { event.preventDefault(); run(event.currentTarget); }
  };

  /* ── start ────────────────────────────────────────────────────────────
     The deck says when it is live. Either preview inside the speaker view is
     driven by the window that opened it, so it skips all of this. */

  const start = () => {
    vit = window.vit;
    deck = vit.deck;
    if (window.name.startsWith("vit-mirror")) {
      for (const element of document.querySelectorAll(".vit-bar, body > .vit-notes, .vit-help, .vit-settings, .vit-laser, .vit-trail, template.vit-speaker-body")) element.remove();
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
    document.addEventListener("fullscreenchange", syncTools);
    bar = wireChrome(document).bar;
    /* every arrival anywhere, and the one departure that is real */
    for (const eventType of ["pointerover", "pointerleave"]) {
      document.documentElement.addEventListener(eventType, reached);
    }
    findLaser();
    findLaserLook();
    findTrail();
    initializeTheme();
    initializeSplit();
    initializeSpeaker();
    document.addEventListener("keydown", guard, true);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointermove", route);
    document.addEventListener("pointerdown", route);
    document.addEventListener("pointerup", () => { if (touching) laser.classList.remove("is-on"); });
    document.addEventListener("pointercancel", () => laser.classList.remove("is-on"));
    /* the deck draws itself and says so; everything here is drawn from that */
    deck.addEventListener("vit:drawn", () => {
      onStage();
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
