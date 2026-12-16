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
  const failures = new Map(), retrying = new Set();

  const settle = (frame, error) => {
    for (const resolve of waiting.get(frame) ?? []) resolve(error);
    waiting.delete(frame);
    if (error || !missing) for (const resolve of everyone.splice(0)) resolve(error);
  };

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
    catch (error) {
      // Hoisting may already have attached part of the drawing.
      pages[frame].replaceChildren();
      failed(frame, error);
      return;
    }
    retrying.delete(frame);
    announce(frame);
    settle(frame);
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

  // Keep asked set so thumbnail renders cannot spin on a missing file.
  // A failed neighbour gets one extra idle attempt per deck revision.
  const idleRetried = new Set();
  let wake;
  const retryNext = () => {
    const frame = live.current + 1;
    const failure = failures.get(frame);
    if (!failure || idleRetried.has(frame)) return;
    const delay = failure.retryAt - performance.now();
    if (delay > 0) {
      clearTimeout(wake);
      wake = setTimeout(() => live?.prepareNeighbours(), delay);
      return;
    }
    idleRetried.add(frame);
    retrying.add(frame); // This is the final automatic attempt.
    asked[frame] = false;
    ask(frame, true);
  };


  const failed = (frame, error) => {
    if (disposed) return;
    if (!retrying.has(frame)) {
      retrying.add(frame);
      setTimeout(() => {
        if (disposed) return;
        asked[frame] = false;
        if (wanted[frame]) ask(frame, true);
        else more();
      }, 250);
      return;
    }
    retrying.delete(frame);
    failures.set(frame, { error, retryAt: performance.now() + 1000 });
    const message = `[vit] Could not load ${pages[frame].dataset.src} (${error.message}).`;
    if (waiting.has(frame) || idleRetried.has(frame)) console.error(message + " Navigate again to retry.");
    else console.warn(message);
    if (frame === live.current + 1 && !idleRetried.has(frame)) live.prepareNeighbours();
    settle(frame, error);
  };

  const SOME = 24;
  let urgent = 0, rest = 0;

  const assets = new Map(), loaded = new Map();
  // Bound a stalled HTTP read as well as an explicit network failure.
  const read = (path, needed, retry) => source.text(path, { needed, retry, timeout: live ? 30000 : 0 });
  const asset = (name, needed, retry) => {
    if (!assets.has(name)) {
      assets.set(name, read(assetPath(name), needed, retry).then(picture => {
        loaded.set(name, picture);
      }, error => {
        assets.delete(name);
        throw error;
      }));
    }
    return assets.get(name);
  };
  const picturesOf = frame => manifest.pictures?.[String(frame)] ?? [];

  const load = (frame, needed, retry = false) => Promise.all([
    read(pages[frame].dataset.src, needed, retry),
    ...picturesOf(frame).map(name => asset(name, needed, retry)),
  ]);

  const ask = (frame, needed) => {
    if (asked[frame]) return;
    asked[frame] = true;
    if (needed) urgent++; else rest++;
    const restarting = failures.delete(frame);
    load(frame, needed, restarting || retrying.has(frame))
      .then(([file]) => {
        if (disposed) return;
        files[frame] = file;
        held++;
        if (wanted[frame]) insert(frame);
        else later();
      }, error => failed(frame, error))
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
    wanted[frame] = true;
    if (files[frame] != null) { insert(frame); return arrived(frame); }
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
      clearTimeout(wake);
      live = null;
      source.cancel?.();
      for (const callbacks of waiting.values()) for (const resolve of callbacks) resolve();
      waiting.clear();
      for (const resolve of everyone.splice(0)) resolve();
    },
    arrived, put, retain, retryNext,
    async need(frame) {
      if (disposed || put(frame)) return;
      if (failures.has(frame)) {
        asked[frame] = false;
        ask(frame, true);
      }
      const error = await new Promise(resolve => {
        if (!waiting.has(frame)) waiting.set(frame, []);
        waiting.get(frame).push(resolve);
      });
      if (error) throw error;
    },
    async all() {
      if (disposed) return;
      if (failures.size) throw failures.values().next().value.error;
      if (missing) {
        const error = await new Promise(resolve => everyone.push(resolve));
        if (disposed) return;
        if (error) throw error;
      }
      for (const frame of saved.keys()) mount(frame);
    },
    rename,
    parseSvg: parseSanitizedSvg,
    picture: name => loaded.get(name),
  };
  return api;
}
