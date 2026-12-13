/* The invariants: properties every build must have, whatever the deck says.
   Each check tests a property rather than a symptom, because every defect this
   suite catches first showed up as one of these properties failing somewhere
   nobody was looking.

     node tests/invariants.mjs                 build tests/fixture.typ and check it
     node tests/invariants.mjs path/to/deck    check a deck that is already built:
                                               the bundle's directory, index.html and frames/

   The fixture run needs `typst` on PATH; if its packages live outside the
   default package directory, set TYPST_PACKAGE_PATH as for a manual build.
   Checking an existing deck never builds or compiles a document. A deck is
   opened over HTTP, from a server started here: its page reads its frames'
   files, which a browser allows only over HTTP(S). */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { open } from "./cdp.mjs";
import { rapidInput } from "./input.mjs";
import { serve } from "./serve.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/* ── saying what held and what did not ──────────────────────────────── */
const results = [];
/* `ok` may also be "n/a": a property this deck has nothing to test it with. It
   is reported as such instead of counting as a pass, since a check that never
   ran did not hold. */
const check = (name, ok, detail = "") => results.push({ name, ok: ok === "n/a" ? ok : !!ok, detail });
const same = (name, got, want) =>
  check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

/* Where dist/ puts the package (the version the build reads from
   typst.toml), and the version of tween that package imports (from the import
   the package's modules write, which tween's own manifest need not agree with). Asked only
   when something is compiled here: checking a deck that is already built
   needs neither. */
const VERSION = async () => (await import("../build.mjs")).version();
/* the package's Typst source, every module of it */
const sources = () => readdirSync(join(ROOT, "typst")).filter(name => name.endsWith(".typ"))
  .map(name => readFileSync(join(ROOT, "typst", name), "utf8")).join("\n");
const TWEEN = () => /@local\/tween:([0-9.]+)/.exec(sources())?.[1];
const PATHMODE = !!process.argv[2];
/* Existing decks need not contain the fixture's examples. In fixture mode a
   missing example is a failure, so only path mode may skip a prerequisite. */
const unavailable = () => PATHMODE ? "n/a" : false;
const applicable = (available, names, detail) => {
  if (available || !PATHMODE) return true;
  for (const name of names) check(name, "n/a", detail);
  return false;
};

/* What the compiler's own trace (`--timings`) says: how many times it laid
   the document out (each pass is a span of its own, `iter (n)`, whatever the
   target), and how many function calls it evaluated, which is the work,
   counted rather than timed. */
const traced = file => {
  const all = JSON.parse(readFileSync(file, "utf8"));
  const events = (all.traceEvents ?? all).filter(event => event.ph === "X" || event.ph === "B");
  const count = name => events.filter(event => event.name === name).length;
  return { passes: new Set(events.filter(event => /^iter \(\d+\)$/.test(event.name)).map(event => event.name)).size,
           calls: count("func call") };
};

/* A deck for the browser: one compile, a bundle, in a directory. */
const bundle = (source, out, ...flags) => spawnSync("typst",
  ["compile", ...flags, "--features", "bundle,html", "--format", "bundle", source, out], { encoding: "utf8" });

/* ── the deck under test ────────────────────────────────────────────── */
const build = async () => {
  /* the fixture imports the package in dist/: built first, or it tests
     whatever that was the last time someone ran the build */
  await (await import("../build.mjs")).build();
  const scratch = mkdtempSync(join(tmpdir(), "vit-fixture-"));
  const out = join(scratch, "fixture"), trace = join(scratch, "trace.json");
  const run = bundle(join(ROOT, "tests/fixture.typ"), out, "--root", ROOT, "--timings", trace);
  const said = run.stderr ?? "";
  if (run.status !== 0) {
    process.stderr.write(said || String(run.error?.message ?? ""));
    throw new Error("the fixture did not compile");
  }
  /* A deck that does not settle is a deck whose counts, queries and step
     indicators are one introspection round stale, and the HTML it produces is
     wrong in ways nothing below would notice. It is a failure, not a note. */
  const unsettled = said.split("\n").filter(line => /did not converge|did not stabilize/.test(line));
  if (unsettled.length) {
    process.stderr.write(said);
    throw new Error("the fixture did not settle: " + unsettled[0].trim());
  }
  /* Two passes is the floor for a document that asks anything at all, and the
     package is written so that nothing it does adds a third: a third here is a
     record reading an answer, a region laid out twice, or something moved
     with what was read inside it. Both targets: the PDF is laid out by other
     code (nothing is placed by a browser there). */
  const paperTrace = join(scratch, "paper.json");
  const printed = spawnSync("typst", ["compile", "--root", ROOT, "--timings", paperTrace,
    join(ROOT, "tests/fixture.typ"), join(scratch, "fixture.pdf")], { encoding: "utf8" });
  const web = traced(trace).passes, print = printed.status === 0 ? traced(paperTrace).passes : null;
  check("the fixture settles in two layout passes, in the browser and on paper",
    web === 2 && print === 2 && !/did not converge/.test(printed.stderr ?? ""),
    `bundle ${web}, pdf ${print ?? (printed.stderr ?? "").split("\n")[0]}`);
  /* A region is laid out once, so a counter stepped inside a mark counts once:
     paper and browser have to answer the same on the page after. A second
     layout of the region would be in the document a second time, and the
     browser would say one more. The bundle lays the deck out twice, once for
     the frames and once for the HTML, and only the first holds the frames. */
  /* what the fixture recorded under a label, as one target lays it out */
  const recorded = (target, label) => {
    const query = spawnSync("typst", ["eval", "--root", ROOT, "--features", "bundle,html", "--target", target,
      "--format", "json", "--in", join(ROOT, "tests/fixture.typ"), `query(<${label}>).map(it => it.value)`],
      { encoding: "utf8" });
    return query.status === 0 ? JSON.stringify(JSON.parse(query.stdout)) : "error: " + (query.stderr ?? "").split("\n")[0];
  };
  const [paper, browser] = [recorded("paged", "vit-fixture-count"), recorded("bundle", "vit-fixture-count")];
  check("a counter stepped inside a mark counts once, on paper and in the browser",
    paper === "[1]" && browser === "[1]", `paper ${paper}, browser ${browser}`);
  /* What differs between the browser and paper (`medium`) is a field the deck
     sets for every frame of a bundle at once: there the frame and its notes
     take the browser's side, and the PDF, which draws no notes, the paper's,
     in the passes counted above. */
  const [paperSide, browserSide] = [recorded("paged", "vit-fixture-medium"), recorded("bundle", "vit-fixture-medium")];
  check("the browser deck takes the browser's side of `medium`, in a frame and in the notes, and the PDF the paper's",
    paperSide === '["paper"]' && browserSide === '["browser","browser"]', `paper ${paperSide}, browser ${browserSide}`);
  /* How many pages the deck has (`page-count`) is counted as the pages are laid
     out, not read off a page, where in the browser a document counts only its
     own: a frame and its notes say the same as paper, which draws no notes, in
     the passes counted above. The pages are the frames' files' first numbers. */
  const pageTotal = Math.max(...readdirSync(join(out, "frames"))
    .filter(name => /^\d+\.\d+\.svg$/.test(name)).map(name => Number(name.split(".")[0])));
  const [paperTotal, browserTotal] = [recorded("paged", "vit-fixture-pages"), recorded("bundle", "vit-fixture-pages")];
  check("`page-count` is how many pages the deck has, on a frame and in the notes, on paper and in the browser",
    paperTotal === `[${pageTotal}]` && browserTotal === `[${pageTotal},${pageTotal}]`,
    `paper ${paperTotal}, browser ${browserTotal}, pages ${pageTotal}`);
  return out;
};
/* The deck: its directory, its page, and the drawings of its frames (read for
   what only they carry, the labels the SVG export writes). */
const file = process.argv[2] ? resolve(process.argv[2]).replace(/\/index\.html$/, "") : await build();
const html = readFileSync(join(file, "index.html"), "utf8");
const drawings = readdirSync(join(file, "frames")).map(name => readFileSync(join(file, "frames", name), "utf8")).join("\n");
const served = await serve(file);
const address = served.url("index.html");

/* ── what the two sides agree on, read from the source ───────────────
   These need no browser: they are the Typst side and the JS side being asked
   to show the same vocabulary. A control the document emits and nobody binds
   is silent at runtime, which is why it is checked here. */

