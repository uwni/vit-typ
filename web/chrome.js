import { flushSync, mount, unmount } from "svelte";
import Chrome from "./Chrome.svelte";
import Folder from "./Folder.svelte";
import { applyTheme as installTheme } from "./presenter.js";
import { DEFAULT_PDF } from "./source.js";
import { isTypingTarget as typing } from "./runtime/input.js";
import {
  session, root, vit, deck, attach, store, chromes, chromeIn, refresh
} from "./chrome/session.js";
import {
  initializeLaser, endStroke, trailDuration, setTrail, trailMode, setTrailMode,
  setLaserInk, setLaserSize, resetLaser, laserColor, laserPixels, strokePages, strokePage,
  toggleLaser, clearStrokes, inkClicks, guardInkClick, lasing, showStrokes, drawLaser
} from "./chrome/laser.js";
import { createSpeaker } from "./chrome/speaker.js";
import { createConnector } from "./chrome/connections.js";
import { initializeSplit } from "./chrome/desk.js";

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
const prefersLight = matchMedia("(prefers-color-scheme: light)");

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
const toggleBlack = () => {
  endStroke();
  session.black = !session.black;
  document.body.classList.toggle("vit-black", session.black);
  deck.dispatchEvent(new Event("vit:blackout"));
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
    read: () => laserColor,
    write: value => setLaserInk(value),
    say: value => String(value).toUpperCase(),
  },
  size: {
    read: () => laserPixels,
    write: value => setLaserSize(value),
    say: value => `${+value} px`,
  },
  theme: {
    read: () => store("vit-theme") ?? deck.dataset.theme,
    write: value => { store("vit-theme", value); applyTheme(); },
  },
};

/* the controls show what is in force, whatever changed it: a key, a panel in
   another window, or the deck itself */
const updatePanels = opening => {
  for (const { panel, ui } of chromes) {
    if (!panel.open && opening !== panel) continue;
    const values = { hasInk: !!strokePages.get(strokePage)?.length };
    for (const [key, dial] of Object.entries(DIALS)) {
      const value = dial.read();
      values[key] = { value, text: dial.say?.(value) };
    }
    ui.updateSettings(values);
  }
};
const syncSettings = () => {
  refresh();
  updatePanels();
};

const toggleSettings = windowDocument => {
  endStroke();
  const { panel } = chromeIn(windowDocument);
  if (!panel) return;
  if (panel.open) panel.close();
  else {
    flushSync(() => updatePanels(panel));
    panel.showModal();
  }
};

