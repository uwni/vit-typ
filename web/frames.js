import { localFiles } from "./local.js";

/* ── the frames' drawings ─────────────────────────────────────────────
   In the browser a deck is a bundle, written by one compile: this document,
   and one SVG per frame (frames/<page>.<frame>.svg), each a page that Typst
   laid out and exported itself, its size, fill and background included. Every
   `.vit-page` names its file (`data-src`). This puts each drawing into its
   page as the page's first child.

   A drawing has to be in the document, not behind an <img>: its regions are
   moved into elements of their own (hoist.js) and named for View Transitions,
   and its states are stepped node by node. So each file is read as text and
   parsed by the HTML parser, as an <svg> written inline would be. A browser
   lets a page fetch the other files over HTTP(S). From file:// the presenter
   chooses the bundle directory once to give the browser access.

   What is shown first is asked for first. The page the address names (`#3`
   and `#3.4` both name the third, as the runtime reads them) is asked for on
   its own, so its file has the connection to itself, and the deck lands on
   it as soon as it is in. The rest are asked for a few at a time, nearest the
   frame on stage first, so a page the deck turns to is not queued behind the
   whole deck; a frame that is needed (a move to it, a thumbnail of it) is
   asked for at once, ahead of them, and while it is on its way no other is
   asked for. A needed drawing goes in the moment its file has come; one
   nobody is waiting for goes in while the main thread is idle, nearest the
   stage first, as many at a time as the idle time allows (one at least every
   tenth of a second, when the browser has none to give), and not while the
   deck is moving: putting a drawing in holds the main thread for as long as
   that takes, and a transition or a key press must not wait behind it.

   In any order: nothing counts drawings across the document (the deck says
   how many of tween's pointers each frame takes, and hoist.js finds a
   frame's own by that). Each drawing first announces `vit:frame` (detail:
   the frame's place in the deck) on the document, which hoist.js and then the
   runtime answer.

   Each drawing keeps its own names. Typst names what a drawing defines (a
   glyph, a clip, a pattern) after its content, so the same glyph has the same
   id in every drawing. Put into one document, each drawing would define again
   what the ones before it had, and the browser answers a name defined again
   by rebuilding every <use> of it on screen: the page on stage and every
   thumbnail were restyled for each drawing put in (34 ms a drawing, 9 s over
   a deck of 389 frames). Worse, a reference finds the first element of its
   name, and in a frame off stage, not displayed, a gradient or a clip is none:
   a shape filled by it is not drawn, a clip of it does not clip. So a
   drawing's ids, and its references to them
   (`href="#…"`, `url(#…)`), take its frame's prefix (`f12-`) as it goes in,
   and each drawing refers only to what it defines, as in its own file. A link
   to another frame names that frame's file (`2.1.svg#…`) and is left as it
   is: the deck follows a link by its file, never by the anchor.

   How big a page is, the drawings say themselves: the first one in writes its
   viewBox in front of the stylesheet (`--vit-width`, `--vit-height`), so the
   stage takes the page's proportions before anything is shown, and so does
   every copy of the stylesheet (the speaker view copies its text). Every
   frame is the same page.

   window.vitFrames:
     arrived(frame)  whether the frame's drawing has been parsed
     retain(frames)  keep these drawings mounted, save the rest for put()
     put(frame)      puts the frame's drawing in now if its file has come; if
                     not, asks for the file at once and puts the drawing in
                     as soon as it comes. Whether it is in now
     need(frame)     a promise that the frame's drawing is in: its file asked
                     for at once, and the drawing put in as soon as it comes
     all()           a promise that every frame's drawing is in
     rename(text, prefix)
                     an SVG's text with its ids, and its references to them,
                     prefixed: what a drawing is put in with, and a picture
                     passed through (hoist.js)
     picture(name)   the text of a picture passed through, `assets/<name>`,
                     once it has come: always, for a frame whose drawing is in */

