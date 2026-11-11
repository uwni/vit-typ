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
   lets a page read another file only over HTTP(S); from file:// it refuses,
   and the deck says so in the console.

   Every file is asked for at once, and the drawings are put in one at a time,
   in document order, so that the first picture is up as soon as its own
   drawing is: the deck asks for the frame it opens on and lands, and the rest
   follow while the main thread is idle. In order, because whatever counts
   drawings across the document (tween's pointers name the n-th of their
   kind) then counts each frame's as if all were there. Each drawing put in is
   said with `vit:frame` (detail: the frame's place in the deck) on the
   document, which hoist.js and then the runtime answer.

   How big a page is, the drawings say themselves: the first one's viewBox is
   written in front of the stylesheet (`--vit-width`, `--vit-height`), so the
   stage takes the page's proportions before anything is shown, and so does
   every copy of the stylesheet (the speaker view copies its text).

   window.vitFrames:
     arrived(frame)  whether the frame's drawing is in the document
     through(frame)  puts in, now, every drawing up to the frame whose file has
                     come; whether the frame's drawing is in
     need(frame)     a promise that the frame's drawing is in; it is put in as
                     soon as its file has come                               */

(() => {
  "use strict";

  const pages = [...document.querySelectorAll(".vit-page[data-src]")];
  /* each frame's file, as it comes, until its drawing is put in */
  const files = [];
  /* the first frame whose drawing is not in yet */
  let next = 0;
  /* need(), waiting: [frame, resolve] */
  const waiting = [];

  const size = () => {
    const box = pages[0].querySelector(":scope > svg")?.getAttribute("viewBox");
    if (!box) return;
    const [, , width, height] = box.trim().split(/\s+/);
    document.getElementById("vit-style")?.prepend(`:root{--vit-width:${width};--vit-height:${height};}\n`);
  };

  const through = frame => {
    while (next <= frame && next < pages.length && files[next] != null) {
      const page = pages[next];
      page.insertAdjacentHTML("afterbegin", files[next]);
      files[next] = undefined;
      if (next === 0) size();
      document.dispatchEvent(new CustomEvent("vit:frame", { detail: { frame: next++ } }));
    }
    for (let index = waiting.length - 1; index >= 0; index--) {
      if (waiting[index][0] < next) waiting.splice(index, 1)[0][1]();
    }
    return frame < next;
  };

  /* What nobody is waiting for goes in while nothing else needs the main
     thread, one drawing at a time, and not while the deck is moving: a drawing
     put in then would hold up the transition's own work. */
  const idle = window.requestIdleCallback ?? (callback => setTimeout(callback, 1));
  let scheduled = false;
  const later = () => {
    if (scheduled || next >= pages.length || files[next] == null) return;
    scheduled = true;
    idle(() => {
      scheduled = false;
      if (window.vit?.moving) { setTimeout(later, 100); return; }
      through(next);
      later();
    });
  };

  const come = (frame, file) => {
    files[frame] = file;
    if (waiting.length) through(Math.max(...waiting.map(([wanted]) => wanted)));
    later();
  };

  let reported = false;
  pages.forEach((page, frame) => fetch(page.dataset.src)
    .then(response => {
      if (!response.ok) throw new Error(`${page.dataset.src}: ${response.status} ${response.statusText}`);
      return response.text();
    })
    .then(file => come(frame, file), error => {
      if (reported) return;
      reported = true;
      console.error(`[vit] a frame's drawing did not load (${error.message}). `
        + "The deck reads its frames from the files beside it, which a browser allows only over HTTP(S): serve the directory, for example with `python3 -m http.server`.");
    }));

  window.vitFrames = {
    arrived: frame => frame < next,
    through,
    need: frame => through(frame) ? Promise.resolve() : new Promise(resolve => waiting.push([frame, resolve])),
  };
})();
