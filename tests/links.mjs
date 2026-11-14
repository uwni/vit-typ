/* Links from page to page, and page numbers, in the browser: tests/links.typ
   compiled to a bundle and to a PDF, and the bundle opened and pressed.

     node tests/links.mjs

   A link or a reference to an element of the deck is written by Typst's own
   export as the file of the frame the element is drawn on, and an anchor in it,
   relative to the file it is written in (`3.1.svg#label` in a drawing,
   `frames/3.1.svg#label` in the notes), and the deck turns to that frame. Every
   frame is a document of the bundle, which counts its own pages, and the deck
   sets each to its number, n.m for the m-th frame of the n-th page as on
   paper. Which document a frame is, is an answer
   Typst gives from its second pass, and it reads that answer on a page's behalf
   for both, so a deck that links from page to page or shows a page number
   settles in three passes in the browser: never more.

   Needs `typst` on PATH, as the invariants do. Owns a browser on 9474, so the
   real pointer it presses with cannot reach another suite's checks. */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { open } from "./cdp.mjs";
import { serve } from "./serve.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SOURCE = join(ROOT, "tests/links.typ");
const results = [];
const check = (name, ok, detail = "") => results.push({ name, ok: !!ok, detail });

/* the layout passes a compile took: the distinct `iter (n)` spans of its trace */
const passes = file => {
  const all = JSON.parse(readFileSync(file, "utf8"));
  return new Set((all.traceEvents ?? all).filter(event => /^iter \(\d+\)$/.test(event.name)).map(event => event.name)).size;
};

/* ── compiled ───────────────────────────────────────────────────────── */
/* the deck imports the package in dist/: built first */
await (await import("../build.mjs")).build();
const scratch = mkdtempSync(join(tmpdir(), "vit-links-"));
const out = join(scratch, "links");
const browserRun = spawnSync("typst", ["compile", "--root", ROOT, "--timings", join(scratch, "browser.json"),
  "--features", "bundle,html", "--format", "bundle", SOURCE, out], { encoding: "utf8" });
if (browserRun.status !== 0) {
  process.stderr.write(browserRun.stderr ?? String(browserRun.error?.message ?? ""));
  throw new Error("tests/links.typ did not compile");
}
const paperRun = spawnSync("typst", ["compile", "--root", ROOT, "--timings", join(scratch, "paper.json"),
  SOURCE, join(scratch, "links.pdf")], { encoding: "utf8" });
const browserPasses = passes(join(scratch, "browser.json"));
const paperPasses = paperRun.status === 0 ? passes(join(scratch, "paper.json")) : null;
check("a deck that links from page to page and shows page numbers settles in at most three passes in the browser, two on paper",
  browserPasses <= 3 && paperPasses !== null && paperPasses <= 2
    && !/did not converge/.test((browserRun.stderr ?? "") + (paperRun.stderr ?? "")),
  `browser ${browserPasses}, paper ${paperPasses ?? (paperRun.stderr ?? "").split("\n")[0]}`);

/* what every frame's footer recorded under a label, on one target */
const recorded = (target, label) => {
  const query = spawnSync("typst", ["eval", "--root", ROOT, "--features", "bundle,html", "--target", target,
    "--format", "json", "--in", SOURCE, `query(<${label}>).map(it => it.value)`], { encoding: "utf8" });
  return query.status === 0 ? JSON.parse(query.stdout) : "error: " + (query.stderr ?? "").split("\n")[0];
};
/* every frame's number, on both targets: the fixture's pages have one, one
   and two frames */
const [onPaper, inBrowser] = [recorded("paged", "links-page"), recorded("bundle", "links-page")];
check("a frame is not a page: the m-th frame of the n-th page is n.m, the same on paper and in the browser",
  JSON.stringify(onPaper) === JSON.stringify([[1], [2], [3, 1], [3, 2]])
    && JSON.stringify(inBrowser) === JSON.stringify(onPaper),
  `paper ${JSON.stringify(onPaper)}, browser ${JSON.stringify(inBrowser)}`);
