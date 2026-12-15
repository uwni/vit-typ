import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { open } from "../cdp.mjs";
import { serve } from "../serve.mjs";
import { ROOT, check, PATHMODE, applicable, traced, bundle } from "./context.mjs";

export async function checkScale({ labels, html, file }) {
  /* The chrome is written against the deck and the deck knows nothing of it, so
     a document without it is a deck with no toolbar rather than a broken one. */
  {
    /* the page without its chrome, served beside the same frames and pictures */
    const bare = html.replace(/<script id="vit-chrome">[\s\S]*?<\/script>/, "");
    const cut = bare.length < html.length;
    const directory = mkdtempSync(join(tmpdir(), "vit-bare-"));
    writeFileSync(join(directory, "index.html"), bare);
    for (const entry of ["frames", "assets", "manifest.json", "notes.html"]) {
      if (existsSync(join(file, entry))) symlinkSync(join(file, entry), join(directory, entry));
    }
    const bareDeck = await serve(directory);
    const barePage = await open({ width: 1280, height: 800, port: 9352 });
    let walked = null;
    try {
      await barePage.goto(bareDeck.url(), ".vit-deck[data-ready]");
      walked = await barePage.evaluate(`
        await new Promise(resolve => setTimeout(resolve, 400));
        const deck = document.querySelector('.vit-deck');
        const move = action => new Promise(resolve => { let done = false;
          const finish = () => { if (done) return; done = true; deck.removeEventListener('vit:move-here', finish); resolve(); };
          deck.addEventListener('vit:move-here', finish); action(); setTimeout(finish, 1500); });
        const from = location.hash;
        await move(window.vit.next);
        await move(window.vit.next);
        window.vit.mode = 'overview'; await new Promise(resolve => setTimeout(resolve, 500));
        const over = document.documentElement.dataset.mode;
        window.vit.mode = 'present'; await new Promise(resolve => setTimeout(resolve, 500));
        const bar = document.querySelector('.vit-bar');
        return { from, to: location.hash, over, bar: !!bar };`);
    } finally { barePage.close(); await bareDeck.close(); }
    check("a deck without the chrome still walks and still zooms",
      cut && walked?.to === "#" + labels[Math.min(2, labels.length - 1)] && walked.over === "overview" && !walked.bar && barePage.errors.length === 0,
      JSON.stringify({ cut, ...walked, errors: barePage.errors.slice(0, 2) }));
  }

  /* ── nothing grows with the page count ──────────────────────────────
     tests/scale.typ is two hundred pages. Typst stops a show-rule chain at 64
     deep and lays a document out at most five times, so a deck that nested a
     rule per page or asked a question per page would fail here and nowhere
     smaller. Compiled and counted, not looked at: the layout passes come from
     the compiler's own trace, and every region the Typst side wrote an element
     for has to be moved into it. */
  if (applicable(!PATHMODE, [
    "a two-hundred-page deck compiles",
    "a two-hundred-page deck settles in two layout passes",
    "twice the pages is twice the work, not four times",
    "and on paper it settles in at most two",
    "a two-hundred-page deck has an element per region",
    "every region of a two-hundred-page deck is moved into its element",
    "animation enumeration stays bounded on a two-hundred-page deck",
    "a two-hundred-page deck logs no error"
  ], "requires compiling tests/scale.typ")) {
    const scratch = mkdtempSync(join(tmpdir(), "vit-scale-"));
    const out = join(scratch, "scale"), trace = join(scratch, "trace.json");
    const run = bundle(join(ROOT, "tests/scale.typ"), out, "--root", ROOT, "--timings", trace);
    check("a two-hundred-page deck compiles", run.status === 0, (run.stderr ?? "").split("\n").find(line => line.startsWith("error")) ?? "");
    if (run.status === 0) {
      const atTwoHundred = traced(trace);
      check("a two-hundred-page deck settles in two layout passes", atTwoHundred.passes === 2, `${atTwoHundred.passes} passes`);
      /* The work grows with the page count and not with its square: the same
         deck at half the length does about half the function calls. Each frame
         used to walk every record from the start of the document. */
      const half = join(scratch, "half.typ"), halfTrace = join(scratch, "half.json");
      writeFileSync(half, readFileSync(join(ROOT, "tests/scale.typ"), "utf8")
        .replace("range(200)", "range(100)").replace("../dist/", join(ROOT, "dist") + "/"));
      const halfRun = bundle(half, join(scratch, "half"), "--root", "/", "--timings", halfTrace);
      const atOneHundred = halfRun.status === 0 ? traced(halfTrace) : null;
      const ratio = atOneHundred ? atTwoHundred.calls / atOneHundred.calls : NaN;
      check("twice the pages is twice the work, not four times", ratio < 2.4,
        `${atOneHundred?.calls} calls at 100 pages, ${atTwoHundred.calls} at 200: ×${ratio.toFixed(2)}`);
      const paperTrace = join(scratch, "paper.json");
      const paperRun = spawnSync("typst", ["compile", "--root", ROOT, "--timings", paperTrace, join(ROOT, "tests/scale.typ"), join(scratch, "scale.pdf")], { encoding: "utf8" });
      const pdf = paperRun.status === 0 ? traced(paperTrace).passes : null;
      check("and on paper it settles in at most two", pdf !== null && pdf <= 2, `${pdf} passes`);
      /* one row per region in the table the browser makes the elements from */
      const bigManifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));
      const rows = Object.keys(bigManifest.regions ?? {});
      const shells = rows.length;
      check("a two-hundred-page deck has an element per region", shells === 1000, `${shells} regions`);
      const scaleDeck = await serve(out);
      const scalePage = await open({ width: 1280, height: 720, port: 9355 });
      /* The files as the network sees them: the frame the deck opens on asked
         for alone, and of the rest only a few on their way at once, so that one
         needed later is never queued behind four hundred. */
      const flight = { open: new Set(), most: 0, first: null, before: 0 };
      scalePage.on(message => {
        const { method, params } = message;
        if (method === "Network.requestWillBeSent" && /\/frames\//.test(params.request.url)) {
          if (/\/frames\/1\.1\.svg$/.test(params.request.url)) flight.first = params.requestId;
          else if (flight.first === null || flight.open.has(flight.first)) flight.before++;
          flight.open.add(params.requestId);
          flight.most = Math.max(flight.most, flight.open.size);
        }
        if (method === "Network.loadingFinished" || method === "Network.loadingFailed") flight.open.delete(params.requestId);
      });
      await scalePage.send("Network.enable");
      await scalePage.goto(scaleDeck.url(), ".vit-deck[data-ready]");
      /* The deck is up as soon as its first frame is in, and the rest come in
         behind it; what is counted here is the deck once all of them are. */
      const moved = await scalePage.evaluate(`await vitFrames.all(); return {
        filled: document.querySelectorAll('.vit-mark > svg').length,
        left: document.querySelectorAll('.vit-page > svg [data-typst-label^="vit:"]').length,
      };`);
      check("a deck asks for the frame it opens on alone, and for the rest a few at a time",
        flight.first !== null && flight.before === 0 && flight.most <= 48,
        `${flight.before} asked for before the first had come, at most ${flight.most} on their way at once`);
      check("every region of a two-hundred-page deck is moved into its element",
        moved.filled === shells && moved.left === 0, `${moved.filled} of ${shells} filled, ${moved.left} left in the page`);
      const enumerated = await scalePage.evaluate(`
        const idle = async () => {
          const start = performance.now();
          while (vit.moving) {
            if (performance.now() - start > 5000) throw new Error('scale navigation did not settle');
            await new Promise(resolve => requestAnimationFrame(resolve));
          }
        };
        vit.mode = 'present'; await idle();
        const slides = [...vit.deck.querySelectorAll('.vit-slide')], calls = [];
        const original = Element.prototype.getAnimations;
        Element.prototype.getAnimations = function(...args) {
          const frame = slides.indexOf(this.closest('.vit-slide'));
          if (frame >= 0) calls.push(frame);
          return original.apply(this, args);
        };
        try {
          vit.go(1, 0); await idle();
          return { frames: slides.length, calls: calls.length, queried: [...new Set(calls)] };
        } finally { Element.prototype.getAnimations = original; }`);
      check("animation enumeration stays bounded on a two-hundred-page deck",
        enumerated.calls > 0 && enumerated.calls <= 16 && enumerated.queried.every(frame => frame === 0 || frame === 1),
        JSON.stringify(enumerated));
      check("a two-hundred-page deck logs no error", scalePage.errors.length === 0, scalePage.errors.slice(0, 3).join(" | "));
      scalePage.close();
      await scaleDeck.close();
    }
  }
}