(() => {
  "use strict";

  const pages = [...document.querySelectorAll(".vit-page[data-src]")];
  /* each frame's file, from when it comes until its drawing is put in; which
     files have been asked for; which drawings are needed (`put`, `need`), and
     so go in the moment their files come */
  const files = [], asked = [], wanted = [];
  /* A hidden SVG still participates in Chromium's accessibility updates
     during a view transition. Keep the parsed nodes, including their
     animations and lifted marks, outside the document until needed again. */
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
  /* drawings not in yet, and files come that wait to be put in */
  let missing = pages.length, held = 0;
  /* need() and all(), waiting: resolvers by frame, and for every frame */
  const waiting = new Map(), everyone = [];

  /* The page the address names, read as the runtime reads it (`fromHash`) but
     only as far as the page: its first frame is where the deck opens, and a
     later step of it, if named, is needed as soon as the deck starts. */
  const opening = (() => {
    const named = /^#(\d+)(?:\.\d+)?$/.exec(location.hash);
    const groups = document.querySelectorAll(".vit-group");
    if (!named || !groups.length) return 0;
    const group = groups[Math.min(Math.max(named[1] - 1, 0), groups.length - 1)];
    return Math.max(0, pages.indexOf(group.querySelector(".vit-page[data-src]")));
  })();

  /* Of the frames that pass `test`, the one nearest the stage: the frame on
     it once the deck is live, until then the one it opens on. A presenter
     mostly goes on, so a frame ahead is as near as one behind at half the
     distance. */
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

  /* an SVG's ids and its references to them, prefixed: a drawing's with its
     frame, a picture's with where it goes in (hoist.js) */
  const rename = (text, prefix) => text.replace(/( id="|href="#|url\(#)/g, (_, head) => head + prefix);

  const insert = frame => {
    const page = pages[frame];
    page.insertAdjacentHTML("afterbegin", rename(files[frame], `f${frame}-`));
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

  /* What nobody is waiting for goes in while nothing else needs the main
     thread, the nearest first, as many as the idle time the browser gives
     allows, and none while the deck is moving: a drawing put in then would
     hold up the transition's own work. A drawing off stage is not displayed,
     so putting it in is its parse and little else.

     A browser may have no idle time to give for as long as the page keeps
     drawing: headless Chrome, with 1400 animations running on the page a
     deck of 389 frames opened on, called no idle callback in the 40 s it was
     watched, and the deck stayed at its first frame. So the callback is
     called anyway once a tenth of a second has gone by, and then puts one in,
     so a deck kept busy still fills. Without requestIdleCallback, a short
     period of its own. */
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

  /* The files on their way: the needed ones, and of the rest only `SOME` at a
     time, so that a file asked for later is never queued behind all of them.
     Enough that the browser always has the next ones queued behind its few
     connections, so the deck fills as fast as when every file was asked for
     at once (with six, each file waited for a turn of the main thread to be
     asked for, and the deck took three times as long to fill). */
  const SOME = 24;
  let urgent = 0, rest = 0;
  let local;
  if (location.protocol === "file:") {
    const paths = new Set(pages.map(page => page.dataset.src));
    for (const name of Object.values(vitPictures).flat()) paths.add("assets/" + name);
    local = localFiles(paths);
  }
  const text = async (path, needed) => {
    if (local) return (await local.files).get(path).text();
    const response = await fetch(path, { priority: needed ? "high" : "low" });
    if (!response.ok) throw new Error(`${path}: ${response.status} ${response.statusText}`);
    return response.text();
  };

  /* The pictures the frames pass through (`passthrough`) are files of the
     bundle beside them, `assets/<name>`, and part of every drawing that shows
     them: the deck lists the pictures each frame shows (`vitPictures`), each
     is asked for once, with the first frame that shows it and as urgently as
     that frame, and the frame has come only once its pictures have too. So a
     drawing and its pictures go in together, in one task, and are first
     shown together; hoist.js puts the pictures into their boxes as the drawing
     goes in. A picture that does not come is said in the console, and its
     frame goes in without it. */
  const assets = new Map(), loaded = new Map();
  const asset = (name, needed) => {
    if (!assets.has(name)) {
      assets.set(name, text(`assets/${name}`, needed).then(picture => { loaded.set(name, picture); }, error => {
        console.error(`[vit] a picture passed through did not load (${error.message})`);
      }));
    }
    return assets.get(name);
  };
  const pictures = frame => (typeof vitPictures === "object" && vitPictures?.[frame]) || [];

  const ask = (frame, needed) => {
    if (asked[frame]) return;
    asked[frame] = true;
    if (needed) urgent++; else rest++;
    Promise.all([text(pages[frame].dataset.src, needed), ...pictures(frame).map(name => asset(name, needed))])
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

  if (pages.length) ask(opening, true);

  window.vitFrames = {
    local: local?.files,
    chooseFolder: local?.chooseFolder,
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
    picture: name => loaded.get(name),
  };
})();