/* the keys of a `const NAME = { … }` table, at its top level */
const topKeys = (source, declaration) => {
  const at = source.indexOf(declaration);
  if (at < 0) return null;
  let index = source.indexOf("{", at), depth = 0;
  const keys = [];
  for (; index < source.length; index++) {
    const character = source[index];
    if (character === "{") { depth++; continue; }
    if (character === "}") { if (--depth === 0) break; continue; }
    if (depth === 1) {
      const match = /^(?:([A-Za-z_$][\w$]*)|["']([\w-]+)["'])\s*:/.exec(source.slice(index));
      if (match && /[{,\s]/.test(source[index - 1] ?? "")) { keys.push(match[1] ?? match[2]); index += match[0].length - 1; }
    }
  }
  return keys;
};

/* the deck and the chrome, since it is the chrome that binds the controls */
const player = ["web/runtime.js", "web/chrome.js"].map(path => readFileSync(join(ROOT, path), "utf8")).join("\n");
const librarySource = sources();
/* the deck carries its own scripts and stylesheet inline, and those mention the
   very attribute names being looked for, so the markup is read on its own */
const markup = html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "");
const attributes = name => [...new Set([...markup.matchAll(new RegExp(`data-${name}="([^"]*)"`, "g"))].map(match => match[1]))];

{
  /* The prose in the stylesheets is for whoever reads them; a deck carries the
     rules and nothing else. */
  const sheet = /<style id="vit-style">([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
  const comments = (sheet.match(/\/\*/g) ?? []).length;
  check("the stylesheet ships rules, not prose", sheet.length > 0 && comments === 0,
    `${comments} comments in ${sheet.length} bytes`);
}

{
  /* The deck's own constants. What the page is, its size and its fill, is the
     drawings' to say and is not repeated here (the browser reads the size off
     them, checked below). */
  const tokens = /:root\{([^}]*)\}/.exec(html)?.[1] ?? "";
  const names = [...tokens.matchAll(/--vit-([\w-]+)\s*:/g)].map(match => match[1]);
  const need = ["duration", "easing"], repeated = ["page", "width", "height"].filter(token => names.includes(token));
  check("the deck's constants reach the stylesheet, and the page's are left to the drawings",
    need.every(token => names.includes(token)) && repeated.length === 0,
    `:root has ${names.length} tokens, missing ${need.filter(token => !names.includes(token)).join(" ") || "none"}, repeated ${repeated.join(" ") || "none"}`);
}
{
  const bound = topKeys(player, "const acts = {");
  const emitted = attributes("act").filter(action => action !== "reset");   // reset is the panel's own
  check("every toolbar button the document emits is bound",
    emitted.every(action => bound?.includes(action)),
    `emitted ${emitted.join(" ")}; bound ${bound?.join(" ")}`);
}
{
  const dials = topKeys(player, "const DIALS = {");
  const emitted = attributes("set");
  const outs = attributes("out");
  check("every settings control the document emits has a dial",
    emitted.every(setting => dials?.includes(setting)), `emitted ${emitted.join(" ")}; dials ${dials?.join(" ")}`);
  check("every readout names a control that exists", outs.every(readout => emitted.includes(readout)), outs.join(" "));
}
{
  /* What the deck itself says, for the runtime to read back. A value the Typst
     side stops writing, or writes in another shape, is a player that quietly
     falls back to a default. */
  const deck = /<div class="vit-deck"([^>]*)>/.exec(markup)?.[1] ?? "";
  const attribute = name => new RegExp(`data-${name}="([^"]*)"`).exec(deck)?.[1];
  const shape = {
    duration: value => /^\d+$/.test(value),
    easing: value => value?.split(" ").length === 4 && value.split(" ").every(part => !Number.isNaN(+part)),
    theme: value => ["auto", "light", "dark"].includes(value),
    version: value => /^\d+\.\d+\.\d+$/.test(value),
  };
  const wrong = Object.entries(shape).filter(([name, ok]) => !ok(attribute(name))).map(([name]) => `${name}=${attribute(name)}`);
  check("the deck says what the runtime reads off it", wrong.length === 0, wrong.join(" "));

  const frames = [...markup.matchAll(/<section class="vit-slide"([^>]*)>/g)].map(match => match[1]);
  const bad = frames.filter(frame =>
    /data-transition/.test(frame) && !/data-transition="(enter-[\w-]+ leave-[\w-]+)( [\w-]+)*"/.test(frame));
  check("and every frame says how it comes in",
    frames.length > 0 && bad.length === 0, `${frames.length} frames, ${bad.length} malformed`);

  /* How far each frame steps is one list on the deck, in document order: a page
     that stated its own frames' counts would be putting the answer to a query
     into what another query reads, which costs the document a pass. */
  const steps = (attribute("steps") ?? "").split(" ").filter(Boolean);
  check("and the deck says how far every frame steps",
    steps.length === frames.length && steps.every(step => /^\d+$/.test(step)),
    `${steps.length} counts for ${frames.length} frames: ${steps.join(" ")}`);
}

{
  /* An effect is written for the page, and the page's snapshot is root while
     presenting and `vit-page` at the desk, so every rule an effect keys on
     has to name both. One that names only root plays on the screen and not in
     the box, which is how a cross-fade there stopped holding its old side and
     dipped. (The mode zoom's own rules and `boxed` are keyed on those types
     instead, and mean root alone.) */
  const sheet = /<style id="vit-style">([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
  const orphans = [...sheet.matchAll(/([^{}]*)\{[^{}]*\}/g)]
    .map(match => match[1].trim())
    .filter(selector => /active-view-transition-type\((?:enter|leave|set)-/.test(selector))
    .filter(selector => /::view-transition-(?:old|new)\(root\)/.test(selector) && !selector.includes("(vit-page)"));
  check("an effect names the page, whichever snapshot the page is",
    sheet.length > 0 && orphans.length === 0, orphans.slice(0, 2).join(" | "));
}

{
  const list = /#let transitions = \(([^)]*)\)/.exec(librarySource)?.[1] ?? "";
  const names = [...list.matchAll(/"([^"]+)"/g)].map(match => match[1]);
  const missing = names.filter(effect => !html.includes(`enter-${effect}`) || !html.includes(`leave-${effect}`));
  check("every effect name has rules in the stylesheet", names.length > 0 && missing.length === 0,
    `${names.length} effects, missing ${missing.join(" ") || "none"}`);
}

/* A speaker view's two previews are this deck in two frames of the
   presenter's window, in its process, and put their drawings in while it is
   idle. A check that times something in that window is about the window, not
   about how long that takes, so it lets them finish first (with `speaker` the
   speaker view's window). */
const PREVIEWS_IN = `
  for (const preview of speaker.document.querySelectorAll('iframe')) {
    const start = performance.now();
    while (performance.now() - start < 20000 && !(preview.contentWindow?.vit
      && Array.from({ length: preview.contentWindow.vit.total }, (_, frame) => frame).every(preview.contentWindow.vitFrames.arrived)))
      await new Promise(resolve => setTimeout(resolve, 100));
  }`;

/* ── and what only the browser can answer ───────────────────────────── */
let model = [], labels = [];
const page = await open({ width: 1280, height: 800, port: 9351, args: ["--disable-popup-blocking"] });
try {
  await page.goto(address, ".vit-deck[data-ready]");
  /* focus events are not delivered to a document the window is not showing */
  await page.send("Page.bringToFront");

  /* Every view transition is instrumented from here on: a capture that fails
     is not a transition that looks wrong, it is no transition at all, and the
     only place it shows is `ready` rejecting. */
  await page.evaluate(`
    window.__vit = { started: 0, failed: [] };
    const real = window.__real = document.startViewTransition.bind(document);
    document.startViewTransition = options => {
      window.__vit.started++;
      const transition = real(options);
      transition.ready.catch(error => window.__vit.failed.push({ why: String(error && error.message || error), types: [...(options.types || [])], mode: document.documentElement.dataset.mode }));
      return transition;
    };
    window.__settle = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds ?? 260));
    /* Reaching for the toolbar and giving up on it, as the browser reports it:
       the pointer arriving on the patch of page under the toolbar, or on
       anything else. */
    /* whether the toolbar is out; CSS decides it, so this asks CSS */
    window.__barOut = () => +getComputedStyle(document.querySelector('.vit-bar')).opacity === 1;
    window.__reach = yes => {
      const element = document.querySelector(yes ? '.vit-reach' : '.vit-deck');
      element?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    };
    /* Two waits, and a check has to mean one of them. __move is the move being
       announced: the new position is in the DOM and its animation is about to
       run, which is what counts a press. __done is the move having finished
       moving. A check that only wants to be somewhere waits for the second:
       waiting for the first and carrying on overtakes the transition, which is
       a thing the player has to survive but not a thing to do by accident in
       the middle of measuring something else. */
    window.__move = action => new Promise(resolve => {
      const deck = document.querySelector('.vit-deck');
      let done = false;
      const finish = () => { if (done) return; done = true; deck.removeEventListener('vit:move-here', finish); resolve(); };
      deck.addEventListener('vit:move-here', finish);
      action();
      setTimeout(finish, 1500);   // a press with nowhere to go announces nothing
    });
    /* the move is announced when the new position is in the DOM; this waits
       until it has finished moving, which is when what plays by itself may */
    window.__done = action => new Promise(resolve => {
      const deck = document.querySelector('.vit-deck');
      let done = false;
      const finish = () => { if (done) return; done = true; deck.removeEventListener('vit:move-done', finish); resolve(); };
      deck.addEventListener('vit:move-done', finish);
      action();
      setTimeout(finish, 4000);
    });
    window.__steps = () => (document.querySelector('.vit-deck').dataset.steps || '')
      .split(' ').filter(Boolean).map(Number);
    window.__stepOf = slide => window.__steps()[[...document.querySelectorAll('.vit-deck .vit-slide')].indexOf(slide)] || 0;
    window.__model = () => [...document.querySelectorAll('.vit-deck .vit-group')].map((group, index) => {
      const frames = [...group.querySelectorAll('.vit-slide')].map(slide => window.__stepOf(slide));
      const positions = frames.reduce((total, steps) => total + steps + 1, 0);
      return { page: index + 1, frames: frames.length, positions,
               labels: frames.flatMap((steps, frame) => Array.from({length: steps + 1}, (_, step) => step))
                 .map((_, position) => positions > 1 ? \`\${index + 1}.\${position + 1}\` : String(index + 1)) };
    });
    return 1;`);

  /* How big a page is, the drawings say: the stage takes the first one's
     viewBox, written in front of the stylesheet, so the copy of it the speaker
     view makes has it too. */
  {
    const size = await page.evaluate(`
      const box = document.querySelector('.vit-page > svg').getAttribute('viewBox').trim().split(/\\s+/);
      const style = getComputedStyle(document.documentElement);
      return { box: [box[2], box[3]],
        computed: [style.getPropertyValue('--vit-width').trim(), style.getPropertyValue('--vit-height').trim()],
        sheet: document.getElementById('vit-style').textContent.startsWith(':root{--vit-width:' + box[2] + ';--vit-height:' + box[3] + ';}') };`);
    check("the stage takes the page's size from the drawings",
      JSON.stringify(size.computed) === JSON.stringify(size.box) && size.sheet, JSON.stringify(size));
  }

  /* Read while presenting: at the desk one frame is not in the deck at all
     (see "every frame is in the deck", below). */
  model = await page.evaluate("window.vit.mode = 'present'; await window.__settle(400); return window.__model();");
  labels = model.flatMap(group => group.labels);
  const frameCount = model.reduce((total, group) => total + group.frames, 0);

  /* the position sequence: one press is one notch, and every notch is where
     the address bar said it would be */
  {
    const walk = await page.evaluate(`
      window.vit.mode = 'present';
      await window.__move(() => { location.hash = '#1'; });
      const forward = [];
      for (let press = 0; press < ${labels.length}; press++) { forward.push(location.hash.slice(1)); await window.__move(window.vit.next); }
      const back = [];
      for (let press = 0; press < ${labels.length}; press++) { back.push(location.hash.slice(1)); await window.__move(window.vit.prev); }
      return { forward, back };`);
    same("one press is one position, forward", walk.forward, labels);
    same("and the same sequence back", walk.back, [...labels].reverse());
  }

  /* the address bar is a position, both ways */
  {
    const trip = await page.evaluate(`
      const out = [];
      for (const label of ${JSON.stringify(labels)}) {
        await window.__move(() => { location.hash = '#' + label; });
        out.push(location.hash.slice(1));
      }
      return out;`);
    same("every label is a place the address bar can name", trip, labels);
  }

  /* Where several pages are on screen a key is on all of them at once, and a
     name that is not unique is a capture that fails. */
  for (const mode of ["present", "desk", "overview"]) {
    const duplicates = await page.evaluate(`
      window.vit.mode = ${JSON.stringify(mode)};
      await window.__settle(400);
      const by = new Map();
      for (const element of document.querySelectorAll('*')) {
        const name = getComputedStyle(element).viewTransitionName;
        /* a name on something that is not rendered is not captured, so it
           cannot collide; what is counted is what the capture would see */
        if (!name || name === 'none' || !element.getClientRects().length) continue;
        by.set(name, (by.get(name) ?? 0) + 1);
      }
      return [...by].filter(([, count]) => count > 1);`);
    check(`no name is used twice · ${mode}`, duplicates.length === 0, duplicates.map(([name, count]) => `${name}×${count}`).join(" "));
  }

  /* Empty off-screen stands still reserve the thumbnail's size. Visible or
     explicitly previewed thumbnails must hold the complete page, and filling
     a stand must not move the next thumbnail under the reader's pointer. */
  for (const mode of ["desk", "overview"]) {
    const bad = await page.evaluate(`
      window.vit.mode = ${JSON.stringify(mode)};
      await window.__settle(400);
      const thumbnails = [...document.querySelectorAll('.vit-rail .vit-thumb')];
      const boxes = thumbnail => [...thumbnail.children].filter(child => getComputedStyle(child).display !== 'none'
        && !child.matches('.vit-cap, .vit-dots'));
      const topOf = thumbnail => thumbnail && Math.round(thumbnail.getBoundingClientRect().y);
      const visible = thumbnail => {
        const bounds = thumbnail.getBoundingClientRect(), rail = document.querySelector('.vit-rail').getBoundingClientRect();
        return bounds.right > Math.max(0, rail.left) && bounds.left < Math.min(innerWidth, rail.right)
          && bounds.bottom > Math.max(0, rail.top) && bounds.top < Math.min(innerHeight, rail.bottom);
      };
      const groups = [...document.querySelectorAll('.vit-deck .vit-group')];
      const frames = [...document.querySelectorAll('.vit-deck .vit-slide')];
      const bad = [];
      for (const [index, thumbnail] of thumbnails.entries()) {
        const dots = [...thumbnail.querySelectorAll('.vit-dots i')];
        const below = thumbnails[index + 1], restingTop = topOf(below);
        const restingBox = thumbnail.querySelector('.vit-stand').getBoundingClientRect();
        for (const hover of [null, ...dots.keys()]) {
          if (hover === null) thumbnail.querySelector('.vit-dots')?.dispatchEvent(new PointerEvent('pointerleave'));
          else dots[hover].dispatchEvent(new PointerEvent('pointerenter'));
          await new Promise(resolve => requestAnimationFrame(resolve));
          const box = boxes(thumbnail);
          if (box.length !== 1) bad.push({ page: index + 1, hover, boxes: box.length });
          else {
            const stand = box[0], bounds = stand.getBoundingClientRect();
            if (Math.abs(bounds.width - restingBox.width) > 1 || Math.abs(bounds.height - restingBox.height) > 1)
              bad.push({ page: index + 1, hover, resized: [bounds.width, bounds.height] });
            if (hover !== null || visible(thumbnail)) {
              const frame = hover !== null ? dots[hover].vitPosition.frame
                : groups[index].contains(frames[window.vit.index]) ? window.vit.index
                : frames.indexOf([...groups[index].querySelectorAll('.vit-slide')].at(-1));
              const pageElement = frames[frame].querySelector('.vit-page');
              const expected = 1 + [...pageElement.querySelectorAll('[data-vit-at]')].filter(mark => mark.querySelector(':scope > svg')).length;
              const uses = [...stand.querySelectorAll(':scope > use')];
              if (uses.length !== expected || stand.dataset.shows?.split(':')[0] !== String(frame)
                || uses.some(use => !document.getElementById(use.getAttribute('href')?.slice(1))))
                bad.push({ page: index + 1, hover, frame, uses: uses.length, expected, shows: stand.dataset.shows });
            }
          }
          if (below && topOf(below) !== restingTop) bad.push({ page: index + 1, hover, moved: topOf(below) - restingTop });
        }
        thumbnail.querySelector('.vit-dots')?.dispatchEvent(new PointerEvent('pointerleave'));
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
      return bad;`);
    check(`one picture per thumbnail, and it stays put · ${mode}`, bad.length === 0, JSON.stringify(bad));
  }

  /* A thumbnail's border goes round the page: the inside has the page's
     proportions, so the page fills it edge to edge. Given to the border box,
     the ratio left the inside two pixels short each way, wider than the page,
     and the page, fitted to its height, left a strip of the rail's ground
     down either side (0.78 px each, whatever the size). A preview in the
     speaker view (`.vit-mirror`) is a frame with a border too: the inside of
     its border is the viewport of the deck in it. */
  for (const mode of ["desk", "overview"]) {
    const fill = await page.evaluate(`
      window.vit.mode = ${JSON.stringify(mode)};
      await window.__settle(400);
      let checked = 0;
      const bad = [];
      for (const stand of document.querySelectorAll('.vit-rail .vit-stand[viewBox]')) {
        const bounds = stand.getBoundingClientRect();
        if (!bounds.width || bounds.bottom < 0 || bounds.top > innerHeight) continue;
        const style = getComputedStyle(stand), matrix = stand.getScreenCTM();
        const [, , width, height] = stand.getAttribute('viewBox').trim().split(/\\s+/).map(Number);
        const inside = [bounds.left + parseFloat(style.borderLeftWidth), bounds.right - parseFloat(style.borderRightWidth),
          bounds.top + parseFloat(style.borderTopWidth), bounds.bottom - parseFloat(style.borderBottomWidth)];
        const drawn = [matrix.e, matrix.e + width * matrix.a, matrix.f, matrix.f + height * matrix.d];
        const gaps = [drawn[0] - inside[0], inside[1] - drawn[1], drawn[2] - inside[2], inside[3] - drawn[3]];
        checked++;
        if (gaps.some(gap => Math.abs(gap) > 0.05)) bad.push({ shows: stand.dataset.shows, gaps: gaps.map(gap => +gap.toFixed(3)) });
      }
      return { checked, bad };`);
    check(`a thumbnail's page fills the inside of its border · ${mode}`, fill.checked > 0 && fill.bad.length === 0, JSON.stringify(fill));
  }
  {
    const preview = await page.evaluate(`
      const frame = Object.assign(document.createElement('iframe'), { className: 'vit-mirror' });
      frame.style.cssText = 'position: fixed; top: 0; left: 0; width: 400px';
      document.body.append(frame);
      const bounds = frame.getBoundingClientRect(), style = getComputedStyle(frame);
      const inside = [bounds.width - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth),
        bounds.height - parseFloat(style.borderTopWidth) - parseFloat(style.borderBottomWidth)];
      frame.remove();
      const root = getComputedStyle(document.documentElement);
      return { inside, page: [root.getPropertyValue('--vit-width'), root.getPropertyValue('--vit-height')].map(Number) };`);
    const [width, height] = preview.inside, [pageWidth, pageHeight] = preview.page;
    check("a preview's inside, within its border, has the page's proportions",
      pageWidth > 0 && pageHeight > 0 && Math.abs(width / height - pageWidth / pageHeight) < 1e-3, JSON.stringify(preview));
  }

  /* Observer delivery is asynchronous. The initial selection, visible rail,
     and overview capture target must already be complete without a callback. */
  {
    const fresh = await open({ width: 1280, height: 800, port: 9468 });
    let result;
    try {
      await fresh.send("Page.addScriptToEvaluateOnNewDocument", { source: `
        window.__io = { observed: 0, delivered: 0 };
        window.IntersectionObserver = class {
          observe() { window.__io.observed++; }
          unobserve() {} disconnect() {} takeRecords() { return []; }
        };` });
      await fresh.goto(address, ".vit-deck[data-ready]");
      result = await fresh.evaluate(`
        const frames = [...vit.deck.querySelectorAll('.vit-slide')];
        const thumbs = [...document.querySelectorAll('.vit-thumb')];
        const info = stand => {
          const frame = Number(stand.dataset.shows?.split(':')[0]);
          const page = frames[frame]?.querySelector('.vit-page');
          const expected = page && 1 + [...page.querySelectorAll('[data-vit-at]')].filter(mark => mark.querySelector(':scope > svg')).length;
          const uses = [...stand.querySelectorAll(':scope > use')];
          return { frame, uses: uses.length, expected, complete: !!page && uses.length === expected
            && uses.every(use => document.getElementById(use.getAttribute('href')?.slice(1))) };
        };
        const idle = async () => {
          const start = performance.now();
          while (vit.moving) {
            if (performance.now() - start > 5000) throw new Error('mode change did not settle');
            await new Promise(resolve => requestAnimationFrame(resolve));
          }
        };
        const initial = info(thumbs[0].querySelector('.vit-stand'));
        const initiallyEmpty = thumbs.filter(thumb => !thumb.querySelector('.vit-stand > use')).length;
        vit.mode = 'overview'; await idle();
        const visible = thumbs.filter(thumb => { const box = thumb.getBoundingClientRect();
          return box.width && box.height && box.right > 0 && box.left < innerWidth && box.bottom > 0 && box.top < innerHeight; });
        const visibleComplete = visible.every(thumb => info(thumb.querySelector('.vit-stand')).complete);
        const target = thumbs.at(-1), stand = target.querySelector('.vit-stand');
        const expectedFrame = frames.indexOf([...vit.deck.querySelectorAll('.vit-group')].at(-1).querySelector('.vit-slide'));
        const captures = [], failed = [], real = document.startViewTransition.bind(document);
        document.startViewTransition = options => {
          captures.push(info(stand));
          const transition = real(options); transition.ready.catch(error => failed.push(String(error)));
          return transition;
        };
        target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await idle();
        return { initial, initiallyEmpty, pages: thumbs.length, observed: window.__io.observed,
          delivered: window.__io.delivered, visible: visible.length, visibleComplete, captures, failed,
          expectedFrame, index: vit.index, mode: vit.mode };`);
      result.errors = fresh.errors;
    } finally { fresh.close(); }
    check("initial and visible thumbnails are complete before the observer notifies",
      result.observed > 0 && result.delivered === 0 && result.initial.complete
        && result.visible > 0 && result.visibleComplete && result.errors.length === 0,
      JSON.stringify(result));
    check("an overview target is complete synchronously before its capture",
      result.captures.length > 0 && result.captures.every(capture => capture.complete && capture.frame === result.expectedFrame)
        && result.failed.length === 0 && result.index === result.expectedFrame && result.mode === "present",
      JSON.stringify(result));
    await page.send("Page.bringToFront");
  }

  /* A real wheel over the desk rail scrolls its own contents. A newly visible
     cold thumbnail must render and receive a click, and remain a complete
     capture target when changing modes from the scrolled position. */
  {
    const fresh = await open({ width: 1280, height: 800, port: 9469 });
    let result;
    try {
      await fresh.goto(address, ".vit-deck[data-ready]");
      const setup = await fresh.evaluate(`
        const idle = async () => {
          const start = performance.now();
          while (vit.moving) {
            if (performance.now() - start > 5000) throw new Error('rail mode change did not settle');
            await new Promise(resolve => requestAnimationFrame(resolve));
          }
        };
        vit.mode = 'desk'; await idle();
        await new Promise(resolve => requestAnimationFrame(resolve));
        const rail = document.querySelector('.vit-rail');
        const thumbs = [...document.querySelectorAll('.vit-thumb')];
        const cold = thumbs.filter(thumb => !thumb.querySelector('.vit-stand > use'));
        const maxScroll = rail.scrollHeight - rail.clientHeight;
        if (maxScroll < rail.clientHeight * 1.5 || !cold.length)
          return { applicable: false, reason: 'requires a rail with cold thumbnails beyond its initial viewport', maxScroll, cold: cold.length };
        const frames = [...vit.deck.querySelectorAll('.vit-slide')];
        const info = thumb => {
          const stand = thumb.querySelector('.vit-stand'), frame = Number(stand.dataset.shows?.split(':')[0]);
          const page = frames[frame]?.querySelector('.vit-page');
          const expected = page && 1 + [...page.querySelectorAll('[data-vit-at]')].filter(mark => mark.querySelector(':scope > svg')).length;
          const uses = [...stand.querySelectorAll(':scope > use')];
          return { frame, complete: !!page && uses.length === expected
            && uses.every(use => document.getElementById(use.getAttribute('href')?.slice(1))) };
        };
        window.__railScroll = { rail, thumbs, cold: new Set(cold), idle, info,
          initialTop: rail.scrollTop, initialHash: location.hash, original: document.startViewTransition,
          captures: [], failed: [] };
        const bounds = rail.getBoundingClientRect();
        return { applicable: true, x: bounds.left + bounds.width * .5,
          y: bounds.top + bounds.height * .5, deltaY: Math.min(maxScroll, rail.clientHeight * 1.7) };`);
      if (!setup.applicable) result = setup;
      else {
        await fresh.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: setup.x, y: setup.y });
        await fresh.send("Input.dispatchMouseEvent", {
          type: "mouseWheel", x: setup.x, y: setup.y, deltaX: 0, deltaY: setup.deltaY,
        });
        const target = await fresh.evaluate(`
          const probe = window.__railScroll, start = performance.now();
          let visible, coldVisible, previousTop = probe.initialTop, stable = 0;
          do {
            await new Promise(resolve => requestAnimationFrame(resolve));
            const rail = probe.rail.getBoundingClientRect();
            visible = probe.thumbs.filter(thumb => { const box = thumb.getBoundingClientRect();
              return box.width && box.height && box.bottom > rail.top && box.top < rail.bottom
                && box.right > rail.left && box.left < rail.right; });
            coldVisible = visible.filter(thumb => probe.cold.has(thumb));
            stable = probe.rail.scrollTop === previousTop ? stable + 1 : 0;
            previousTop = probe.rail.scrollTop;
            if (probe.rail.scrollTop > probe.initialTop && stable >= 3 && coldVisible.length
              && visible.every(thumb => probe.info(thumb).complete)) break;
          } while (performance.now() - start < 4000);
          const rail = probe.rail.getBoundingClientRect();
          const target = coldVisible.find(thumb => { const box = thumb.getBoundingClientRect();
            return box.top >= rail.top && box.bottom <= rail.bottom; });
          const wheel = { moved: probe.rail.scrollTop > probe.initialTop,
            heldDeck: location.hash === probe.initialHash, visible: visible.length,
            complete: visible.every(thumb => probe.info(thumb).complete), coldVisible: coldVisible.length };
          if (!target) return { ready: false, wheel };
          probe.target = target;
          const group = [...vit.deck.querySelectorAll('.vit-group')][probe.thumbs.indexOf(target)];
          const frame = [...vit.deck.querySelectorAll('.vit-slide')].indexOf(group.querySelector('.vit-slide'));
          probe.expected = '#' + vit.label(frame, 0); probe.expectedFrame = frame;
          document.startViewTransition = options => {
            const picture = probe.info(target);
            probe.captures.push({ types: [...(options.types || [])], ...picture });
            const transition = probe.original.call(document, options);
            transition.ready.catch(error => probe.failed.push(String(error)));
            return transition;
          };
          const box = target.getBoundingClientRect(), x = (box.left + box.right) / 2, y = box.top + box.height * .6;
          return { ready: true, wheel, x, y,
            hit: document.elementFromPoint(x, y)?.closest('.vit-thumb') === target };`);
        if (!target.ready) result = { applicable: true, ...target };
        else {
          await fresh.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: target.x, y: target.y });
          await fresh.send("Input.dispatchMouseEvent", { type: "mousePressed", x: target.x, y: target.y, button: "left", clickCount: 1 });
          await fresh.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: target.x, y: target.y, button: "left", clickCount: 1 });
          result = await fresh.evaluate(`
            const probe = window.__railScroll;
            await probe.idle();
            const selected = location.hash === probe.expected && probe.target.classList.contains('is-here');
            vit.mode = 'overview'; await probe.idle();
            const overview = { mode: vit.mode, hash: location.hash, picture: probe.info(probe.target) };
            vit.mode = 'desk'; await probe.idle();
            const box = probe.target.getBoundingClientRect(), rail = probe.rail.getBoundingClientRect();
            return { applicable: true, selected, expected: probe.expected, expectedFrame: probe.expectedFrame,
              overview, desk: { mode: vit.mode, hash: location.hash, picture: probe.info(probe.target),
                visible: box.bottom > rail.top && box.top < rail.bottom },
              captures: probe.captures, failed: probe.failed };`);
          result.wheel = target.wheel; result.hit = target.hit;
        }
      }
      result.errors = fresh.errors;
    } finally {
      try {
        await fresh.evaluate(`
          if (window.__railScroll) document.startViewTransition = window.__railScroll.original;
          delete window.__railScroll; return 1;`);
      } finally { fresh.close(); }
    }
    check("the desk rail scrolls without navigating and newly visible thumbnails can be selected",
      !result.applicable ? unavailable() : result.wheel?.moved && result.wheel.heldDeck
        && result.wheel.coldVisible > 0 && result.wheel.complete && result.hit && result.selected && result.errors.length === 0,
      JSON.stringify(result));
    check("a scrolled selection stays complete through desk and overview captures",
      !result.applicable ? unavailable() : result.overview?.mode === "overview" && result.overview.hash === result.expected
        && result.overview.picture.complete && result.desk?.mode === "desk" && result.desk.hash === result.expected
        && result.desk.picture.complete && result.desk.visible && result.failed.length === 0
        && result.captures.filter(capture => capture.types.includes("overview")).length === 2
        && result.captures.filter(capture => capture.types.includes("overview"))
          .every(capture => capture.complete && capture.frame === result.expectedFrame),
      JSON.stringify(result));
    await page.send("Page.bringToFront");
  }

  /* The deck is up as soon as the frame it opens on is in, and the others come
     in behind it. Held back at the network, they are not in when it lands; a
     move to one of them waits for its drawing, then lands where it was asked to,
     with that frame's marks named and its thumbnail drawn. */
  {
    const fresh = await open({ width: 1280, height: 800, port: 9470 });
    let result;
    try {
      /* Only a few files are asked for at a time, and the next as one comes,
         so once the move is asked for, every file is let through, including
         those asked for after the held ones are. */
      const held = [];
      let releasing = false;
      fresh.on(message => {
        if (message.method !== "Fetch.requestPaused") return;
        const { requestId, request } = message.params;
        if (releasing || /\/frames\/1\.1\.svg$/.test(request.url)) fresh.send("Fetch.continueRequest", { requestId });
        else held.push(requestId);
      });
      await fresh.send("Fetch.enable", { patterns: [{ urlPattern: "*/frames/*" }] });
      await fresh.goto(address, ".vit-deck[data-ready]");
      /* the frame after the first with the most marks, as the table lists them */
      const landed = await fresh.evaluate(`
        const arrived = () => Array.from({ length: vit.total }, (_, frame) => frame).filter(vitFrames.arrived).length;
        const marks = new Map();
        for (const id of Object.keys(vitRegions)) {
          const [frame, label] = id.split(' ');
          if (+frame > 0 && label.startsWith('vit:')) marks.set(+frame, (marks.get(+frame) ?? 0) + 1);
        }
        const [target, count] = [...marks].sort((first, second) => second[1] - first[1])[0] ?? [-1, 0];
        if (count < 2) return { applicable: false, arrived: arrived(), index: vit.index };
        window.__held = { target, done: new Promise(resolve => {
          vit.deck.addEventListener('vit:move-done', resolve, { once: true });
          setTimeout(resolve, 20000);
        }) };
        vit.go(target);
        return { applicable: true, arrived: arrived(), index: vit.index, target };`);
      releasing = true;
      for (const requestId of held.splice(0)) await fresh.send("Fetch.continueRequest", { requestId });
      const moved = !landed.applicable ? null : await fresh.evaluate(`
        await window.__held.done;
        const slide = [...vit.deck.querySelectorAll('.vit-slide')][window.__held.target];
        const marks = [...slide.querySelectorAll('.vit-mark[data-vit-key]')];
        vit.mode = 'desk';
        while (vit.moving) await new Promise(resolve => requestAnimationFrame(resolve));
        await new Promise(resolve => setTimeout(resolve, 100));
        const thumbnail = document.querySelectorAll('.vit-thumb')[[...vit.deck.querySelectorAll('.vit-group')].indexOf(slide.closest('.vit-group'))];
        return { index: vit.index, marks: marks.length, named: marks.every(mark => mark.style.viewTransitionName.startsWith('m-')),
          drawn: !!thumbnail?.querySelector('.vit-stand > use') };`);
      result = { landed, moved, errors: fresh.errors };
    } finally { fresh.close(); }
    check("the deck lands on its first frame before the others are in",
      result.landed.arrived === 1 && result.landed.index === 0, JSON.stringify(result));
    check("and a move to a frame not yet in waits for it, then lands there whole",
      !result.landed.applicable ? unavailable() : result.moved.index === result.landed.target && result.moved.marks > 1
        && result.moved.named && result.moved.drawn && result.errors.length === 0, JSON.stringify(result));
    await page.send("Page.bringToFront");
  }

  /* A deck opened on its last page asks for that page's file first and lands
     as soon as it is in, without waiting for any page before it; the others
     are asked for behind it, the nearest first (how many at once is counted
     on the two-hundred-page deck, below). They come in
     out of document order then, and every drawing that plays itself still
     plays with its own options: the deck says how many of tween's pointers
     each frame takes, so a frame finds its own whatever has come before it. */
  {
    const last = await page.evaluate(`return document.querySelectorAll('.vit-deck .vit-group').length;`);
    const fresh = await open({ width: 1280, height: 800, port: 9471 });
    let result;
    try {
      const held = [], warnings = [];
      let releasing = false;
      const opening = new RegExp(`/frames/${last}\\.1\\.svg$`);
      fresh.on(message => {
        if (message.method === "Runtime.consoleAPICalled" && message.params.type === "warning") {
          warnings.push(message.params.args.map(argument => argument.value ?? "").join(" "));
        }
        if (message.method !== "Fetch.requestPaused") return;
        const { requestId, request } = message.params;
        if (releasing || opening.test(request.url)) fresh.send("Fetch.continueRequest", { requestId });
        else held.push({ requestId, url: request.url });
      });
      await fresh.send("Fetch.enable", { patterns: [{ urlPattern: "*/frames/*" }] });
      await fresh.goto(`${address}#${last}`, ".vit-deck[data-ready]");
      /* what has been asked for behind it, while nothing else is let through */
      await new Promise(resolve => setTimeout(resolve, 300));
      const landed = await fresh.evaluate(`
        const files = [...document.querySelectorAll('.vit-page')].map(page => new URL(page.dataset.src, document.baseURI).href);
        return { frames: files.length, index: vit.index,
          arrived: files.filter((_, frame) => vitFrames.arrived(frame)).length,
          opened: files.indexOf(new URL('frames/${last}.1.svg', document.baseURI).href),
          asked: ${JSON.stringify(held.map(request => request.url))}.map(url => files.indexOf(url)) };`);
      releasing = true;
      for (const { requestId } of held.splice(0)) await fresh.send("Fetch.continueRequest", { requestId });
      const played = await fresh.evaluate(`
        await vitFrames.all();
        return [...document.querySelectorAll('[data-typst-label="tween-play"]')].map(group => ({
          name: group.querySelector('[data-tween]')?.dataset.tween ?? null,
          durations: [...new Set(group.getAnimations({ subtree: true })
            .filter(animation => animation.id === 'tween:play').map(animation => animation.effect.getTiming().duration))],
        }));`);
      result = { landed, played, warnings, errors: fresh.errors };
    } finally { fresh.close(); }
    check("a deck opened on its last page lands there before any page before it is in",
      result.landed.opened > 0 && result.landed.index === result.landed.opened && result.landed.arrived === 1,
      JSON.stringify(result.landed));
    check("and asks for the others behind it, the nearest first",
      result.landed.asked.length > 0
        && result.landed.asked.slice(0, 6).every(frame => frame >= 0 && Math.abs(frame - result.landed.opened) <= 12),
      JSON.stringify(result.landed));
    const durations = new Map(result.played.map(({ name, durations }) => [name, durations.join(" ")]));
    check("drawings that come in out of order each play with their own options",
      result.played.length === 3 && durations.get("") === "800" && durations.get("slow") === "5000" && durations.get("fast") === "300"
        && result.warnings.length === 0 && result.errors.length === 0,
      JSON.stringify(result.played) + " " + JSON.stringify(result.warnings) + " " + JSON.stringify(result.errors));
    await page.send("Page.bringToFront");
  }

  /* A browser may have no idle time to give for as long as the page keeps
     drawing: headless Chrome, with 1400 animations running on the page a deck
     of 389 frames opened on, called no idle callback for as long as it was
     watched, and the deck stayed at its first frame, its rail empty. Here the
     browser's idle callback is replaced, first by one that is never called:
     a drawing asked for (`put`, as a thumbnail asks for its frame's) while its
     file is on its way still goes in as soon as the file comes. Then by one
     that is called only when the timeout it was given runs out, which is all
     such a browser does: the deck still fills. */
  {
    const fresh = await open({ width: 1280, height: 800, port: 9476 });
    let result;
    try {
      const held = [];
      let releasing = false;
      fresh.on(message => {
        if (message.method !== "Fetch.requestPaused") return;
        const { requestId, request } = message.params;
        if (releasing || /\/frames\/1\.1\.svg$/.test(request.url)) fresh.send("Fetch.continueRequest", { requestId });
        else held.push(requestId);
      });
      const never = await fresh.send("Page.addScriptToEvaluateOnNewDocument",
        { source: "window.requestIdleCallback = () => 0;" });
      await fresh.send("Fetch.enable", { patterns: [{ urlPattern: "*/frames/*" }] });
      await fresh.goto(address, ".vit-deck[data-ready]");
      const asked = await fresh.evaluate(`
        window.__wanted = vit.total - 1;
        return { frame: window.__wanted, put: vitFrames.put(window.__wanted), arrived: vitFrames.arrived(window.__wanted) };`);
      releasing = true;
      for (const requestId of held.splice(0)) await fresh.send("Fetch.continueRequest", { requestId });
      const came = await fresh.evaluate(`
        const start = performance.now();
        while (!vitFrames.arrived(window.__wanted) && performance.now() - start < 5000) {
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        return { arrived: vitFrames.arrived(window.__wanted),
          inAll: Array.from({ length: vit.total }, (_, frame) => frame).filter(vitFrames.arrived).length };`);
      await fresh.send("Fetch.disable");
      await fresh.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: never.identifier });
      await fresh.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.requestIdleCallback = (callback, options) =>
        options?.timeout >= 0 ? setTimeout(() => callback({ didTimeout: true, timeRemaining: () => 0 }), options.timeout) : 0;` });
      await fresh.goto(address, ".vit-deck[data-ready]");
      const filled = await fresh.evaluate(`
        const start = performance.now();
        const all = await Promise.race([vitFrames.all().then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 30000))]);
        return { all, total: vit.total, ms: Math.round(performance.now() - start),
          inAll: Array.from({ length: vit.total }, (_, frame) => frame).filter(vitFrames.arrived).length };`);
      result = { asked, came, filled, errors: fresh.errors };
    } finally { fresh.close(); }
    check("a drawing asked for goes in as soon as its file comes, though the browser is never idle",
      result.asked.put === false && result.asked.arrived === false && result.came.arrived && result.errors.length === 0,
      JSON.stringify(result));
    check("and a deck the browser gives no idle time to still fills",
      result.filled.all && result.filled.inAll === result.filled.total && result.errors.length === 0, JSON.stringify(result.filled));
    await page.send("Page.bringToFront");
  }

  /* Choosing the step currently being previewed must commit it before the
     click returns. Leaving the dot afterwards must not restore the old step. */
  {
    const result = await page.evaluate(`
      const frame = window.__steps().findIndex(steps => steps > 0);
      if (frame < 0) return null;
      window.vit.mode = 'desk'; await window.__settle(500);
      await window.__done(() => window.vit.go(frame, 0));
      await window.__settle(200);
      const dot = [...document.querySelectorAll('.vit-rail .vit-dots i')]
        .find(candidate => candidate.vitPosition?.frame === frame && candidate.vitPosition.at === 1);
      if (!dot) return { missingDot: true };
      const read = () => ({ step: window.vit.step, hash: location.hash,
        peek: dot.classList.contains('is-peek'), now: dot.classList.contains('is-now') });
      const before = read(), expected = '#' + window.vit.label(frame, 1);
      dot.dispatchEvent(new PointerEvent('pointerenter'));
      const preview = read();
      dot.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const clicked = read();
      dot.closest('.vit-dots').dispatchEvent(new PointerEvent('pointerleave'));
      const left = read();
      return { before, preview, clicked, left, expected };`);
    const committed = state => state?.step === 1 && state.hash === result.expected && !state.peek && state.now;
    check("clicking a previewed step commits it immediately and survives pointerleave",
      !result ? unavailable() : result.before?.step === 0 && result.preview?.peek
        && committed(result.clicked) && committed(result.left),
      result ? JSON.stringify(result) : "no frame in this deck has animation steps");
  }

  /* The model is an array of frames built once from the DOM; if a mode moves a
     frame out of the deck, every index into it is off by one from then on. */
  {
    const counts = await page.evaluate(`
      const out = {};
      for (const mode of ['present', 'desk', 'overview']) {
        window.vit.mode = mode; await window.__settle(400);
        out[mode] = document.querySelectorAll('.vit-deck .vit-slide').length;
      }
      return out;`);
    const want = model.reduce((total, group) => total + group.frames, 0);
    same("every frame is in the deck, in every mode", counts, { present: want, desk: want, overview: want });
  }

  /* Each drawing keeps its own names, as in its own file. Typst names a glyph
     after its content, so the same glyph has the same id in every drawing,
     and a drawing that defined one again as it went in made the browser
     rebuild every <use> of it on screen. Once every drawing is in, no id in
     them is defined twice, and every reference in one (`href="#…"`,
     `url(#…)`) finds its element in the same frame. */
  {
    const result = await page.evaluate(`
      await vitFrames.all();
      while (vit.moving) await new Promise(resolve => requestAnimationFrame(resolve));
      const slides = [...vit.deck.querySelectorAll('.vit-slide')];
      const ids = slides.flatMap(slide => [...slide.querySelectorAll('[id]')].map(element => element.id));
      let references = 0;
      const astray = [];
      slides.forEach((slide, frame) => {
        for (const element of slide.querySelectorAll('*')) for (const { name, value } of element.attributes) {
          const id = /^(xlink:)?href$/.test(name) && value.startsWith('#') ? value.slice(1) : /url\\(#([^)]+)\\)/.exec(value)?.[1];
          if (!id) continue;
          references++;
          if (document.getElementById(id)?.closest('.vit-slide') !== slide) astray.push(frame + ': ' + name + '=' + value);
        }
      });
      return { ids: ids.length, twice: ids.length - new Set(ids).size, references, astray: astray.length, first: astray.slice(0, 3) };`);
    check("every drawing keeps its own names, and what it refers to is in its own frame",
      result.ids > 0 && result.references > 0 && result.twice === 0 && result.astray === 0, JSON.stringify(result));
  }

  /* A picture passed through (`passthrough`) is a file of the bundle beside
     the frames, its bytes as they were given, written once however many
     frames show it, and nothing of it is in a frame's own file: a frame holds
     its box. The browser puts it into each drawing as the drawing goes in, so
     the two are first shown together, at the place and the size the same
     picture has when a frame embeds it as an `image`. */
  if (applicable(drawings.includes('data-typst-label="vit-asset:fixture-picture.svg"'), [
    "a picture passed through is one file of the bundle, as it was given, and in no frame's file",
    "and goes in with the drawing that shows it, first shown with it",
    "where an image of it would be, at the same size",
  ], "requires tests/fixture.typ")) {
    const given = readFileSync(join(ROOT, "tests/passthrough.svg"));
    let written = null;
    try { written = readFileSync(join(file, "assets", "fixture-picture.svg")); } catch { }
    const frames = readdirSync(join(file, "frames")).map(name => readFileSync(join(file, "frames", name), "utf8"));
    const showing = frames.filter(text => text.includes('data-typst-label="vit-asset:fixture-picture.svg"'));
    check("a picture passed through is one file of the bundle, as it was given, and in no frame's file",
      written !== null && Buffer.compare(written, given) === 0 && showing.length === 2
        && showing.every(text => !text.includes("data:image/svg+xml")) && frames.some(text => text.includes("data:image/svg+xml")),
      JSON.stringify({ written: written?.length ?? null, given: given.length, showing: showing.length }));

    /* every drawing that shows it, as it goes in, and at the next frame the
       browser draws */
    const fresh = await open({ width: 1280, height: 800, port: 9475 });
    let together;
    try {
      await fresh.send("Page.addScriptToEvaluateOnNewDocument", { source: `
        window.__pictures = [];
        document.addEventListener('vit:frame', ({ detail: { frame } }) => {
          const boxes = [...document.querySelectorAll('.vit-page')[frame].querySelectorAll('[data-typst-label^="vit-asset:"]')];
          if (boxes.length) requestAnimationFrame(() => window.__pictures.push({ frame, boxes: boxes.length,
            filled: boxes.filter(box => box.querySelector('svg')).length }));
        });` });
      await fresh.goto(address, ".vit-deck[data-ready]");
      together = await fresh.evaluate(`await vitFrames.all();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return { pictures: window.__pictures, errors: 0 };`);
      together.errors = fresh.errors;
    } finally { fresh.close(); }
    check("and goes in with the drawing that shows it, first shown with it",
      together.pictures.length === 2 && together.pictures.every(entry => entry.boxes === 1 && entry.filled === 1)
        && together.errors.length === 0, JSON.stringify(together));

    const placed = await page.evaluate(`
      window.vit.mode = 'present'; await window.__settle(300);
      await vitFrames.all();
      const slides = [...vit.deck.querySelectorAll('.vit-slide')];
      const passed = slides.findIndex(slide => slide.querySelector('[data-typst-label="vit-asset:fixture-picture.svg"]'));
      const embedded = slides.findIndex(slide => slide.querySelector('.vit-page > svg image'));
      if (passed < 0 || embedded < 0) return null;
      const box = element => { const { x, y, width, height } = element.getBoundingClientRect(); return [x, y, width, height]; };
      await window.__done(() => vit.go(passed, 0)); await window.__settle(200);
      const through = box(slides[passed].querySelector('[data-typst-label="vit-asset:fixture-picture.svg"] svg'));
      await window.__done(() => vit.go(embedded, 0)); await window.__settle(200);
      const image = box(slides[embedded].querySelector('.vit-page > svg image'));
      return { through, image };`);
    check("where an image of it would be, at the same size",
      placed !== null && placed.through.every((value, index) => Math.abs(value - placed.image[index]) <= 0.5),
      JSON.stringify(placed));
  }

  /* Asking for a frame's animations brings the whole document's style up to
     date, so a move asks only the two frames it is between, and only one
     with something in it that runs by itself (a playing drawing, a
     `waapi-anim`) or steps of its own to cut short: a move onto such a frame
     asks, a move between two frames with neither asks nothing. */
  if (applicable(frameCount > 1, [
    "navigation enumerates animations only on the old and new frames",
    "and none between frames where nothing runs by itself",
  ], "requires at least two frames")) {
    const result = await page.evaluate(`
      window.vit.mode = 'present'; await window.__settle(400);
      await vitFrames.all();
      const slides = [...vit.deck.querySelectorAll('.vit-slide')];
      const runs = slides.map(slide => !!slide.querySelector('[data-typst-label="tween-play"], waapi-anim'));
      const steps = (vit.deck.dataset.steps || '').split(' ').filter(Boolean).map(Number);
      const quiet = frame => !runs[frame] && !steps[frame];
      const onto = runs.findIndex((run, frame) => frame > 0 && run);
      const still = slides.findIndex((_, frame) => frame > 0 && quiet(frame) && quiet(frame - 1));
      const original = Element.prototype.getAnimations;
      const count = async to => {
        await window.__done(() => vit.go(to - 1, 0));
        const calls = [];
        Element.prototype.getAnimations = function(...args) {
          const frame = slides.indexOf(this.closest('.vit-slide'));
          if (frame >= 0) calls.push(frame);
          return original.apply(this, args);
        };
        try {
          await window.__done(() => vit.go(to, 0));
          await window.__settle(100);
        } finally { Element.prototype.getAnimations = original; }
        return { to, calls: calls.length, queried: [...new Set(calls)] };
      };
      return { frames: slides.length, onto: onto < 0 ? null : await count(onto), still: still < 0 ? null : await count(still) };`);
    const { onto, still } = result;
    check("navigation enumerates animations only on the old and new frames",
      !onto ? unavailable() : onto.calls > 0 && onto.calls <= 16 && onto.queried.every(frame => frame === onto.to - 1 || frame === onto.to),
      JSON.stringify(result));
    check("and none between frames where nothing runs by itself",
      !still ? unavailable() : still.calls === 0, JSON.stringify(result));
  }

  /* Measure the working set, not a machine-dependent time budget. A long
     jump must restore the original nodes before either capture needs them. */
  if (applicable(frameCount >= 5, ["presentation keeps only adjacent drawings and restores the same SVG on a jump"],
    "requires at least five frames")) {
    const result = await page.evaluate(`
      vit.mode = 'present'; await window.__settle(400);
      await vitFrames.all();
      const pages = [...vit.deck.querySelectorAll('.vit-page')];
      const drawings = pages.map(page => page.querySelector(':scope > svg'));
      const first = vit.index === 1 ? pages.length - 2 : 1;
      const other = first === 1 ? pages.length - 2 : 1;
      const checks = [];
      for (const target of [first, other, first]) {
        await window.__done(() => vit.go(target, 0));
        await window.__settle(250);
        const attached = drawings.flatMap((svg, index) => svg?.isConnected ? [index] : []);
        const active = vit.deck.querySelector('.vit-slide.is-active .vit-page > svg');
        const hidden = pages[target + 1].closest('.vit-slide');
        checks.push({ target, attached, same: active === drawings[target],
          hidden: getComputedStyle(hidden).visibility === 'hidden'
            && [...hidden.querySelectorAll('.vit-mark')].every(mark => getComputedStyle(mark).viewTransitionName === 'none') });
      }
      await vitFrames.all();
      return { checks, restored: drawings.every((svg, i) => svg && svg.parentNode === pages[i]) };`);
    check("presentation keeps only adjacent drawings and restores the same SVG on a jump",
      result.restored && result.checks.every(({ attached, target, same, hidden }) =>
        same && hidden && attached.join() === [target - 1, target, target + 1].join()), JSON.stringify(result));
  }

  /* Where a region sits on its page is worked out when the document is
     compiled, from the layout, and written into the element. Nothing in the
     browser measures it any more, so nothing else can put it right: if the
     compiler answered zero to the positions inside its frames, or a layer of a
     stack were placed anywhere but where its copy was laid out, this is the only thing that
     notices. Reading the attribute back would compare a constant with itself,
     so these ask what the page actually shows. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'present'; await window.__settle(400);
      const out = { marks: 0, noAt: 0, off: [], at: [], ink: [], empty: [] };
      // Only the frame on stage has a size, so walk them, and wait for each
      // move to finish: a page in the middle of a view transition is out of the
      // live rendering and measures as nothing.
      for (let frame = 0; frame < window.vit.total; frame++) {
        if (window.vit.index !== frame) await window.__done(() => window.vit.go(frame));
        await window.__settle(120);
        const pageElement = document.querySelector('.vit-slide.is-active .vit-page');
        const box = pageElement?.getBoundingClientRect();
        const drawing = pageElement?.querySelector(':scope > svg');
        if (!box?.width || !drawing) continue;
        const [, , viewWidth, viewHeight] = drawing.getAttribute('viewBox').split(' ').map(Number);
        // every region's element, a nested one too (inside an animated
        // element, which carries it)
        for (const mark of pageElement.querySelectorAll('.vit-mark')) {
          out.marks++;
          const said = mark.dataset.vitAt;
          if (!said) { out.noAt++; continue; }
          out.at.push(frame + ':' + said);
          /* A declaration's host is where it starts, and only that: an element
             that runs along a path is put on the path by the runtime, which
             writes its own left and top. So this asks the marks, whose position
             nothing in the browser is allowed to touch. The box is where it was
             laid out rather than where it is drawn, since a region in the middle
             of a transition carries a transform. */
          if (!mark.dataset.vitKey) continue;
          const [x, y] = said.split(' ').map(Number);
          // offset from the page, through the element it is nested in if any
          let offsetX = 0, offsetY = 0, element = mark;
          while (element && element !== pageElement) { offsetX += element.offsetLeft; offsetY += element.offsetTop; element = element.offsetParent; }
          const distance = element === pageElement
            ? Math.max(Math.abs(offsetX - box.width * x / viewWidth), Math.abs(offsetY - box.height * y / viewHeight))
            : Infinity;
          if (distance > 1.5) out.off.push(mark.dataset.vitKey + ' by ' + distance.toFixed(2) + 'px');
          /* The ink is moved into the element, not drawn again, and the
             element's viewBox is what cuts it out of the page's coordinates:
             a viewBox given the wrong corner leaves the element placed right
             and its ink drawn back where the page had it. The centre of the
             ink's own box, in the element's units, has to be inside the
             viewBox. Measured still: a drawing that plays inside a mark is
             paused and set back to its first state for the measurement, and
             then left as it was. */
          const svg = mark.querySelector(':scope > svg');
          if (!svg) { out.empty.push(mark.dataset.vitKey); continue; }
          const animations = svg.getAnimations({ subtree: true });
          const was = animations.map(animation => [animation.playState, animation.currentTime]);
          animations.forEach(animation => { animation.pause(); animation.currentTime = 0; });
          const viewBox = svg.viewBox.baseVal, bounds = svg.getBBox();
          animations.forEach((animation, index) => { animation.currentTime = was[index][1]; if (was[index][0] === 'running') animation.play(); });
          if (!bounds.width && !bounds.height) continue;
          const centreX = bounds.x + bounds.width / 2, centreY = bounds.y + bounds.height / 2;
          if (centreX < viewBox.x || centreX > viewBox.x + viewBox.width || centreY < viewBox.y || centreY > viewBox.y + viewBox.height) {
            out.ink.push(mark.dataset.vitKey + ' on frame ' + (frame + 1) + ': ink at ' + [bounds.x, bounds.y, bounds.width, bounds.height].map(value => value.toFixed(0)).join(' ')
              + ', box at ' + [viewBox.x, viewBox.y, viewBox.width, viewBox.height].map(value => value.toFixed(0)).join(' '));
          }
        }
      }
      return { ...out, spots: new Set(out.at.map(entry => entry.split(':')[1])).size,
               at: undefined, off: out.off.slice(0, 4), ink: out.ink.slice(0, 4) };`);
    check("every placed region says where it is", result.marks === 0 ? unavailable() : result.noAt === 0,
      `${result.noAt} of ${result.marks} regions carry no data-vit-at`);
    check("a region is drawn where the layout put it", result.marks === 0 ? unavailable() : result.off.length === 0,
      result.off.join(", "));
    check("the positions are the layout's, not one corner", PATHMODE ? "n/a" : result.spots > 1,
      `${result.spots} distinct positions across ${result.marks} regions`);
    check("every region was moved into its element", result.marks === 0 ? unavailable() : result.empty.length === 0, `empty: ${result.empty.join(" ")}`);
    check("a region's ink is inside its element", result.marks === 0 ? unavailable() : result.ink.length === 0, result.ink.join("; "));
  }

  /* A layer on two frames around different company is the same part in a
     different box, and glides to it held by the anchor `layers` put in it.
     Stretched into the box the group interpolates, the green box would come
     out smaller or bigger than it is, or twice. Paused early (the deck's
     easing does most of the moving in the first half, and it is early that
     the box differs most from either end), it has to be one box at its own
     size. Read back as the browser drew it: a screenshot, decoded by the page.
     Twice: on the Layers page the green box is the first layer and another
     arrives after it; on "Layers behind" it is the last, and the new one
     arrives in front of it in the list, so which layer stays is not which one
     is last. */
  if (applicable(!PATHMODE, [
    "a layer glides held by its anchor, at its own size, not stretched into the box",
    "and so does the last layer, when one arrives in front of it",
    "a veiled mark is not drawn",
    "a field set for a scope holds for the marks under it",
    "and not for the marks outside it",
    "a mark inside a drawing's states is a node of it",
    "a run's turning, and its settings, hold for every page of the run"
  ], "requires tests/fixture.typ")) {
    const glide = async arriving => {
      const drawn = await page.evaluate(`
        window.vit.mode = 'present'; await window.__settle(200);
        await vitFrames.all();
        const slides = [...document.querySelectorAll('.vit-deck .vit-slide')];
        const second = slides.findIndex(slide => slide.querySelector('[data-vit-key="${arriving}"]'));
        if (second < 1) return null;
        await window.__done(() => window.vit.go(second - 1)); await window.__settle(200);
        const drawing = slides[second - 1].querySelector('.vit-page');
        const scale = drawing.getBoundingClientRect().width
          / +drawing.querySelector(':scope > svg').getAttribute('viewBox').split(' ')[2];
        window.vit.go(second);
        const transitions = () => document.getAnimations()
          .filter(animation => animation.effect?.pseudoElement?.startsWith('::view-transition'));
        for (let frame = 0; frame < 200 && !transitions().length; frame++) await new Promise(done => requestAnimationFrame(done));
        transitions().forEach(animation => animation.pause());
        await new Promise(done => setTimeout(done, 0));   // the transition is ready: what it starts then, it has started
        for (const animation of transitions()) {
          animation.pause();
          const timing = animation.effect.getComputedTiming();
          animation.currentTime = (timing.delay || 0) + timing.activeDuration / 10;
        }
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        return { width: 40 * scale * devicePixelRatio, height: 80 * scale * devicePixelRatio };`);
      if (!drawn) return { drawn };
      const screenshot = await page.send("Page.captureScreenshot", { format: "png" });
      const seen = await page.evaluate(`
        const image = new Image(); image.src = 'data:image/png;base64,${screenshot.data}'; await image.decode();
        const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
        const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        let left = Infinity, top = Infinity, right = -1, bottom = -1;
        for (let offset = 0; offset < pixels.length; offset += 4) {
          const green = Math.abs(pixels[offset] - 0x8c) <= 24 && Math.abs(pixels[offset + 1] - 0xe9) <= 24
            && Math.abs(pixels[offset + 2] - 0x9a) <= 24;
          if (!green) continue;
          const pixel = offset / 4, x = pixel % canvas.width, y = Math.floor(pixel / canvas.width);
          left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
        }
        document.getAnimations().filter(animation => animation.effect?.pseudoElement?.startsWith('::view-transition'))
          .forEach(animation => animation.finish());
        await window.__settle(300);
        return { width: right - left + 1, height: bottom - top + 1 };`);
      return { drawn, seen };
    };
    for (const [name, arriving] of [
      ["a layer glides held by its anchor, at its own size, not stretched into the box", "pic-2"],
      ["and so does the last layer, when one arrives in front of it", "behind-1"],
    ]) {
      const { drawn, seen } = await glide(arriving);
      check(name, !drawn ? false : Math.abs(seen.width - drawn.width) <= 2 && Math.abs(seen.height - drawn.height) <= 2,
        drawn ? `green box a tenth of the way in ${seen.width}×${seen.height} px, drawn ${drawn.width.toFixed(1)}×${drawn.height.toFixed(1)}` : "");
    }

    /* A mark that has not arrived yet keeps its place in the layout and leaves no
       ink, so the deck must not draw it: on paper it is simply hidden, and the
       two backends have to agree about that. */
    {
      const result = await page.evaluate(`
        window.vit.mode = 'present'; await window.__settle(200);
        await vitFrames.all();
        return [...document.querySelectorAll('.vit-page')]
          .map(pageElement => pageElement.querySelectorAll(':scope > [data-vit-key=later]').length);`);
      check("a veiled mark is not drawn", result.length > 0 && result.includes(0) && result.includes(1),
        `hosts for the veiled key, frame by frame: ${result.join(" ")}`);
    }

    /* The constructs are elements, and a field set for a scope holds for every
       instance under it and none outside: `e.set_(mark, transition: "zoom")`
       around one page gives that page's mark the effect, which reaches the
       browser through the marks table and the class the runtime writes. */
    {
      const table = /const vitMarks = (\{[\s\S]*?\});<\/script>/.exec(html);
      let marks = {};
      try { marks = JSON.parse(table?.[1] ?? "{}"); } catch { }
      const classes = await page.evaluate(`
        await vitFrames.all();
        return [...document.querySelectorAll('.vit-mark[data-vit-key=ruled]')].map(mark => mark.style.viewTransitionClass);`);
      check("a field set for a scope holds for the marks under it",
        marks.ruled?.transition === "enter-zoom leave-zoom" && classes.length === 1 && /enter-zoom/.test(classes[0]),
        `table ${JSON.stringify(marks.ruled)}, class ${JSON.stringify(classes)}`);
      check("and not for the marks outside it", !("run" in marks) && !("box" in marks),
        `table keys ${Object.keys(marks).join(" ")}`);
    }

    /* A mark inside a drawing's states is a node of that drawing: the runtime
       steps the states as a whole, and a node lifted out would no longer line up.
       So it gets no element and no label, and the drawing still steps. */
    {
      const result = await page.evaluate(`
        const all = [...document.querySelectorAll('.vit-deck .vit-slide')];
        const frame = all.findIndex((slide, index) => window.vit.title(index) === 'Node');
        return { frame, hosts: document.querySelectorAll('.vit-mark[data-vit-key=node]').length };`);
      const steps = (/data-steps="([^"]*)"/.exec(/<div class="vit-deck"[^>]*>/.exec(html)?.[0] ?? "")?.[1] ?? "").split(" ");
      check("a mark inside a drawing's states is a node of it",
        result.frame >= 0 && result.hosts === 0 && !/data-typst-label="vit:node"/.test(drawings) && steps[result.frame] === "2",
        `frame ${result.frame}: ${result.hosts} host(s), steps ${steps[result.frame]}`);
    }

    /* `turning` for a run of pages: the settings are written once, by the rule,
       and every page of the run turns with them. */
    {
      const result = await page.evaluate(`
        window.vit.mode = 'present'; await window.__settle(300);
        const all = [...document.querySelectorAll('.vit-deck .vit-slide')];
        const frameA = all.findIndex((slide, index) => window.vit.title(index) === 'Run A');
        const frameB = all.findIndex((slide, index) => window.vit.title(index) === 'Run B');
        if (frameA < 1 || frameB < 0) return null;
        const measure = async to => {
          await window.__done(() => window.vit.go(to - 1));
          const real = document.startViewTransition.bind(document); let transition;
          document.startViewTransition = options => (transition = real(options));
          window.vit.go(to);
          document.startViewTransition = real;
          if (!transition) return { types: [], ran: "no transition" };
          await transition.ready;
          const ran = getComputedStyle(document.documentElement, '::view-transition-group(root)').animationDuration;
          await transition.finished.catch(() => { });
          return { types: [...transition.types], ran };
        };
        return { runA: await measure(frameA), runB: await measure(frameB), typesA: all[frameA].dataset.transition, typesB: all[frameB].dataset.transition };`);
      const ok = result && [result.runA, result.runB].every(run => Math.abs(parseFloat(run.ran) * 1000 - 90) < 1 && run.types.some(type => /set-duration-90ms/.test(type)))
        && /enter-slide leave-slide set-duration-90ms/.test(result.typesA) && /enter-slide leave-slide set-duration-90ms/.test(result.typesB);
      check("a run's turning, and its settings, hold for every page of the run", ok,
        result ? `ran ${result.runA.ran} / ${result.runB.ran}; ${result.typesA} · ${result.typesB}` : "no run pages found");
    }

  }

  /* a closed dialog is out of the layout: one that is merely invisible still
     takes the wheel and the clicks meant for the deck */
  {
    const shown = await page.evaluate(`
      return ['.vit-help', '.vit-settings'].map(selector => {
        const element = document.querySelector(selector);
        return element && !element.open && getComputedStyle(element).display !== 'none' ? selector : null;
      }).filter(Boolean);`);
    check("a closed dialog is out of the layout", shown.length === 0, shown.join(" "));
  }

  /* ── what the player has to keep doing ────────────────────────────────
     These were a log to be read by eye; they are properties now, because a
     number printed beside an expected one in a comment is not a check. */

  /* The rail says what the model says: a page each, numbered in order, and a
     page's dots are its positions. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'overview'; await window.__settle(500);
      const thumbnails = [...document.querySelectorAll('.vit-rail .vit-thumb')];
      return { captions: thumbnails.map(thumbnail => thumbnail.querySelector('.vit-cap b').textContent),
               dots: thumbnails.map(thumbnail => thumbnail.querySelectorAll('.vit-dots i').length) };`);
    same("one thumbnail per page, numbered in order", result.captions, model.map(group => String(group.page)));
    same("a page's dots are its positions", result.dots, model.map(group => (group.positions > 1 ? group.positions : 0)));
  }

  /* Opening a page from the overview is the whole page zooming, not its marks
     morphing: leftovers from the last page turn would pair up and fly. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'overview'; await window.__settle(500);
      const real = document.startViewTransition.bind(document); let transition;
      document.startViewTransition = options => (transition = real(options));
      document.querySelectorAll('.vit-rail .vit-thumb')[${Math.min(2, model.length - 1)}].dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await transition.ready;
      const groups = [...new Set(document.getAnimations()
        .map(animation => String(animation.effect?.pseudoElement || '')).filter(pseudoElement => pseudoElement.startsWith('::view-transition-group')))];
      document.startViewTransition = real;
      await transition.finished.catch(() => { });
      await window.__settle(300);
      return { types: [...transition.types], groups, mode: document.documentElement.dataset.mode, hash: location.hash };`);
    check("opening a page from the overview is a whole-page zoom",
      result.types.includes("overview") && result.groups.some(group => group.includes("vit-zoom")) && !result.groups.some(group => /\(m-/.test(group)),
      JSON.stringify(result));
    check("and it leaves the overview", result.mode === "present" && result.hash === "#" + model[Math.min(2, model.length - 1)].labels[0], JSON.stringify(result));
  }

  /* A page's own entrance is for a page that is on the screen. In the overview
     the pages are thumbnails; turning to another moves the highlight, and
     nothing else may move. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'overview'; await window.__settle(600);
      window.vit.go(0, 0); await window.__settle(100);
      let started = 0;
      const real = document.startViewTransition.bind(document);
      document.startViewTransition = options => { started++; return real(options); };
      const rail = document.querySelector('.vit-rail');
      const before = rail.getBoundingClientRect();
      window.vit.go(window.vit.total - 1); await window.__settle(300);
      const after = rail.getBoundingClientRect();
      document.startViewTransition = real;
      const here = [...document.querySelectorAll('.vit-rail .vit-thumb')].findIndex(thumbnail => thumbnail.classList.contains('is-here'));
      return { started, moved: Math.round(after.x - before.x), here };`);
    check("walking the overview moves the highlight and nothing else",
      model.length < 2 ? unavailable() : result.started === 0 && result.moved === 0 && result.here > 0, JSON.stringify(result));
  }

  /* A page turn moves the page. Presenting, the page is the screen and the
     screen is what the effect is written on; at the desk it is a box beside the
     rail, and root is not captured at all, so the furniture around it is not a
     picture of itself for the length of the turn, and a thumbnail in it can
     still be clicked. */
  if (applicable(frameCount > 1, [
    "presenting, the page's effect is the screen's",
    "at the desk it is the page's box, and nothing else is captured at all",
    "so the rail is still there to be clicked while the page turns",
    "and what is behind the page is the page itself, exactly its box",
    "and the effect plays there, clipped to that box"
  ], "requires at least two frames")) {
    const result = await page.evaluate(`
      const turn = async mode => {
        window.vit.mode = mode;
        await window.__done(() => { location.hash = '#${labels[0]}'; });
        await window.__settle(300);
        const real = document.startViewTransition.bind(document); let transition;
        document.startViewTransition = options => (transition = real(options));
        window.vit.go(1);
        await transition.ready;
        const styleOf = pseudoElement => getComputedStyle(document.documentElement, pseudoElement);
        const named = pattern => !!document.getAnimations().find(animation => pattern.test(String(animation.effect?.pseudoElement || '')));
        /* whatever is captured is not painted, and what is not painted is not
           hit-tested: this asks the browser, of a thumbnail, mid-transition */
        const thumbnail = [...document.querySelectorAll('.vit-rail .vit-thumb')].find(candidate => {
          const bounds = candidate.getBoundingClientRect();
          return bounds.width && bounds.top > 40 && bounds.bottom < innerHeight - 40;
        });
        const thumbnailBox = thumbnail?.getBoundingClientRect();
        const out = {
          types: [...transition.types],
          page: named(/group\\(vit-page\\)/),
          root: named(/\\(root\\)/),
          /* A name is a capture and a capture is a hole, so under boxed nothing
             outside the page may carry one, especially the toolbar and the
             laser, since they sit over what the presenter is looking at. */
          outside: (() => {
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
              acceptNode: element => element.classList.contains('vit-deck') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
            const named = [];
            while (walker.nextNode())
              if (getComputedStyle(walker.currentNode).viewTransitionName !== 'none')
                named.push((String(walker.currentNode.className).split(' ')[0] || walker.currentNode.tagName));
            return named;
          })(),
          rail: thumbnailBox ? !!document.elementFromPoint((thumbnailBox.left + thumbnailBox.right) / 2, (thumbnailBox.top + thumbnailBox.bottom) / 2)?.closest('.vit-thumb') : null,
          rootOld: styleOf('::view-transition-old(root)').animationName,
          rootNew: styleOf('::view-transition-new(root)').animationName,
          pageOld: styleOf('::view-transition-old(vit-page)').animationName,
          pageNew: styleOf('::view-transition-new(vit-page)').animationName,
          clipped: styleOf('::view-transition-group(vit-page)').clipPath,
        };
        document.startViewTransition = real;
        await transition.finished.catch(() => { });
        await window.__settle(300);
        return out;
      };
      return { present: await turn('present'), desk: await turn('desk') };`);
    check("presenting, the page's effect is the screen's",
      !result.present.page && result.present.root && result.present.rootOld === "vit-leave" && result.present.rootNew === "vit-enter",
      JSON.stringify(result.present));
    check("at the desk it is the page's box, and nothing else is captured at all",
      result.desk.page && result.desk.types.includes("boxed") && !result.desk.root && result.desk.outside.length === 0,
      JSON.stringify({ ...result.desk, outside: result.desk.outside }));
    check("so the rail is still there to be clicked while the page turns",
      result.desk.rail === true, JSON.stringify({ rail: result.desk.rail }));
    /* The price of that: for a frame at the start of a transition the deck is
       captured and its snapshot is not up yet, and the rest of the page goes on
       painting without it. What is behind it then has to be the page itself
       (the same <use> as a thumbnail, at the deck's own size), or the desk
       shows through the middle of the screen. */
    const grounds = await page.evaluate(`
      window.vit.mode = 'desk'; await window.__settle(400);
      const out = [];
      for (const [width, height] of [[1280, 800], [900, 1000], [1280, 500]]) {
        /* the window cannot be resized from here; the cell can */
        document.body.style.setProperty('--vit-rail', (1280 - width) / 2 + 112 + 'px');
        document.body.style.setProperty('--vit-split', height / 2 + 'px');
        await window.__settle(120);
        const deck = document.querySelector('.vit-deck'), plate = document.querySelector('.vit-plate');
        const deckBox = deck.getBoundingClientRect(), plateBox = plate.getBoundingClientRect();
        out.push({
          fits: Math.abs(plateBox.width - deckBox.width) < 1 && Math.abs(plateBox.height - deckBox.height) < 1
                && Math.abs(plateBox.x - deckBox.x) < 1 && Math.abs(plateBox.y - deckBox.y) < 1,
          /* and it is drawing the frame the deck is drawing, not some other */
          shows: plate.dataset.shows?.split(':')[0] === String(window.vit.index),
          drawn: !!plate.querySelector('use'),
          box: [Math.round(deckBox.width), Math.round(deckBox.height)],
          ground: [Math.round(plateBox.width), Math.round(plateBox.height)],
        });
      }
      for (const property of ['--vit-rail', '--vit-split']) document.body.style.removeProperty(property);
      await window.__settle(200);
      return out;`);
    check("and what is behind the page is the page itself, exactly its box",
      grounds.every(ground => ground.fits && ground.shows && ground.drawn), JSON.stringify(grounds));
    check("and the effect plays there, clipped to that box",
      result.desk.pageOld === "vit-leave" && result.desk.pageNew === "vit-enter" && result.desk.clipped === "inset(0px)",
      JSON.stringify({ old: result.desk.pageOld, new: result.desk.pageNew, clip: result.desk.clipped }));
  }

  /* The deck answers the keys, unless something modal is up: then only its own
     keys act and the deck stays where it is. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'present'; await window.__settle(400);
      const key = name => document.dispatchEvent(new KeyboardEvent('keydown', { key: name, cancelable: true }));
      await window.__done(() => { location.hash = '#${labels[0]}'; });
      const was = location.hash, held = {};
      key('b'); await window.__settle(120);
      held.blackHides = getComputedStyle(document.querySelector('.vit-deck')).visibility;
      key('ArrowRight'); await window.__settle(300); held.black = location.hash === was;
      key('.'); await window.__settle(120);
      key('?'); await window.__settle(120); held.helpOpen = document.querySelector('.vit-help').open;
      key('ArrowRight'); await window.__settle(300); held.help = location.hash === was;
      key('?'); await window.__settle(120);
      key(','); await window.__settle(120); held.panelOpen = document.querySelector('.vit-settings').open;
      key('ArrowRight'); await window.__settle(300); held.panel = location.hash === was;
      key(','); await window.__settle(120);
      key('ArrowRight'); await window.__settle(400); held.thenMoves = location.hash !== was;
      return held;`);
    check("a modal holds the deck where it is",
      labels.length < 2 ? unavailable() : result.black && result.help && result.panel && result.helpOpen && result.panelOpen && result.thenMoves, JSON.stringify(result));
    check("the black screen hides the deck", result.blackHides === "hidden", result.blackHides);
  }

  /* Pressing faster than the deck moves: each press counts from the target
     already accepted, not from the frame still on stage, and a transition cut
     short by the next leaves every name where it found it. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'present';
      await window.__move(() => { location.hash = '#${labels[0]}'; });
      for (let press = 0; press < ${Math.min(5, labels.length - 1)}; press++) { window.vit.next(); await window.__settle(40); }
      window.vit.prev();
      await window.__settle(1500);
      return { hash: location.hash,
               names: [...document.querySelectorAll('.vit-slide.is-active .vit-mark')]
                 .map(mark => getComputedStyle(mark).viewTransitionName) };`);
    check("every press counts, however fast", labels.length < 2 ? unavailable() : result.hash === "#" + labels[Math.max(0, Math.min(5, labels.length - 1) - 1)], `${result.hash}, want #${labels[Math.max(0, Math.min(5, labels.length - 1) - 1)]}`);
    check("a transition cut short leaves every name intact", labels.length < 2 ? unavailable() : !result.names.includes("none"), result.names.join(" "));
  }

  /* The pointer is presentation state: the overview only tucks the cursor away,
     and it comes back on leaving. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'present'; await window.__settle(400);
      const key = name => document.dispatchEvent(new KeyboardEvent('keydown', { key: name, cancelable: true }));
      const look = () => ({ lasing: document.body.classList.contains('vit-lasing'),
                            cursor: getComputedStyle(document.querySelector('.vit-deck')).cursor.slice(0, 4) });
      key('l'); await window.__settle(150); const on = look();
      window.vit.mode = 'overview'; await window.__settle(500); const over = look();
      window.vit.mode = 'present'; await window.__settle(500); const back = look();
      key('l'); await window.__settle(150);
      return { on, over, back, off: look() };`);
    check("the laser survives the overview",
      result.on.lasing && result.over.lasing && result.back.lasing && !result.off.lasing, JSON.stringify(result));
    check("but does not point at a thumbnail",
      result.on.cursor === "url(" && result.over.cursor === "defa" && result.back.cursor === "url(", JSON.stringify(result));
  }

  /* The toolbar floats over the page, so it is captured as a group of its own to
     stay in sight while the page moves under it, but only while it is out: a
     group carries backdrop-filter, and a hidden toolbar with one would be an
     invisible sheet of frosted glass over the deck. */
  if (applicable(frameCount > 1, [
    "a hidden toolbar has no group of its own",
    "a shown one keeps its glass through a transition"
  ], "requires at least two frames")) {
    const result = await page.evaluate(`
      window.vit.mode = 'present';
      await window.__done(() => { location.hash = '#${labels[0]}'; });
      await window.__settle(300);
      const bar = document.querySelector('.vit-bar');
      const during = async () => {
        const real = document.startViewTransition.bind(document); let transition;
        document.startViewTransition = options => (transition = real(options));
        window.vit.go(window.vit.index === 0 ? 1 : 0); await transition.ready;
        const out = { name: getComputedStyle(bar).viewTransitionName,
                      glass: getComputedStyle(document.documentElement, '::view-transition-group(vit-bar)').backdropFilter };
        document.startViewTransition = real;
        await transition.finished.catch(() => { });
        return out;
      };
      window.__reach(false); await window.__settle(250);
      const hidden = await during();
      window.__reach(true); await window.__settle(250);
      const shown = await during();
      window.__reach(false);
      return { hidden, shown };`);
    check("a hidden toolbar has no group of its own", result.hidden.name === "none", JSON.stringify(result.hidden));
    check("a shown one keeps its glass through a transition",
      result.shown.name === "vit-bar" && /blur/.test(result.shown.glass), JSON.stringify(result.shown));
  }

  /* Over a page being shown, the toolbar is out only while somebody is reaching
     for it, and it is not there to be pressed when it is not: the corner it
     sits in belongs to the page, and a press there turns the page. What is
     reached is a patch of page under it, which therefore has to cover it, or
     part of the toolbar could not be reached at all. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'present';
      await window.__done(() => { location.hash = '#${labels[0]}'; });
      await window.__settle(400);
      const bar = document.querySelector('.vit-bar'), reach = document.querySelector('.vit-reach');
      const shown = () => window.__barOut();
      const barBox = bar.getBoundingClientRect(), reachBox = reach.getBoundingClientRect();
      const middle = [(barBox.left + barBox.right) / 2, (barBox.top + barBox.bottom) / 2];
      const out = {
        onArrival: shown(),
        covers: reachBox.left <= barBox.left && reachBox.top <= barBox.top && reachBox.right >= barBox.right && reachBox.bottom >= barBox.bottom,
        underPointer: String(document.elementFromPoint(...middle)?.className ?? ''),
      };
      window.__reach(true); await window.__settle(250); out.reaching = shown();
      window.__reach(false); await window.__settle(250); out.gaveUp = shown();
      /* and the press that lands there while it is hidden turns the page */
      const was = location.hash;
      document.elementFromPoint(...middle).dispatchEvent(
        new MouseEvent('click', { bubbles: true, clientX: middle[0], clientY: middle[1] }));
      await window.__settle(900);
      out.turned = location.hash !== was;
      return out;`);
    check("the toolbar is out only while it is being reached for",
      !result.onArrival && result.reaching && !result.gaveUp, JSON.stringify(result));
    check("and hidden it is not in the page's way",
      labels.length < 2 ? unavailable() : result.covers && !/vit-bar/.test(result.underPointer) && result.turned,
      JSON.stringify({ covers: result.covers, under: result.underPointer, turned: result.turned }));
  }

  /* While the deck moves, the browser cannot say where the pointer is: what was
     captured is not hit-tested, so it reports the pointer leaving the toolbar
     and arriving on <html> although it has not moved. If that were trusted, the
     toolbar would hide for every transition and come back after it. */
  if (applicable(frameCount > 1, [
    "the toolbar does not blink when the deck moves under it"
  ], "requires at least two frames")) {
    const result = await page.evaluate(`
      /* the mode change is a transition of its own: let it finish, or the move
         below overtakes it and what answers __done is the wrong one */
      window.vit.mode = 'present';
      await window.__settle(500);
      await window.__done(() => { location.hash = '#${labels[0]}'; });
      await window.__settle(300);
      const bar = document.querySelector('.vit-bar');
      window.__reach(true); await window.__settle(250);
      const out = { reaching: window.__barOut(), low: 1 };
      let stop = false;
      const tick = () => { out.low = Math.min(out.low, +getComputedStyle(bar).opacity);
                           if (!stop) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
      window.vit.go(1);
      await window.__settle(60);
      out.moving = window.vit.moving;
      /* what the browser says when it cannot tell */
      document.documentElement.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
      await window.__settle(120);
      out.during = window.__barOut();
      await window.__settle(1200);
      stop = true;
      out.after = window.__barOut();
      return out;`);
    check("the toolbar does not blink when the deck moves under it",
      result.reaching && result.moving && result.during && result.after && result.low === 1, JSON.stringify(result));
  }

  /* While the deck moves, the document is not hit-tested: pointer events still
     arrive with their position, and with <html> for a target. So what follows
     the pointer's position keeps up, and what needs its target does not. The
     deck takes no press while it is a picture, and the keys are the fast path. */
  if (applicable(frameCount > 1, [
    "what follows the pointer's position keeps up while the deck moves",
    "and a press that lands on a picture is not a press on the page"
  ], "requires at least two frames")) {
    const result = await page.evaluate(`
      window.vit.mode = 'present';
      await window.__done(() => { location.hash = '#${labels[0]}'; });
      await window.__settle(300);
      const laser = document.querySelector('.vit-laser');
      const key = name => document.dispatchEvent(new KeyboardEvent('keydown', { key: name, cancelable: true }));
      const touch = (type, x, y) => document.dispatchEvent(
        new PointerEvent(type, { pointerType: 'touch', clientX: x, clientY: y, bubbles: true }));
      key('l');                                   // the laser, as the DOM dot touch gets
      touch('pointerdown', 300, 300);
      await window.__settle(200);
      const out = { atRest: laser.style.transform };
      const was = window.vit.index;
      window.vit.go(1);
      await window.__settle(80);
      out.moving = window.vit.moving;
      out.target = String(document.elementFromPoint(640, 300)?.tagName ?? '');
      touch('pointermove', 700, 420);             // the position is true …
      const deck = document.querySelector('.vit-deck');
      deck.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 1100, clientY: 300 }));
      await window.__settle(120);
      out.followed = laser.style.transform;
      out.turnedByPress = window.vit.index !== was + 1;
      await window.__settle(1400);
      out.settled = window.vit.index === was + 1;
      key('l');
      return out;`);
    check("what follows the pointer's position keeps up while the deck moves",
      result.moving && result.target === "HTML" && result.atRest === "translate(300px, 300px)"
        && result.followed === "translate(700px, 420px)", JSON.stringify(result));
    check("and a laser press does not turn the page during a transition",
      !result.turnedByPress && result.settled, JSON.stringify({ turned: result.turnedByPress, settled: result.settled }));
  }

  /* Reaching for it is not only with a pointer: a toolbar that cannot be got at
     from the keyboard is a toolbar somebody cannot use at all. */
  {
    /* Reached for with the Tab key, not with `focus()`. Whether a scripted
       focus counts as a visible one is the browser's own reading of what the
       user last did, which nothing here sets; pressing the key is both what
       the claim says and the only way to ask it without that hidden state. */
    const tab = async () => {
      for (const type of ["rawKeyDown", "keyUp"])
        await page.send("Input.dispatchKeyEvent",
          { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
    };
    await page.evaluate(`
      window.vit.mode = 'present'; await window.__settle(400);
      window.__reach(false); document.activeElement?.blur();
      await window.__settle(200); return 1;`);
    const result = { hidden: await page.evaluate("return !window.__barOut();"), focused: false };
    for (let attempt = 0; attempt < 30 && !result.focused; attempt++) {
      await tab();
      result.focused = await page.evaluate(
        "return !!document.querySelector('.vit-bar')?.contains(document.activeElement);");
    }
    await page.evaluate("await window.__settle(200); return 1;");
    result.shown = await page.evaluate("return window.__barOut();");
    await page.evaluate("document.activeElement?.blur(); await window.__settle(200); return 1;");
    result.afterBlur = await page.evaluate("return window.__barOut();");
    check("and the keyboard reaches it too", result.hidden && result.focused && result.shown && !result.afterBlur, JSON.stringify(result));
  }

  /* The laser is state, and what it looks like is drawn from that state, not
     only when the pointer moves. Drawn only then, the dot is left behind on
     screen when the deck changes mode under it. */
  {
    const result = await page.evaluate(`
      const laser = document.querySelector('.vit-laser');
      const key = name => document.dispatchEvent(new KeyboardEvent('keydown', { key: name, cancelable: true }));
      window.vit.mode = 'present'; await window.__settle(500);
      key('l');
      document.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', clientX: 400, clientY: 300, bubbles: true }));
      await window.__settle(200);
      const out = { presenting: laser.classList.contains('is-on'), lasing: document.body.classList.contains('vit-lasing') };
      window.vit.mode = 'overview';
      await window.__settle(700);
      /* no pointer event in between: the mode changing is what puts it out */
      out.afterMode = laser.classList.contains('is-on');
      out.stillOn = document.body.classList.contains('vit-lasing');
      window.vit.mode = 'present'; await window.__settle(700);
      key('l');
      await window.__settle(150);
      out.afterOff = document.body.classList.contains('vit-lasing');
      return out;`);
    check("the laser goes out when the deck changes under it",
      result.presenting && result.lasing && !result.afterMode && result.stillOn && !result.afterOff, JSON.stringify(result));
  }

  /* At the desk the toolbar is furniture, not chrome over a picture: it stays. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'desk'; await window.__settle(400);
      window.__reach(false);
      await window.__settle(1500);
      return window.__barOut();`);
    check("at the desk the toolbar stays out", result === true, String(result));
  }

  /* A transition may carry settings of its own. The Typst side turns them into
     a rule and names it after what it holds, and the name travels as one of the
     transition's types. The stylesheet is the only place they are read. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'present'; await window.__settle(300);
      const all = [...document.querySelectorAll('.vit-deck .vit-slide')];
      const frame = all.findIndex(slide => /set-duration-\\d+ms/.test(slide.dataset.transition || ''));
      if (frame < 1) return null;
      const milliseconds = +/set-duration-(\\d+)ms/.exec(all[frame].dataset.transition)[1];
      await window.__done(() => window.vit.go(frame - 1));
      const real = document.startViewTransition.bind(document); let transition;
      document.startViewTransition = options => (transition = real(options));
      window.vit.go(frame); await transition.ready;
      const styleOf = pseudoElement => getComputedStyle(document.documentElement, pseudoElement);
      const out = { milliseconds, types: [...transition.types],
                    ran: styleOf('::view-transition-group(root)').animationDuration };
      document.startViewTransition = real;
      await transition.finished.catch(() => { });
      return out;`);
    check("a transition's own settings reach the stylesheet",
      !result ? unavailable() : result.ran === `${result.milliseconds / 1000}s`,
      result ? `asked for ${result.milliseconds}ms, group ran ${result.ran} · ${result.types.join(" ")}` : "no page in this deck sets any");
  }

  /* An element that runs along a path is placed by `offset-path`, a string of
     pixels measured against the frame's own box, so it is only right once the
     frame is on screen, and it has to be measured again whenever that box
     changes. Wrong, and the thing sits in a corner of the page. */
  {
    const groupIndex = await page.evaluate(`
      await vitFrames.all();
      const groups = [...document.querySelectorAll('.vit-deck .vit-group')];
      const track = document.querySelector('[data-typst-label^="waapi-track:"]');
      return track ? groups.findIndex(group => group.contains(track)) : -1;`);
    const result = groupIndex < 0 ? null : await page.evaluate(`
      const at = '#${groupIndex < 0 ? 1 : model[groupIndex].labels[0]}';
      const out = {};
      for (const mode of ['present', 'desk']) {
        window.vit.mode = mode; await window.__settle(500);
        await window.__done(() => { location.hash = '#${labels[0]}'; }); await window.__settle(200);
        await window.__done(() => { location.hash = at; }); await window.__settle(300);
        const slide = document.querySelector('.vit-slide.is-active');
        const track = slide.querySelector('[data-typst-label^="waapi-track:"] path');
        const dot = [...slide.querySelectorAll('*')].find(element => getComputedStyle(element).offsetPath !== 'none');
        if (!track || !dot) { out[mode] = { missing: true }; continue; }
        const trackBox = track.getBoundingClientRect(), dotBox = dot.getBoundingClientRect();
        const centreX = dotBox.x + dotBox.width / 2, centreY = dotBox.y + dotBox.height / 2;
        out[mode] = { on: centreX >= trackBox.x - 3 && centreX <= trackBox.right + 3 && centreY >= trackBox.y - 3 && centreY <= trackBox.bottom + 3,
                      dot: [Math.round(centreX), Math.round(centreY)],
                      track: [Math.round(trackBox.x), Math.round(trackBox.y), Math.round(trackBox.right), Math.round(trackBox.bottom)] };
      }
      return out;`);
    check("an element that follows a path is on it, in every mode",
      !result ? unavailable() : result.present?.on === true && result.desk?.on === true,
      result ? JSON.stringify(result) : "no deck in this document follows a path");
  }

  /* A drawing that plays itself is the page's, not the deck's: the deck only
     decides when it may run, and a page not on stage is still. */
  {
    /* A frame with states and no steps is one that plays them itself. */
    const groupIndex = await page.evaluate(`
      await vitFrames.all();
      const groups = [...document.querySelectorAll('.vit-deck .vit-group')];
      for (const [index, group] of groups.entries())
        for (const slide of group.querySelectorAll('.vit-slide'))
          if (!window.__stepOf(slide) && slide.querySelector('[data-tween-at]')) return index;
      return -1;`);
    const result = groupIndex < 0 ? null : await page.evaluate(`
      window.vit.mode = 'present';
      await window.__done(() => { location.hash = '#${groupIndex < 0 ? 1 : model[groupIndex].labels[0]}'; });
      await window.__settle(300);
      const slide = document.querySelector('.vit-slide.is-active');
      const play = animations => [...new Set(animations.map(animation => animation.playState))].sort();
      const here = play(slide.getAnimations({ subtree: true }));
      await window.__done(window.vit.prev);
      await window.__settle(300);
      return { here, away: play(slide.getAnimations({ subtree: true })) };`);
    check("a drawing that plays itself runs on stage and is still off it",
      !result ? unavailable() : result.here.includes("running") && result.away.length > 0 && result.away.every(state => state === "paused"),
      result ? JSON.stringify(result) : "no drawing in this deck plays itself");
  }

  /* The speaker view is another window on another screen. It drives the deck
     like a remote, and what belongs to the presenter rather than to the
     audience belongs in it: its own help and its own settings panel, and the
     audience's screen left with nothing on it. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'present'; await window.__settle(500);
      await window.__done(() => { location.hash = '#${labels[0]}'; });
      await window.__settle(200);
      const bar = document.querySelector('.vit-bar');
      window.__reach(true);
      await window.__settle(200);
      const shownBefore = window.__barOut();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', cancelable: true }));
      await window.__settle(900);
      const speaker = window.open('', 'vit-speaker');
      if (!speaker || speaker.closed || !speaker.document.querySelector('.vit-bar')) return null;
      const speakerDocument = speaker.document;
      ${PREVIEWS_IN}
      const out = { shownBefore, shownAfter: window.__barOut(),
                    ownDialogs: !!speakerDocument.querySelector('.vit-settings') && !!speakerDocument.querySelector('.vit-help'),
                    /* it drives the deck, it does not decide what the audience is shown */
                    noModes: !speakerDocument.querySelector('.vit-bar [data-act="desk"], .vit-bar [data-act="overview"]'),
                    hasModes: !!document.querySelector('.vit-bar [data-act="overview"]'),
                    noteOnOpen: speakerDocument.querySelector('.vit-notes')?.innerHTML,
                    expectedNoteOnOpen: window.vit.note(), canAdvance: !!window.vit.after() };
      speakerDocument.querySelector('.vit-bar [data-act="settings"]').click();
      await window.__settle(250);
      out.opensThere = !!speakerDocument.querySelector('.vit-settings').open;
      out.notHere = !document.querySelector('.vit-settings').open;
      const was = location.hash;
      speakerDocument.dispatchEvent(new speaker.KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }));
      await window.__settle(500);
      out.heldWhileOpen = location.hash === was;
      speakerDocument.querySelector('.vit-settings').close();
      await window.__settle(200);
      await window.__done(() => speakerDocument.dispatchEvent(new speaker.KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true })));
      await window.__settle(300);
      out.remote = location.hash !== was;
      out.noteAfterRemote = speakerDocument.querySelector('.vit-notes')?.innerHTML;
      out.expectedNoteAfterRemote = window.vit.note();
      window.__reach(true);
      await window.__settle(200);
      out.backOnHover = window.__barOut();
      speaker.close();
      await window.__settle(300);
      return out;`);
    /* A window that has been behind another one paints nothing, and what does
       not paint does not advance: the checks after this need the page back. */
    await page.send("Page.bringToFront");
    await page.evaluate("await new Promise(resolve => setTimeout(resolve, 300)); return 1;");
    check("the speaker view is the presenter's window, and the deck's remote",
      !result ? unavailable() : result.shownBefore && !result.shownAfter && result.backOnHover && result.ownDialogs
        && result.noModes && result.hasModes && result.opensThere && result.notHere && result.heldWhileOpen
        && (!result.canAdvance || result.remote),
      result ? JSON.stringify(result) : "the browser would not open the window");
    check("speaker notes match the selected page when the window opens",
      !result ? unavailable() : result.noteOnOpen === result.expectedNoteOnOpen
        && (PATHMODE || result.expectedNoteOnOpen.trim().length > 0),
      result ? JSON.stringify({ shown: result.noteOnOpen, expected: result.expectedNoteOnOpen }) : "no speaker window");
    check("speaker notes follow remote navigation",
      !result || !result.canAdvance ? unavailable() : result.remote
        && result.noteAfterRemote === result.expectedNoteAfterRemote
        && (PATHMODE || result.noteOnOpen !== result.noteAfterRemote),
      result ? JSON.stringify({ shown: result.noteAfterRemote, expected: result.expectedNoteAfterRemote }) : "no speaker window");
  }

  /* A move is said out twice: once when it has been accepted and nothing has
     been captured, once when it has landed. The first is what lets another
     window showing this deck start at the same time, so it has to be sent
     early, before the capture, and it has to carry where the
     deck is going, since where it is has not changed yet. A change of mode is
     a transition but not a move and says neither. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'present'; await window.__settle(500);
      await window.__done(() => { location.hash = '#${labels[0]}'; });
      await window.__settle(300);
      const deck = document.querySelector('.vit-deck');
      const seen = [];
      const watch = kind => event => seen.push({ kind, index: event.detail.index,
                                                 where: window.vit.index, moving: window.vit.moving });
      const onBegin = watch('begin'), onDone = watch('done');
      deck.addEventListener('vit:move-begin', onBegin);
      deck.addEventListener('vit:move-done', onDone);
      await window.__done(() => window.vit.go(Math.min(1, window.vit.total - 1)));
      await window.__settle(250);
      const afterTurn = seen.length;
      window.vit.mode = 'desk'; await window.__settle(800);
      window.vit.mode = 'present'; await window.__settle(800);
      const quiet = seen.length === afterTurn;
      deck.removeEventListener('vit:move-begin', onBegin);
      deck.removeEventListener('vit:move-done', onDone);
      return { seen, quiet };`);
    const begin = result.seen.filter(entry => entry.kind === "begin"), done = result.seen.filter(entry => entry.kind === "done");
    check("a move is said out before it is captured, and again once it has landed",
      frameCount < 2 ? unavailable() : begin.length === 1 && done.length === 1
        && begin[0].moving === false && begin[0].index !== begin[0].where
        && done[0].index === begin[0].index && done[0].where === done[0].index,
      JSON.stringify(result.seen));
    check("and a change of mode, being no move, says neither", result.quiet, JSON.stringify(result));
  }

  /* The clock times the talk, not the window. It cannot be checked here, since
     this deck has been on stage since the model was read, so it is checked in a
     window that has never presented. */
  {
    const freshPage = await open({ width: 1000, height: 700, port: 9354, args: ["--disable-popup-blocking"] });
    let result = null;
    try {
      await freshPage.goto(address, ".vit-deck[data-ready]");
      const clock = () => freshPage.evaluate(`const speaker = window.open('', 'vit-speaker');
        return speaker && !speaker.closed ? speaker.document.querySelector('time').textContent : null;`);
      const hold = milliseconds => freshPage.evaluate(`await new Promise(resolve => setTimeout(resolve, ${milliseconds})); return 1;`);
      await freshPage.evaluate(`localStorage.clear();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 2000));
        const speaker = window.open('', 'vit-speaker');
        if (speaker && !speaker.closed) { ${PREVIEWS_IN} }
        return 1;`);
      result = { mode: await freshPage.evaluate("return window.vit.mode;") };
      await hold(1400);
      result.waiting = await clock();
      await freshPage.evaluate("window.vit.mode = 'present'; await new Promise(resolve => setTimeout(resolve, 200)); return 1;");
      await hold(1400);
      result.onStage = await clock();
      /* and it does not stop for a look at the desk: the slot is still burning */
      await freshPage.evaluate("window.vit.mode = 'desk'; await new Promise(resolve => setTimeout(resolve, 200)); return 1;");
      await hold(1400);
      result.andAtTheDesk = await clock();
    } finally { freshPage.close(); }
    check("the clock times the talk, not the window it is shown in",
      !result?.waiting ? unavailable() : result.mode === "desk" && result.waiting === "00:00"
        && result.onStage !== "00:00" && result.andAtTheDesk > result.onStage,
      result ? JSON.stringify(result) : "the browser would not open the window");
  }

  /* A preview inside the speaker view is this same document in a window that
     says so in its name. It is checked in a window of its own, named the way
     the template names it.

     The two are not the same kind of thing. The mirror shows what the
     audience is looking at, so it plays the page change out and its drawings
     start on the same gate as theirs. The one that runs ahead shows what has
     not happened yet, so there is nothing to be in step with and it lands at
     once, legible while it is being read. */
  {
    const ask = async (name, port) => {
      const preview = await open({ width: 900, height: 560, port });
      try {
        await preview.goto("about:blank");
        await preview.evaluate(`window.name = ${JSON.stringify(name)}; return 1;`);
        await preview.goto(address, ".vit-deck[data-ready]");
        return await preview.evaluate(`
          await new Promise(resolve => setTimeout(resolve, 500));
          const deck = document.querySelector('.vit-deck');
          const done = action => new Promise(resolve => { let finished = false;
            const finish = () => { if (finished) return; finished = true; deck.removeEventListener('vit:move-done', finish); resolve(); };
            deck.addEventListener('vit:move-done', finish); action(); setTimeout(finish, 3000); });
          let started = 0;
          const real = document.startViewTransition.bind(document);
          document.startViewTransition = options => { started++; return real(options); };
          const from = window.vit.index;
          await done(() => window.vit.go(Math.min(1, window.vit.total - 1)));
          const out = { started, from, to: window.vit.index, mode: window.vit.mode,
                        rail: !!document.querySelector('.vit-rail'),
                        bar: !!document.querySelector('.vit-bar') };
          /* a frame that plays itself: states of its own, no steps, looked for
             once every frame's drawing is in (they come in behind the first) */
          await vitFrames.all();
          const slides = [...deck.querySelectorAll('.vit-slide')];
          const steps = (deck.dataset.steps || '').split(' ').filter(Boolean).map(Number);
          const frame = slides.findIndex((slide, index) => !(steps[index] || 0) && slide.querySelector('[data-tween-at]'));
          if (frame < 0) out.plays = null;
          else {
            await done(() => window.vit.go(frame));
            await new Promise(resolve => setTimeout(resolve, 300));
            const state = animations => [...new Set(animations.map(animation => animation.playState))].sort();
            out.plays = state(slides[frame].getAnimations({ subtree: true })).includes('running');
          }
          /* The pace is sent to it, and only by the window that made it. Here
             there is no such window (this one was opened by the suite, not by
             a deck), so what can be checked is the half that must hold anyway:
             a message from anyone else is ignored. That it is taken from its
             maker is a thing of three windows. */
          const before = window.vit.speed;
          postMessage({ vit: 'speed', speed: 4 }, '*');
          await new Promise(resolve => setTimeout(resolve, 150));
          out.pace = window.vit.speed;
          out.deaf = out.pace === before;
          return out;
        `);
      } finally { preview.close(); }
    };
    const mirror = await ask("vit-mirror", 9353);
    const ahead = await ask("vit-mirror-ahead", 9355);
    check("a preview presents, with neither the rail nor the toolbar",
      [mirror, ahead].every(side => side.mode === "present" && !side.rail && !side.bar), JSON.stringify({ mirror, ahead }));
    check("the one that mirrors the audience plays the page change out",
      frameCount < 2 ? unavailable() : mirror.started >= 1 && mirror.to === mirror.from + 1, JSON.stringify(mirror));
    check("and the one that runs ahead of them lands at once",
      frameCount < 2 ? unavailable() : ahead.started === 0 && ahead.to === ahead.from + 1, JSON.stringify(ahead));
    check("a page that draws itself draws in either",
      mirror.plays === null ? unavailable() : mirror.plays === true && ahead.plays === true,
      mirror.plays === null ? "no frame in this deck plays itself"
        : JSON.stringify({ mirror: mirror.plays, ahead: ahead.plays }));
    check("and neither takes a pace from a window that did not make it",
      mirror.deaf && ahead.deaf, JSON.stringify({ mirror: mirror.pace, ahead: ahead.pace }));
  }

  /* The desk's two boundaries are the presenter's to move: the width of the
     rail, and the height the deck leaves the notes. A drag sets a length, the
     stylesheet says how far it may be taken, and the deck follows because it is
     measured against the cell it sits in and nothing else. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'desk'; await window.__settle(500);
      const box = selector => { const bounds = document.querySelector(selector).getBoundingClientRect();
                                return [Math.round(bounds.width), Math.round(bounds.height)]; };
      const drag = (which, deltaX, deltaY) => {
        const grip = document.querySelector('.vit-grip[data-grip=' + which + ']');
        const bounds = grip.getBoundingClientRect(), x = (bounds.left + bounds.right) / 2, y = (bounds.top + bounds.bottom) / 2;
        const at = (type, pointX, pointY) => new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: pointX, clientY: pointY });
        grip.dispatchEvent(at('pointerdown', x, y));
        document.dispatchEvent(at('pointermove', x + deltaX, y + deltaY));
        document.dispatchEvent(at('pointerup', x + deltaX, y + deltaY));
      };
      const drawn = { rail: box('.vit-rail')[0], pane: box('.vit-pane')[1],
                      notes: box('.vit-notes')[1], deck: box('.vit-deck')[0] };
      drag('rail', 90, 0); await window.__settle(150);
      const wider = box('.vit-rail')[0];
      drag('notes', 0, -120); await window.__settle(200);
      const shorter = { pane: box('.vit-pane')[1], notes: box('.vit-notes')[1], deck: box('.vit-deck')[0] };
      const kept = [localStorage.getItem('vit-rail'), localStorage.getItem('vit-split')];
      /* taken past the end of the range, and the stylesheet holds it there */
      drag('rail', 4000, 0); await window.__settle(150);
      const capped = box('.vit-rail')[0];
      /* double-click is the way back to the size the stylesheet draws */
      for (const which of ['rail', 'notes']) {
        document.querySelector('.vit-grip[data-grip=' + which + ']')
          .dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      }
      await window.__settle(200);
      const back = { rail: box('.vit-rail')[0], pane: box('.vit-pane')[1], deck: box('.vit-deck')[0] };
      const gone = [localStorage.getItem('vit-rail'), localStorage.getItem('vit-split')];
      /* and nowhere else is there a boundary to move */
      const elsewhere = {};
      for (const mode of ['present', 'overview']) {
        window.vit.mode = mode; await window.__settle(400);
        elsewhere[mode] = getComputedStyle(document.querySelector('.vit-grip')).display;
      }
      window.vit.mode = 'desk'; await window.__settle(400);
      return { drawn, wider, shorter, capped, back, kept, gone, elsewhere };`);
    check("the desk's boundaries move, and only where there are two sides to move",
      result.wider === result.drawn.rail + 90
      && result.shorter.pane === result.drawn.pane - 120 && result.shorter.notes === result.drawn.notes + 120
      && result.shorter.deck < result.drawn.deck
      && result.capped === Math.round(0.4 * 1280)
      && result.kept.every(value => /^-?\d+px$/.test(value ?? ""))
      && result.back.rail === result.drawn.rail && result.back.pane === result.drawn.pane && result.back.deck === result.drawn.deck
      && result.gone.every(value => value === null)
      && Object.values(result.elsewhere).every(display => display === "none"),
      JSON.stringify(result));
  }

  /* Everything the player can be asked to do, once each. The captures are
     counted across all of it. */
  {
    const captures = await page.evaluate(`
      const key = name => document.dispatchEvent(new KeyboardEvent('keydown', { key: name, cancelable: true }));
      window.vit.mode = 'present'; await window.__settle(400);
      for (const name of ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'End', 'Home']) { key(name); await window.__settle(); }
      for (const mode of ['overview', 'desk', 'present', 'desk', 'overview', 'present']) { window.vit.mode = mode; await window.__settle(400); }
      window.vit.mode = 'overview'; await window.__settle(400);
      document.querySelector('.vit-deck .vit-group:nth-child(3) .vit-slide')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await window.__settle(400);
      for (const name of ['?', '?', ',', ',', 'l', 'l', 'b', 'b', '-', '=', '0']) { key(name); await window.__settle(80); }
      await window.__settle(400);
      const seen = window.__vit;
      /* And once more with nothing watching: a rejection the player does not
         handle itself only surfaces when no test is holding it. Fast enough
         that a transition is overtaken before it is even ready. Any later and
         there is nothing left to reject. */
      document.startViewTransition = window.__real;
      window.vit.mode = 'present';
      await window.__move(() => { location.hash = '#${labels[0]}'; });
      for (let press = 0; press < 4; press++) { key('ArrowRight'); await window.__settle(8); }
      await window.__settle(900);
      return seen;`);
    /* A transition overtaken by the next one is skipped on purpose. That is
       how the player handles a presenter pressing faster than the deck moves.
       Anything else is a capture that did not happen: no transition at all. */
    const aborted = captures.failed.filter(failure => !/skipped/i.test(failure.why));
    check("every capture succeeded", aborted.length === 0,
      `${captures.started} transitions, ${captures.failed.length - aborted.length} overtaken, aborted: ${JSON.stringify(aborted.slice(0, 6))}`);
    check("the sweep actually transitioned", captures.started > 8, `${captures.started} transitions`);
  }

  /* A field set for a scope is replaced by the one an element gives, not mixed
     with it: a run inside a run turns the inner way only, and a mark's own
     transition drops the settings of the one set around it. elembic joins two
     dictionaries by default; a native field would not. */
  if (applicable(!PATHMODE, [
    "a run inside a run turns the inner way, not a mix of the two",
    "a mark's own transition replaces the one set for its scope, settings and all",
    "a turn set on the field directly has its settings in the stylesheet",
    "a box inside a box is the layout's box for what it holds",
    "and what is inside an animated element moves with it"
  ], "requires tests/fixture.typ")) {
    {
      const result = await page.evaluate(`
        const all = [...document.querySelectorAll('.vit-deck .vit-slide')];
        const at = title => { const index = all.findIndex((slide, position) => window.vit.title(position) === title); return index < 0 ? null : all[index].dataset.transition; };
        return { inner: at('Inner run'), fields: at('Fields') };`);
      const fixture = result.inner != null && result.fields != null;
      const table = /const vitMarks = (\{[\s\S]*?\});<\/script>/.exec(html);
      let marks = {};
      try { marks = JSON.parse(table?.[1] ?? "{}"); } catch { }
      check("a run inside a run turns the inner way, not a mix of the two",
        !fixture ? false : result.inner === "enter-rise leave-rise", `Inner run: ${result.inner}`);
      check("a mark's own transition replaces the one set for its scope, settings and all",
        !fixture ? false : marks.mixed?.transition === "enter-zoom leave-fade" && marks.given?.transition === "enter-rise leave-rise set-duration-400ms",
        `mixed ${JSON.stringify(marks.mixed)}, given ${JSON.stringify(marks.given)}`);
      /* The settings of every page are written once, by the deck, from what the
         page resolved to, however its turn was set. */
      const turn = await page.evaluate(`
        window.vit.mode = 'present'; await window.__settle(300);
        const all = [...document.querySelectorAll('.vit-deck .vit-slide')];
        const frame = all.findIndex((slide, index) => window.vit.title(index) === 'Fields');
        if (frame < 1) return null;
        await window.__done(() => window.vit.go(frame - 1));
        const real = document.startViewTransition.bind(document); let transition;
        document.startViewTransition = options => (transition = real(options));
        window.vit.go(frame);
        document.startViewTransition = real;
        if (!transition) return { none: true, transition: all[frame].dataset.transition ?? null };
        await transition.ready;
        const ran = getComputedStyle(document.documentElement, '::view-transition-group(root)').animationDuration;
        await transition.finished.catch(() => { });
        return { types: [...transition.types], ran };`);
      check("a turn set on the field directly has its settings in the stylesheet",
        turn === null ? false : !turn.none && Math.abs(parseFloat(turn.ran) * 1000 - 250) < 1 && turn.types.includes("set-duration-250ms"),
        JSON.stringify(turn));
    }

    /* A box inside a box. A declaration's two corners go to the box they were put
       down for, whatever was recorded inside it in between (a mark, another box):
       each element is the layout's box for what it holds, and an inner box lies
       inside its outer one. And what is inside an animated element moves with
       it: the inner region's element is inside the outer's, not beside it, so the
       outer keyframes carry the inner ink. */
    {
      const result = await page.evaluate(`
        const all = [...document.querySelectorAll('.vit-deck .vit-slide')];
        const frame = all.findIndex((slide, index) => window.vit.title(index) === 'Boxes');
        if (frame < 0) return null;
        await window.__done(() => window.vit.go(frame));
        await window.__settle(200);
        const ink = element => { const svg = element.querySelector(':scope > svg'); const bounds = svg?.getBBox(); return !!bounds && bounds.width > 0 && bounds.height > 0; };
        const box = element => element.dataset.vitBox.split(' ').map(Number);
        const animated = [...all[frame].querySelectorAll('waapi-anim.vit-mark')];
        return {
          animated: animated.map(element => ({ box: box(element), running: element.getAnimations().length, ink: ink(element),
            holds: [...element.querySelectorAll('.vit-mark')].some(ink), inside: !!element.parentElement.closest('waapi-anim') })),
          boxed: (() => { const mark = all[frame].querySelector('.vit-mark[data-vit-key=boxed]'); return mark && { carried: !!mark.parentElement.closest('waapi-anim'), ink: ink(mark) }; })(),
        };`);
      const inner = result?.animated.find(entry => entry.inside), outer = result?.animated.find(entry => !entry.inside && entry.holds && entry.ink);
      const within = (contained, container) => contained.box[0] >= container.box[0] && contained.box[1] >= container.box[1]
        && contained.box[0] + contained.box[2] <= container.box[0] + container.box[2] + 0.01 && contained.box[1] + contained.box[3] <= container.box[1] + container.box[3] + 0.01;
      check("a box inside a box is the layout's box for what it holds",
        result === null ? false : result.animated.length === 3 && !!inner && !!outer && within(inner, outer) && outer.box[2] > inner.box[2] + 1,
        JSON.stringify(result?.animated.map(entry => entry.box)));
      check("and what is inside an animated element moves with it",
        result === null ? false : result.animated.every(entry => entry.running > 0 && (entry.ink || entry.holds)) && result.boxed?.carried && result.boxed?.ink && !!inner,
        JSON.stringify(result));
    }

  }

  /* Every settings word the markup uses, on a page's frames or in the marks'
     table, names a rule the deck's stylesheet has: the deck writes them all,
     once, from what the pages and the marks resolved to. */
  {
    const sheet = /<style id="vit-style">([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
    const table = /const vitMarks = (\{[\s\S]*?\});<\/script>/.exec(html)?.[1] ?? "{}";
    const words = new Set([...html.matchAll(/data-transition="([^"]*)"/g), ...table.matchAll(/"transition": "([^"]*)"/g)]
      .flatMap(match => match[1].split(" ")).filter(word => word.startsWith("set-")));
    const missing = [...words].filter(word => !sheet.includes("(" + word + ")") && !sheet.includes("(." + word + ")"));
    check("every settings word in the markup has its rule in the stylesheet", words.size === 0 ? unavailable() : missing.length === 0,
      `${words.size} words, missing: ${missing.join(" ")}`);
  }

  /* Played drawings are found by their place among the labelled groups, and
     moving a marked region out of the page changes that place: each drawing
     has to keep playing with its own options. */
  if (applicable(!PATHMODE, [
    "each drawing that plays keeps its own options when a region is moved"
  ], "requires tests/fixture.typ")) {
    {
      const result = await page.evaluate(`
        const all = [...document.querySelectorAll('.vit-deck .vit-slide')];
        const frame = all.findIndex((slide, index) => window.vit.title(index) === 'Two played');
        if (frame < 0) return null;
        await window.__done(() => window.vit.go(frame));
        await window.__settle(300);
        const out = {};
        for (const animation of document.getAnimations()) {
          const group = animation.effect?.target?.closest?.('[data-typst-label^="tween:"]');
          if (group) (out[group.getAttribute("data-typst-label")] ??= []).push(animation.effect.getTiming().duration);
        }
        return out;`);
      check("each drawing that plays keeps its own options when a region is moved",
        result === null ? false : result["tween:slow"]?.length > 0 && result["tween:slow"].every(duration => duration === 5000)
          && result["tween:fast"]?.length > 0 && result["tween:fast"].every(duration => duration === 300),
        JSON.stringify(result));
    }

  }

  /* Real CDP input moves the physical pointer. Run it after the synthetic
     toolbar-hover checks: a later browser re-hit must not undo their scripted
     pointer state during a transition. */
  {
    const input = await rapidInput(page);
    for (const kind of ["click", "wheel"]) {
      const result = input?.find(result => result.kind === kind);
      check(`every rapid real ${kind} counts, including during a transition`,
        !result ? unavailable() : result.hash === result.expected && result.allTrusted && result.rapid
          && (result.duringTransition || (PATHMODE && result.transitions === 0)),
        result ? JSON.stringify(result) : "requires at least three positions");
    }
  }

  check("the page reported nothing", page.errors.length === 0, page.errors.slice(0, 3).join(" | "));
} catch (error) {
  /* A check that throws (a transition that never started, a page the deck does
     not have) ends the browser part here; what was found so far still counts. */
  check("the browser checks ran to the end", false, String(error?.stack ?? error).split("\n").slice(0, 3).join(" | "));
} finally {
  page.close();
}

/* ── what must not compile, and tween on its own ─────────────────────
   Small documents written for the occasion, compiled with the same typst. A
   refusal has to say what is wrong; tween, used without vit, has to work the
   way its README says, in the browser and on paper. */
if (PATHMODE) {
  for (const name of ["waapi.animate inside a tween's states is refused, and says why",
    "a key given two different transitions stops the compile",
    "layers not laid out alike stop the compile, on paper", "and in the browser",
    "a layer the deck cannot anchor stops the compile, with the tip, in the browser", "and on paper",
    "and anchor around a part of it is the answer",
    "a mark in a layer anchors it, in the browser as on paper",
    "the same settings in another order are the same transition",
    "stacks nest",
    "a stack of any size settles on paper in two passes",
    "and on paper a stack is its drawing, every part where one drawing of all the layers puts it",
    "a frame on its own is not something a deck can write",
    "tween on its own plays and animates in an HTML document",
    "a field tween gives replaces the one set for its scope",
    "tween under a host shows its still on paper"]) check(name, "n/a");
} else {
  const scratch = mkdtempSync(join(tmpdir(), "vit-docs-"));
  const libraryPath = join(ROOT, "dist", await VERSION(), "lib.typ");
  const tweenVersion = TWEEN();
  /* `target` is "bundle" (a deck in the browser), "pdf", or "html" (a
     document of tween's own, which is one HTML file) */
  const compile = (name, source, target) => {
    const sourceFile = join(scratch, name);
    writeFileSync(sourceFile, source);
    const out = sourceFile.replace(/\.typ$/, target === "bundle" ? "" : "." + target);
    const run = target === "bundle" ? bundle(sourceFile, out, "--root", "/")
      : spawnSync("typst", ["compile", "--root", "/", "--features", "html", "--format", target, sourceFile, out], { encoding: "utf8" });
    return { ok: run.status === 0, error: (run.stderr ?? "").split("\n").find(line => line.startsWith("error")) ?? "", out };
  };
  const deck = body => `#import "${libraryPath}": *\n#import "@local/tween:${tweenVersion}": tween, waapi\n#show: deck.with(title: "t", width: 640pt, height: 360pt)\n${body}\n`;

  const inStates = compile("instates.typ", deck(`#slide[#tween(waapi.animate(keyframes: ((opacity: 0), (opacity: 1)))[#box(width: 40pt, height: 30pt)], box(width: 50pt, height: 30pt))]`), "bundle");
  check("waapi.animate inside a tween's states is refused, and says why",
    !inStates.ok && /cannot be inside the states of a tween/.test(inStates.error), inStates.error || "compiled");
  const stage = compile("stage.typ", deck(`#stage[x]`), "bundle");
  /* `_stage` is private by the package's convention only: Typst exports every
     binding, and an underscore says "not yours". The public name is gone. */
  check("a frame on its own is not something a deck can write",
    !stage.ok && /unknown variable `stage`/.test(stage.error), stage.error || "compiled");

  /* What is wrong with a deck's marks or stacks is found by a query, and is said
     from a context that holds none of what was read: said from the one that
     wraps it, the error would empty what it read, pass only every other time,
     and Typst would write an empty deck with no error at all. */
  const refusals = [
    ["a key given two different transitions stops the compile", "bundle",
      `#slide[#mark("a", transition: "zoom")[x]]\n#slide[#mark("a", transition: "rise")[x]]`, /two different transitions/],
    /* a hide that drops what it hides lays each copy out as a different
       drawing, which is not the drawing */
    ["layers not laid out alike stop the compile, on paper", "pdf",
      `#slide[#layers("s", hide: part => none, box(width: 20pt, height: 20pt), box(width: 40pt, height: 20pt))]`, /is laid out as/],
    ["and in the browser", "bundle",
      `#slide[#layers("s", hide: part => none, box(width: 20pt, height: 20pt), box(width: 40pt, height: 20pt))]`, /is laid out as/],
    /* running text on a line two layers share: a point in it moves with what
       is in front of it, so the deck has nothing to hold it by */
    ["a layer the deck cannot anchor stops the compile, with the tip, in the browser", "bundle",
      `#slide[#layers("s", draw: parts => parts.join(" "), [the words that stay], [new ones])]`, /Tip: wrap a part of it in anchor/],
    ["and on paper", "pdf",
      `#slide[#layers("s", draw: parts => parts.join(" "), [the words that stay], [new ones])]`, /Tip: wrap a part of it in anchor/],
  ];
  for (const [name, target, body, message] of refusals) {
    const result = compile(name.replace(/\W+/g, "-").slice(0, 40) + ".typ", deck(body), target);
    check(name, !result.ok && message.test(result.error), result.error || "compiled");
  }
  /* The same settings written in another order are the same transition. */
  const same = compile("same-settings.typ", deck(`#slide[#mark("a", transition: (effect: "zoom", duration: 300, zoom: 2))[x]]\n#slide[#mark("a", transition: (effect: "zoom", zoom: 2, duration: 300))[x]]`), "bundle");
  check("the same settings in another order are the same transition", same.ok, same.error);
  const answered = ["bundle", "pdf"].map(target => compile("anchored-" + target + ".typ",
    deck(`#slide[#layers("s", draw: parts => parts.join(" "), [#anchor[the] words that stay], [#anchor[new] ones])]`), target));
  check("and anchor around a part of it is the answer", answered.every(result => result.ok),
    answered.map(result => result.error).filter(Boolean).join("; "));
  /* A mark is a box, and a layer of running text with one in it is anchored
     by it: on paper by the corner of its box, in the browser, where its box
     carries the mark's label, by the mark's own record in that corner. Both
     targets have to agree about that, or the same deck compiles in one and
     not in the other. */
  const marked = ["bundle", "pdf"].map(target => compile("marked-" + target + ".typ",
    deck(`#slide[#layers("s", draw: parts => parts.join(" "), [#mark("first")[the] words that stay], [#mark("second")[new] ones])]`), target));
  check("a mark in a layer anchors it, in the browser as on paper", marked.every(result => result.ok),
    marked.map((result, index) => result.ok ? "" : ["bundle", "pdf"][index] + ": " + result.error).filter(Boolean).join("; "));
  /* Nothing is moved, so nothing forbids a stack inside a layer. */
  const nested = `#slide[#layers("outer", draw: parts => box(parts.join(h(4pt))),
  layers("inner", draw: parts => box(parts.join(h(2pt))), box(width: 5pt, height: 5pt), box(width: 6pt, height: 5pt)),
  box(width: 40pt, height: 20pt))]`;
  const nestings = ["bundle", "pdf"].map(target => compile("nested-" + target + ".typ", deck(nested), target));
  check("stacks nest", nestings.every(result => result.ok),
    nestings.map(result => result.error).filter(Boolean).join("; "));
  /* A stack whose sizes are not round numbers settles on paper in two passes,
     as any stack does: on paper it reads nothing but its own checks. */
  const layered = `#slide[#place(top + left, dx: 150.123pt, dy: 80.77pt, layers("pic", draw: parts => box(parts.join(h(3.3pt))),
  box(width: 17.13pt, height: 20pt, fill: green),
  box(width: 100.37pt, height: 20pt, fill: blue),
  box(width: 33.37pt, height: 20.5pt, fill: red),
))]`;
  const stackFile = join(scratch, "stack.typ"), stackTrace = join(scratch, "stack.json");
  writeFileSync(stackFile, deck(layered));
  const stackRun = spawnSync("typst", ["compile", "--root", "/", "--timings", stackTrace, stackFile, join(scratch, "stack.pdf")], { encoding: "utf8" });
  const stackPasses = stackRun.status === 0 ? traced(stackTrace).passes : null;
  check("a stack of any size settles on paper in two passes", stackPasses === 2 && !/did not converge/.test(stackRun.stderr ?? ""),
    `${stackPasses} passes ${(stackRun.stderr ?? "").includes("did not converge") ? "(did not converge)" : ""}`);
  /* And a stack is its drawing: each layer is the whole drawing with the others
     hidden, the copies stacked at one origin, so every part is written at the
     coordinate one drawing of all the layers writes it at, to the last digit.
     Read from the pages as exported (SVG writes nine decimals of a point) and
     added up in integers of 10^-9 pt, so that nothing here rounds. */
  const inkOf = (name, body) => {
    const source = join(scratch, name + ".typ"), svg = join(scratch, name + ".svg");
    writeFileSync(source, deck(body));
    const run = spawnSync("typst", ["compile", "--root", "/", "--format", "svg", source, svg], { encoding: "utf8" });
    if (run.status !== 0) return { error: (run.stderr ?? "").split("\n")[0] };
    const nanopoints = text => {
      const [whole, fraction = ""] = text.replace("-", "").split(".");
      const value = BigInt(whole) * 1000000000n + BigInt((fraction + "000000000").slice(0, 9));
      return text.startsWith("-") ? -value : value;
    };
    const found = [], origins = [[0n, 0n]];
    for (const tag of readFileSync(svg, "utf8").matchAll(/<(\/?)g\b([^>]*?)(\/?)>|<path\b[^>]*fill="(#[0-9a-f]+)"[^>]*>/g)) {
      if (tag[0].startsWith("<path")) {
        const origin = origins.at(-1);
        found.push(origin ? `${tag[4]} ${origin[0]} ${origin[1]}` : `${tag[4]} ?`);
        continue;
      }
      if (tag[1]) { origins.pop(); continue; }
      // translate(x) or translate(x y): the export writes the second only when it is not 0
      const translate = /transform="translate\(([-\d.]+)(?:[ ,]+([-\d.]+))?\)"/.exec(tag[2]);
      const origin = origins.at(-1);
      // a transform this does not add up: say so rather than guess
      const next = !origin ? null
        : translate ? [origin[0] + nanopoints(translate[1]), origin[1] + nanopoints(translate[2] ?? "0")]
        : /transform=/.test(tag[2]) ? null : origin;
      if (!tag[3]) origins.push(next);
    }
    return { ink: found.sort() };
  };
  const layeredInk = inkOf("layered", layered);
  const whole = inkOf("whole", `#slide[#place(top + left, dx: 150.123pt, dy: 80.77pt, box((
  box(width: 17.13pt, height: 20pt, fill: green),
  box(width: 100.37pt, height: 20pt, fill: blue),
  box(width: 33.37pt, height: 20.5pt, fill: red),
).join(h(3.3pt))))]`);
  check("and on paper a stack is its drawing, every part where one drawing of all the layers puts it",
    layeredInk.ink && whole.ink
      && ["#2ecc40", "#0074d9", "#ff4136"].every(fill => layeredInk.ink.filter(entry => entry.startsWith(fill + " ")).length === 1)
      && JSON.stringify(layeredInk.ink) === JSON.stringify(whole.ink),
    layeredInk.error ?? whole.error ?? `stack ${JSON.stringify(layeredInk.ink)}, drawing ${JSON.stringify(whole.ink)}`);

  /* tween without vit: the README's setup, a drawing that plays, an element
     that animates, and a drawing inside a frame of the document's own */
  const solo = `#import "@local/tween:${tweenVersion}" as tween
#import "@preview/elembic:1.1.1" as elembic
#html.elem("style", tween.css)
#html.elem("script", tween.js)
#show: tween.host
#let swatch(width) = box(width: width, height: 20pt, fill: blue)
#tween.tween(swatch(10pt), swatch(30pt), play: (duration: 700))
#tween.waapi.animate(keyframes: ((opacity: 0), (opacity: 1)), duration: 600)[#html.frame(circle(radius: 8pt))]
#html.frame(tween.tween(swatch(10pt), swatch(20pt), swatch(30pt), name: "inframe"))
#{
  show: elembic.set_(tween.tween, play: (duration: 111, iterations: 3))
  show: elembic.set_(tween.waapi.animate, keyframes: ((opacity: 0.5),), easing: "linear")
  tween.tween(swatch(10pt), swatch(20pt), name: "own", play: (duration: 222))
  tween.waapi.animate(keyframes: ((opacity: 0), (opacity: 1)), easing: (0.2, 0, 0.8, 1), name: "own")[#html.frame(circle(radius: 4pt))]
}
`;
  const web = compile("solo.typ", solo, "html");
  let ran = null;
  if (web.ok) {
    const soloPage = await open({ width: 1000, height: 700, port: 9356 });
    try {
      await soloPage.goto("file://" + web.out, "tween-play");
      ran = await soloPage.evaluate(`await new Promise(resolve => setTimeout(resolve, 600));
        return { play: document.querySelector("tween-play").getAnimations({ subtree: true }).length,
                 animated: document.querySelector("waapi-anim").getAnimations().length, errors: 0 };`);
      ran.errors = soloPage.errors.length;
    } finally { soloPage.close(); }
  }
  check("tween on its own plays and animates in an HTML document",
    web.ok && ran?.play > 0 && ran?.animated > 0 && ran.errors === 0, web.error || JSON.stringify(ran));
  /* A dictionary or a list a drawing gives replaces the one set for its scope,
     as a native field would: nothing of the scope's is mixed in. */
  const built = web.ok ? readFileSync(web.out, "utf8") : "";
  const specs = [...built.matchAll(/<(tween-play|waapi-anim) data-spec="([^"]*)"/g)].map(match => JSON.parse(match[2].replace(/&quot;/g, '"')));
  const own = specs.filter(spec => spec.duration === 222 || spec.name === "own");
  check("a field tween gives replaces the one set for its scope",
    own.length === 2 && own.some(spec => JSON.stringify(spec) === '{"duration":222}')
      && own.some(spec => spec.name === "own" && spec.keyframes.length === 2 && spec.easing.length === 4),
    JSON.stringify(own));
  /* On paper the host says nothing: a drawing shows its still, not its states
     stacked. The stacked states are the labelled boxes; the still is not. A
     document of drawings only, so that what is counted is the drawings. */
  const paperFile = join(scratch, "paper.typ");
  writeFileSync(paperFile, `#import "@local/tween:${tweenVersion}" as tween
#show: tween.host
#let swatch(width) = box(width: width, height: 20pt, fill: blue)
#tween.tween(swatch(10pt), swatch(30pt))
#tween.tween(swatch(10pt), swatch(20pt), swatch(30pt), play: (duration: 500))
`);
  const stacked = spawnSync("typst", ["eval", "--root", "/", "--features", "html", "--in", paperFile, "--target", "paged",
    'query(label("tween@1")).len()'], { encoding: "utf8" });
  check("tween under a host shows its still on paper",
    stacked.status === 0 && stacked.stdout.trim() === "0", stacked.stdout.trim() || (stacked.stderr ?? "").split("\n")[0]);
}