const resetSettings = () => {
  for (const key of ["vit-speed", "vit-theme"]) store(key, null);
  setSpeed(1);
  resetLaser();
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
  const raw = deck.dataset.pdf;
  if (raw == null) return "";
  if (raw !== "") {
    if (/^https?:\/\//i.test(raw)) return raw;
    if (vitFrames.source?.baseURL) return new URL(raw, vitFrames.source.baseURL).href;
    return raw;
  }
  if (vitFrames.source?.baseURL) return new URL(DEFAULT_PDF, vitFrames.source.baseURL).href;
  const page = /^[^?#]*/.exec(location.href)[0].replace(/\/$/, "/index.html");
  const match = /^(.*)\.x?html?$/i.exec(page);
  return match ? `${match[1]}.pdf` : "";
};

let localPdfUrl = "";
const resolvePdfLink = async () => {
  if (vitFrames.source?.kind !== "local") return pdfLink();
  const raw = deck.dataset.pdf;
  if (raw == null) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  const blob = await vitFrames.source.blob?.(raw || DEFAULT_PDF);
  if (blob) {
    if (localPdfUrl) URL.revokeObjectURL(localPdfUrl);
    localPdfUrl = URL.createObjectURL(blob);
    return localPdfUrl;
  }
  return location.protocol === "file:" ? pdfLink() : "";
};

// Mount the same controls in both windows. Commands act on the shared
// deck, while each window owns its dialogs, focus and keyboard handling.
const about = () => `vit ${deck.dataset.version} build ${deck.dataset.build}`;
const wireChrome = (windowDocument, target = windowDocument.body) => {
  const actions = {
    desk: () => { vit.mode = vit.mode === "desk" ? "present" : "desk"; },
    overview: () => { vit.mode = vit.mode === "overview" ? "present" : "overview"; },
    laser: toggleLaser,
    speaker: openSpeaker,
    remote: vit.pair,
    settings: () => toggleSettings(windowDocument),
    full: toggleFullscreen,
    clear: clearStrokes,
    reset: resetSettings,
  };
  const ui = mount(Chrome, { target, props: {
    speaker: windowDocument !== document, actions, remoteHelp: vit.pair?.help,
    pdf: localPdfUrl || (vitFrames.source?.kind === "local" && location.protocol !== "file:" ? "" : pdfLink()),
    about: about(),
    change(key, value) {
      DIALS[key].write(value);
      syncSettings();
    },
  } });
  // Resolve bind:this before wiring the keyboard and dialog handlers.
  flushSync();
  const windowChrome = { document: windowDocument, ui, ...ui.elements };
  chromes.push(windowChrome);
  const { help, panel } = windowChrome;
  help.addEventListener("click", () => help.close());
  panel.addEventListener("click", event => {
    if (event.target === panel) panel.close();
  });
  windowDocument.addEventListener("pointerdown", event => {
    if (event.isPrimary !== false) inkClicks.delete(windowDocument);
  }, true);
  windowDocument.addEventListener("click", guardInkClick, true);
  for (const type of ["click", "wheel"]) windowDocument.addEventListener(type, guardPointer, true);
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

const syncTools = () => {
  refresh();
  const text = `${vit.label()} / ${vit.pages}${vit.speed === 1 ? "" : ` · ${vit.speed}×`}`;   // a multiplier survives reloads: keep it in sight
  const fullscreen = !!document.fullscreenElement;
  for (const windowChrome of chromes) {
    if (!windowChrome.bar) continue;
    windowChrome.document.body.classList.toggle("vit-lasing", lasing);   // the speaker window's cursor follows too
    windowChrome.document.body.classList.toggle("vit-keeping", trailMode === "keep");
    Object.assign(windowChrome.ui.tools, { count: text, mode: vit.mode, laser: lasing, fullscreen });
  }
};

/* Briefly show a change of pace in place of the counter. */
let flashTimer = null;
const flash = text => {
  for (const { ui } of chromes) ui.tools.count = text;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(syncTools, 900);
};

const onStage = () => { if (!session.began && vit.mode === "present") session.began = Date.now(); };
/* Both windows select the same ui/theme.css palette via <html data-theme>. */
const applyTheme = () => {
  const theme = store("vit-theme") ?? deck?.dataset.theme ?? window.vitManifest?.theme ?? "auto";
  root.dataset.theme = theme === "auto" ? (prefersLight.matches ? "light" : "dark") : theme;
  if (session.speaker && !session.speaker.closed) session.speaker.document.documentElement.dataset.theme = root.dataset.theme;
};
const initializeTheme = () => {
  prefersLight.addEventListener("change", applyTheme);
  applyTheme();
};

/* ── the page's notes, beside it at the desk ─────────────────────────
   Fetched from notes.html, sanitized by sanitize.js, and exposed via vit.note(). */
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
  s: () => openSpeaker(),
  b: toggleBlack,
  ".": toggleBlack,
  "?": windowDocument => toggleHelp(windowDocument),
  ",": windowDocument => toggleSettings(windowDocument),
  "-": () => setSpeed(vit.speed / 1.25),
  "=": () => setSpeed(vit.speed * 1.25),
  "+": () => setSpeed(vit.speed * 1.25),
  0: () => setSpeed(1),
};

/* A captured page receives pointer events at the document root. Its modal
   chrome still owns those events; ordinary dialog controls keep bubbling. */
const guardPointer = event => {
  const windowDocument = event.currentTarget;
  const { help, panel } = chromeIn(windowDocument);
  const atRoot = event.target === windowDocument.documentElement || event.target === windowDocument.body;
  if ((session.black && !event.target.closest?.("#blank")) || (atRoot && (help?.open || panel?.open))) event.stopPropagation();
};

const guard = event => {
  if (event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return;
  const windowDocument = event.currentTarget, { help, panel, bar: their } = chromeIn(windowDocument);
  /* A button with the keyboard on it is being used, and the keys it acts on
     are its own: the deck must not take them. Propagation stops, so the deck
     never hears them; the default is left alone, so the button is pressed. */
  if (panel?.open && event.target.closest?.('[role="slider"]')
      && /^(Arrow|Home|End|Page)/.test(event.key)) return;
  if ((their?.querySelector(":focus-visible") || event.target.closest?.(".vit-presenter button:focus-visible"))
    && (event.key === "Enter" || event.key === " ")) {
    event.stopPropagation();
    return;
  }
  const own = session.black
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
  if (event.repeat && run === vit.pair) return;
  if (run) { event.preventDefault(); run(event.currentTarget); }
};

const connect = createConnector({ toggleBlack, setSpeed });
const { openSpeaker, initializeSpeaker, tellPace } = createSpeaker({ connect, wireChrome, guard, typing, KEYS, onKey, syncTools });

/* ── start ────────────────────────────────────────────────────────────
   The deck says when it is live. Either preview inside the speaker view is
   driven by the window that opened it, so it skips all of this. */

const start = async () => {
  attach(window.vit);
  if (window.name.startsWith("vit-mirror")) {
    let maker = null;
    try { maker = parent.opener; } catch { }
    addEventListener("message", event => {
      if (event.source === maker && event.data?.vit === "speed") vit.speed = event.data.speed;
    });
    return;
  }
  applyTheme();
  if (vitFrames.source?.kind === "local") await resolvePdfLink();
  notes = document.querySelector("body > .vit-notes");
  document.addEventListener("fullscreenchange", syncTools);
  if (vit.pair) KEYS.r = KEYS.R = vit.pair;
  const main = wireChrome(document);
  bar = main.bar;
  if (vit.pair) deck.addEventListener("vit:pairing", event => { main.ui.tools.remote = event.detail; });
  /* every arrival anywhere, and the one departure that is real */
  for (const eventType of ["pointerover", "pointerleave"]) {
    document.documentElement.addEventListener(eventType, reached);
  }
  initializeLaser({ syncTools, syncSettings, updatePanels });
  initializeSplit();
  initializeSpeaker();
  deck.addEventListener("vit:reload", () => {
    applyTheme();
    for (const { ui } of chromes) ui.updateDeck(pdfLink(), about());
    updatePanels();
  });
  vit.connect = connect;
  document.addEventListener("keydown", guard, true);
  document.addEventListener("keydown", onKey);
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

let chooser = null;
const mountChooser = open => {
  if (chooser) { unmount(chooser); chooser = null; }
  chooser = mount(Folder, { target: document.body, props: {
    open, done: () => { if (chooser) { unmount(chooser); chooser = null; } },
  } });
};

// A detached online script belongs to a failed load.
if (document.currentScript?.isConnected !== false) {
  if (!window.name.startsWith("vit-mirror")) {
    installTheme(document);
    initializeTheme();
    if (window.vitOpen) mountChooser(window.vitOpen);
    document.addEventListener("vit:need-source", event => mountChooser(event.detail));
  }
  if (window.vit) start();
  else document.addEventListener("vit:ready", start, { once: true });
}
