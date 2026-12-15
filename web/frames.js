import { parseSanitizedSvg } from "./sanitize.js";

/* ── the frames' drawings ─────────────────────────────────────────────
   In the browser a deck is a bundle described by manifest.json, with one SVG
   per frame (frames/<page>.<frame>.svg). This puts each drawing into its
   `.vit-page` as its first child, sanitized via an inert <template> and with
   its SVG ids prefixed per frame so drawings never collide across the document.

   Loading order: the opening frame (#3, #3.4) is asked for first on its own;
   the rest are asked for SOME at a time, nearest the stage first. Needed
   drawings insert immediately; idle drawings insert during requestIdleCallback
   (with a 100 ms timeout) and never while a transition is in flight. */

export function initFrames(manifest, source) {
  const pages = [...document.querySelectorAll(".vit-page[data-src]")];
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

  const opening = (() => {
    const named = /^#(\d+)(?:\.\d+)?$/.exec(location.hash);
    const groups = document.querySelectorAll(".vit-group");
    if (!named || !groups.length) return 0;
    const group = groups[Math.min(Math.max(named[1] - 1, 0), groups.length - 1)];
    return Math.max(0, pages.indexOf(group.querySelector(".vit-page[data-src]")));
  })();

  const nearest = test => {
    const stage = window.vit?.index >= 0 ? window.vit.index : opening;
    let found = -1, closest = Infinity;
    for (let frame = 0; frame < pages.length; frame++) {
      if (!test(frame)) continue;
      const distance = frame >= stage ? frame - stage : 2 * (stage - frame);
      if (distance < closest) { found = frame; closest = distance; }
    }
    return found;
  };

  let sized = false;
  const size = page => {
    const box = page.querySelector(":scope > svg")?.getAttribute("viewBox");
    if (!box) return;
    const [, , width, height] = box.trim().split(/\s+/);
    document.getElementById("vit-style")?.prepend(`:root{--vit-width:${width};--vit-height:${height};}\n`);
    sized = true;
  };

  const rename = (text, prefix) => text.replace(/( id="|href="#|url\(#)/g, (_, head) => head + prefix);

  const insert = frame => {
    const page = pages[frame];
    page.prepend(parseSanitizedSvg(rename(files[frame], `f${frame}-`)));
    files[frame] = undefined;
    mounted.add(frame);
    held--;
    missing--;
    if (!sized) size(page);
    document.dispatchEvent(new CustomEvent("vit:frame", { detail: { frame } }));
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
    if (scheduled || !held) return;
    scheduled = true;
    idle(deadline => {
      scheduled = false;
      if (window.vit?.moving) { setTimeout(later, 100); return; }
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
    if (reported) return;
    reported = true;
    console.error(`[vit] a frame's drawing did not load (${error.message}). Check the bundle's frames and assets.`);
  };

  const SOME = 24;
  let urgent = 0, rest = 0;

  const assets = new Map(), loaded = new Map();
  const asset = (name, needed) => {
    if (!assets.has(name)) {
      assets.set(name, source.text(`assets/${name}`, { needed }).then(picture => {
        loaded.set(name, picture);
      }, error => {
        console.error(`[vit] a picture passed through did not load (${error.message})`);
      }));
    }
    return assets.get(name);
  };
  const picturesOf = frame => manifest.pictures?.[String(frame)] ?? [];

  const ask = (frame, needed) => {
    if (asked[frame]) return;
    asked[frame] = true;
    if (needed) urgent++; else rest++;
    Promise.all([
      source.text(pages[frame].dataset.src, { needed }),
      ...picturesOf(frame).map(name => asset(name, needed)),
    ])
      .then(([file]) => {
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
    while (!urgent && rest < SOME) {
      const frame = nearest(frame => !asked[frame]);
      if (frame < 0) return;
      ask(frame, false);
    }
  };

  const put = frame => {
    if (!pages[frame]) return false;
    if (arrived(frame)) { mount(frame); return true; }
    if (files[frame] != null) { insert(frame); return true; }
    wanted[frame] = true;
    ask(frame, true);
    return false;
  };

  const api = {
    source,
    local: source.localFiles,
    arrived, put, retain,
    need: frame => put(frame) ? Promise.resolve() : new Promise(resolve => {
      if (!waiting.has(frame)) waiting.set(frame, []);
      waiting.get(frame).push(resolve);
    }),
    async all() {
      if (missing) await new Promise(resolve => everyone.push(resolve));
      for (const frame of saved.keys()) mount(frame);
    },
    rename,
    parseSvg: parseSanitizedSvg,
    picture: name => loaded.get(name),
  };
  window.vitFrames = api;
  if (pages.length) ask(opening, true);
  return api;
}