/* The chrome is written against the deck and the deck knows nothing of it, so
   a document without it is a deck with no toolbar rather than a broken one. */
{
  /* the page without its chrome, served beside the same frames and pictures */
  const bare = html.replace(/<script id="vit-chrome">[\s\S]*?<\/script>/, "");
  const cut = bare.length < html.length;
  const directory = mkdtempSync(join(tmpdir(), "vit-bare-"));
  writeFileSync(join(directory, "index.html"), bare);
  for (const files of ["frames", "assets"]) symlinkSync(join(file, files), join(directory, files));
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
      return { from, to: location.hash, over, bar: +getComputedStyle(bar).opacity === 1 };`);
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
    const big = readFileSync(join(out, "index.html"), "utf8");
    const rows = Object.keys(JSON.parse(/const vitRegions = (\{.*?\});<\/script>/s.exec(big)?.[1] ?? "{}"));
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

/* Real pointer state belongs to its own browser, after the invariant browser
   has closed, so ink tests cannot change the toolbar-hover probes above. */
{
  const supported = /class="vit-strokes"/.test(markup) && /data-set="trail-mode"/.test(markup);
  const run = supported ? spawnSync(process.execPath, [join(ROOT, "tests/laser.mjs"), file], { encoding: "utf8" }) : null;
  check("persistent laser ink stays visible, separate by page, and controllable",
    !supported ? unavailable() : run.status === 0,
    !run ? "requires persistent laser controls" : [run.stdout, run.stderr, run.error?.message].filter(Boolean).join("\n").trim());
}

/* ── the verdict ────────────────────────────────────────────────────── */
const failed = results.filter(result => result.ok !== true && result.ok !== "n/a");
const skipped = results.filter(result => result.ok === "n/a");
for (const result of results) {
  const tag = result.ok === "n/a" ? "n/a " : result.ok ? "ok  " : "FAIL";
  console.log(`${tag}  ${result.name}${result.ok === true ? "" : `\n        ${result.detail}`}`);
}
console.log(`\n${results.length - failed.length - skipped.length}/${results.length - skipped.length} invariants hold`
  + (skipped.length ? `, ${skipped.length} had nothing to test` : "") + (failed.length ? "" : " · " + file));
process.exit(failed.length ? 1 : 0);
