import { parseSanitizedSvg } from "./sanitize.js";
import { assetPath } from "./source.js";
import { createHoist } from "./hoist.js";

/* ── the frames' drawings ─────────────────────────────────────────────
   In the browser a deck is a bundle described by manifest.json, with one SVG
   per frame (frames/<page>.<frame>.svg). This puts each drawing into its
   `.vit-page` as its first child, sanitized via an inert <template> and with
   its SVG ids prefixed per frame so drawings never collide across the document.

   Loading order: the opening frame (#3, #3.4) is asked for first on its own;
   the rest are asked for SOME at a time, nearest the stage first. Needed
   drawings insert immediately; idle drawings insert during requestIdleCallback
   (with a 100 ms timeout) and never while a transition is in flight. */

export function createFrames(manifest, source, pages, onDraw) {
  // Staging touches detached nodes only. Activation starts notifications and
  // background work. Disposal releases outstanding callers and stops the queue.
  let live = null, disposed = false;
  const hoist = createHoist(manifest);
  const startPlaying = new Map();
  const files = [], asked = [], wanted = [];
  const mounted = new Set(), saved = new Map();
  const arrived = frame => mounted.has(frame) || saved.has(frame);
  const mount = frame => {
    const nodes = saved.get(frame);
    if (!nodes) return;
    saved.delete(frame);
    pages[frame].append(...nodes);
    mounted.add(frame);
  };
  const retain = frames => {
    for (const frame of mounted) {
      if (frames.has(frame)) continue;
      const page = pages[frame];
      saved.set(frame, [...page.childNodes]);
      page.replaceChildren();
      mounted.delete(frame);
    }
    for (const frame of frames) mount(frame);
  };

  let missing = pages.length, held = 0;
  const waiting = new Map(), everyone = [];

  const nearest = test => {
    const stage = live.current;
    let found = -1, closest = Infinity;
    for (let frame = 0; frame < pages.length; frame++) {
      if (!test(frame)) continue;
      const distance = frame >= stage ? frame - stage : 2 * (stage - frame);
      if (distance < closest) { found = frame; closest = distance; }
    }
    return found;
  };

  const size = page => {
    const box = page.querySelector(":scope > svg")?.getAttribute("viewBox");
    if (!box) return;
    const [, , width, height] = box.trim().split(/\s+/);
    document.getElementById("vit-style")?.prepend(`:root{--vit-width:${width};--vit-height:${height};}\n`);
  };

  const rename = (text, prefix) => text.replace(/( id="|href="#|url\(#)/g, (_, head) => head + prefix);

  const draw = (frame, file) => {
    const page = pages[frame];
    const drawing = parseSanitizedSvg(rename(file, `f${frame}-`));
    const box = drawing.firstElementChild?.viewBox?.baseVal;
    if (!(box?.width > 0 && box.height > 0)) throw new Error("Missing frame SVG or invalid viewBox");
    page.prepend(drawing);
    const play = hoist(page, frame, api);
    onDraw(frame);
    if (play) startPlaying.set(frame, play);
    mounted.add(frame);
    missing--;
  };
  const announce = frame => {
    startPlaying.get(frame)?.();
    startPlaying.delete(frame);
    live.arrive(frame);
    document.dispatchEvent(new CustomEvent("vit:frame", { detail: { frame } }));
  };
  const insert = frame => {
    const file = files[frame];
    files[frame] = undefined;
    held--;
    try { draw(frame, file); }
    catch (error) { failed(error); return; }
    announce(frame);
    for (const resolve of waiting.get(frame) ?? []) resolve();
    waiting.delete(frame);
    if (!missing) for (const resolve of everyone.splice(0)) resolve();
  };

  const idle = window.requestIdleCallback
    ? callback => requestIdleCallback(callback, { timeout: 100 })
    : callback => setTimeout(() => {
      const start = performance.now();
      callback({ timeRemaining: () => Math.max(0, 8 - (performance.now() - start)) });
    }, 1);
  let scheduled = false;
  const later = () => {
    if (disposed || scheduled || !held) return;
    scheduled = true;
    idle(deadline => {
      if (disposed) return;
      scheduled = false;
      if (live.moving) { setTimeout(later, 100); return; }
      do {
        const frame = nearest(frame => files[frame] != null);
        if (frame < 0) break;
        insert(frame);
      } while (held && deadline.timeRemaining() > 4);
      later();
    });
  };

  let reported = false;
  const failed = error => {
    if (reported || disposed) return;
    reported = true;
    console.error(`[vit] a frame's drawing did not load (${error.message}). Check the bundle's frames and assets.`);
  };

  const SOME = 24;
  let urgent = 0, rest = 0;

  const assets = new Map(), loaded = new Map();
  const asset = (name, needed) => {
    if (!assets.has(name)) {
      assets.set(name, source.text(assetPath(name), { needed }).then(picture => {
        loaded.set(name, picture);
      }, error => {
        if (!live) throw error;
        console.error(`[vit] a picture passed through did not load (${error.message})`);
      }));
    }
    return assets.get(name);
  };
  const picturesOf = frame => manifest.pictures?.[String(frame)] ?? [];

  const load = (frame, needed) => Promise.all([
    source.text(pages[frame].dataset.src, { needed }),
    ...picturesOf(frame).map(name => asset(name, needed)),
  ]);

  const ask = (frame, needed) => {
    if (asked[frame]) return;
    asked[frame] = true;
    if (needed) urgent++; else rest++;
    load(frame, needed)
      .then(([file]) => {
        if (disposed) return;
        files[frame] = file;
        held++;
        if (wanted[frame]) insert(frame);
        else later();
      }, failed)
      .finally(() => {
        if (needed) urgent--; else rest--;
        more();
      });
  };
  const more = () => {
    while (!disposed && !urgent && rest < SOME) {
      const frame = nearest(frame => !asked[frame]);
      if (frame < 0) return;
      ask(frame, false);
    }
  };

  const put = frame => {
    if (!live || !pages[frame]) return false;
    if (arrived(frame)) { mount(frame); return true; }
    if (files[frame] != null) { insert(frame); return arrived(frame); }
    wanted[frame] = true;
    ask(frame, true);
    return false;
  };

  const api = {
    source,
    local: source.localFiles,
    get disposed() { return disposed; },
    async stage(frame) {
      if (disposed || arrived(frame)) return;
      const [file] = await load(frame, true);
      source.signal?.throwIfAborted();
      draw(frame, file);
      asked[frame] = true;
    },
    activate(frame, playback) {
      live = playback;
      size(pages[frame]);
      for (const index of mounted) announce(index);
      queueMicrotask(more);
    },
    dispose() {
      disposed = true;
      live = null;
      source.cancel?.();
      for (const callbacks of waiting.values()) for (const resolve of callbacks) resolve();
      waiting.clear();
      for (const resolve of everyone.splice(0)) resolve();
    },
    arrived, put, retain,
    need: frame => disposed || put(frame) ? Promise.resolve() : new Promise(resolve => {
      if (!waiting.has(frame)) waiting.set(frame, []);
      waiting.get(frame).push(resolve);
    }),
    async all() {
      if (missing && !disposed) await new Promise(resolve => everyone.push(resolve));
      if (!disposed) for (const frame of saved.keys()) mount(frame);
    },
    rename,
    parseSvg: parseSanitizedSvg,
    picture: name => loaded.get(name),
  };
  return api;
}