/* and how many pages the deck has, on every frame, where in the browser the
   frame's own document knows only its own page */
const [totalOnPaper, totalInBrowser] = [recorded("paged", "links-total"), recorded("bundle", "links-total")];
check("every frame says how many pages the deck has, the same on paper and in the browser",
  JSON.stringify(totalOnPaper) === JSON.stringify([3, 3, 3, 3]) && JSON.stringify(totalInBrowser) === JSON.stringify(totalOnPaper),
  `paper ${JSON.stringify(totalOnPaper)}, browser ${JSON.stringify(totalInBrowser)}`);

/* ── pressed ────────────────────────────────────────────────────────── */
const deck = await serve(out);
const page = await open({ width: 1280, height: 800, port: 9474, args: ["--disable-popup-blocking"] });
try {
  await page.goto(deck.url(), ".vit-deck[data-ready]");
  await page.send("Page.bringToFront");

  /* Every link of the deck that names one of its frames: the drawings', and
     the notes' (one note per page), each with the frame it names. */
  const found = await page.evaluate(`
    window.__settle = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
    window.__done = action => new Promise(resolve => {
      const deck = document.querySelector('.vit-deck');
      let done = false;
      const finish = () => { if (done) return; done = true; deck.removeEventListener('vit:move-done', finish); resolve(); };
      deck.addEventListener('vit:move-done', finish);
      action();
      setTimeout(finish, 4000);
    });
    window.vit.mode = 'present'; await window.__settle(300);
    await vitFrames.all();
    const slides = [...document.querySelectorAll('.vit-deck .vit-slide')];
    const fileOf = slide => new URL(slide.querySelector('.vit-page').dataset.src, document.baseURI);
    const frameOf = new Map(slides.map((slide, frame) => [fileOf(slide).href, frame]));
    const named = (href, base) => { const target = new URL(href, base); target.hash = ''; return frameOf.get(target.href) ?? null; };
    const first = slides.map(slide => slides.indexOf(slide.closest('.vit-group').querySelector('.vit-slide')));
    const drawn = slides.flatMap((slide, frame) => [...slide.querySelectorAll('.vit-page a[href]')].map((link, index) =>
      ({ frame, index, to: named(link.getAttribute('href'), fileOf(slide)) })));
    const noted = [...new Set(first)].flatMap(frame => {
      const notes = document.createElement('div');
      notes.innerHTML = window.vit.note(frame);
      return [...notes.querySelectorAll('a[href]')].map((link, index) => ({ frame, index, to: named(link.getAttribute('href'), document.baseURI) }));
    });
    return { drawn: drawn.filter(link => link.to !== null), noted: noted.filter(link => link.to !== null), first };`);

  /* pressed where it is drawn, with a real pointer, and then wherever the
     deck went, once it is there */
  const press = async (link, mode, links) => {
    const point = await page.evaluate(`
      window.vit.mode = '${mode}'; await window.__settle(300);
      if (window.vit.index !== ${link.frame}) await window.__done(() => window.vit.go(${link.frame}));
      await window.__settle(150);
      const link = (${links})[${link.index}];
      if (!link) return null;
      const box = link.getBoundingClientRect(), x = box.x + box.width / 2, y = box.y + box.height / 2;
      return { x, y, hit: document.elementFromPoint(x, y)?.closest('a') === link, hash: location.hash };`);
    if (!point) return { ...link, missing: true };
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"])
      await page.send("Input.dispatchMouseEvent", { type, x: point.x, y: point.y, button: "left", clickCount: 1 });
    const landed = await page.evaluate(`
      const start = performance.now();
      while (performance.now() - start < 3000 && (window.vit.moving || window.vit.index !== ${link.to}))
        await new Promise(resolve => setTimeout(resolve, 30));
      await window.__settle(100);
      return { index: window.vit.index, path: location.pathname, hash: location.hash, position: '#' + window.vit.label() };`);
    return { ...link, hit: point.hit, before: point.hash, ...landed };
  };
  const drawn = [];
  for (const link of found.drawn)
    drawn.push(await press(link, "present", `[...document.querySelectorAll('.vit-deck .vit-slide')][${link.frame}].querySelectorAll('.vit-page a[href]')`));
  const noted = [];
  for (const link of found.noted) noted.push(await press(link, "desk", "document.querySelectorAll('.vit-notes a[href]')"));

  /* The deck stays where it is (the address bar a position of it, never the
     anchor), and lands on the frame the link names: another page, a later
     frame of one, or, for a link to the frame on stage, nowhere. */
  const deckPath = new URL(deck.url()).pathname;
  const landedThere = link => link.hit && link.index === link.to && link.path === deckPath && link.hash === link.position;
  const away = drawn.filter(link => link.to !== link.frame), here = drawn.filter(link => link.to === link.frame);
  check("a link to an element on another page lands on the frame it is drawn on, a later frame of its page too",
    away.some(link => found.first[link.to] !== found.first[link.frame]) && away.some(link => found.first[link.to] !== link.to)
      && away.every(landedThere),
    JSON.stringify(away));
  check("a link to an element of the frame on stage moves nothing",
    here.length > 0 && here.every(link => link.hit && link.index === link.frame && link.path === deckPath && link.hash === link.before),
    JSON.stringify(here));
  check("a link and a reference in the notes at the desk land where they name",
    noted.length >= 2 && noted.every(landedThere), JSON.stringify(noted));

  /* The speaker view's notes are another window's, and drive this one: a link
     there turns the deck, and that window stays where it is. */
  const speaker = await page.evaluate(`
    window.vit.mode = 'present'; await window.__settle(400);
    const frame = ${JSON.stringify(found.noted[0]?.frame ?? null)}, want = ${JSON.stringify(found.noted[0]?.to ?? null)};
    if (frame === null) return null;
    if (window.vit.index !== frame) await window.__done(() => window.vit.go(frame));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', cancelable: true }));
    await window.__settle(900);
    const speaker = window.open('', 'vit-speaker');
    const link = speaker?.document.querySelector('.vit-notes a[href]');
    if (!link) return { opened: !!speaker, link: false };
    const before = speaker.location.href;
    await window.__done(() => link.dispatchEvent(new speaker.MouseEvent('click', { bubbles: true, cancelable: true })));
    await window.__settle(200);
    const out = { want, got: window.vit.index, stayed: !speaker.closed && speaker.location.href === before };
    speaker.close();
    return out;`);
  await page.send("Page.bringToFront");
  check("a link in the speaker view's notes turns the deck, and the speaker view stays",
    speaker?.got === speaker?.want && speaker?.stayed, JSON.stringify(speaker));

  /* a link to anything else is the browser's to follow */
  const outside = await page.evaluate(`
    const elsewhere = document.createElement('a');
    elsewhere.href = 'https://example.com/';
    document.body.append(elsewhere);
    const answer = { elsewhere: window.vit.follow(elsewhere), download: window.vit.follow(document.querySelector('.vit-dl')) };
    elsewhere.remove();
    return answer;`);
  check("a link to anything else is left to the browser", outside.elsewhere === false && outside.download === false,
    JSON.stringify(outside));
  check("pressing links logs no error", page.errors.length === 0, page.errors.slice(0, 3).join(" | "));
} finally {
  page.close();
  await deck.close();
}

/* ── the verdict ────────────────────────────────────────────────────── */
const failed = results.filter(result => !result.ok);
for (const result of results)
  console.log(`${result.ok ? "ok  " : "FAIL"}  ${result.name}${result.ok ? "" : `\n        ${result.detail}`}`);
console.log(`\n${results.length - failed.length}/${results.length} link checks hold`);
process.exit(failed.length ? 1 : 0);
