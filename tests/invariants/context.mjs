import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/* ── saying what held and what did not ──────────────────────────────── */
export const results = [];
/* `ok` may also be "n/a": a property this deck has nothing to test it with. It
   is reported as such instead of counting as a pass, since a check that never
   ran did not hold. */
export const check = (name, ok, detail = "") => results.push({ name, ok: ok === "n/a" ? ok : !!ok, detail });
export const same = (name, got, want) =>
  check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

/* Where dist/ puts the package (the version the build reads from
   typst.toml), and the version of tween that package imports (from the import
   the package's modules write, which tween's own manifest need not agree with). Asked only
   when something is compiled here: checking a deck that is already built
   needs neither. */
export const VERSION = async () => (await import("../../build.mjs")).version();
/* the package's Typst source, every module of it */
export const sources = () => readdirSync(join(ROOT, "typst")).filter(name => name.endsWith(".typ"))
  .map(name => readFileSync(join(ROOT, "typst", name), "utf8")).join("\n");
export const TWEEN = () => /@local\/tween:([0-9.]+)/.exec(sources())?.[1];
export const PATHMODE = !!process.argv[2];
/* Existing decks need not contain the fixture's examples. In fixture mode a
   missing example is a failure, so only path mode may skip a prerequisite. */
export const unavailable = () => PATHMODE ? "n/a" : false;
export const applicable = (available, names, detail) => {
  if (available || !PATHMODE) return true;
  for (const name of names) check(name, "n/a", detail);
  return false;
};

/* The player detaches drawings in an idle callback after a move. Return
   the actual indices even on timeout so a failure shows which were left. */
export const WAIT_FOR_DRAWINGS = `
  const attachedFrames = async count => {
    const pages = [...vit.deck.querySelectorAll('.vit-page')];
    const until = performance.now() + 3000;
    while (true) {
      const attached = pages.flatMap((page, i) => page.querySelector(':scope > svg') ? [i] : []);
      if ((!vit.moving && attached.length === count) || performance.now() >= until) return attached;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };`;

/* What the compiler's own trace (`--timings`) says: how many times it laid
   the document out (each pass is a span of its own, `iter (n)`, whatever the
   target), and how many function calls it evaluated, which is the work,
   counted rather than timed. */
export const traced = file => {
  const all = JSON.parse(readFileSync(file, "utf8"));
  const events = (all.traceEvents ?? all).filter(event => event.ph === "X" || event.ph === "B");
  const count = name => events.filter(event => event.name === name).length;
  return { passes: new Set(events.filter(event => /^iter \(\d+\)$/.test(event.name)).map(event => event.name)).size,
           calls: count("func call") };
};

/* A deck for the browser: one compile, a bundle, in a directory. */
export const bundle = (source, out, ...flags) => spawnSync("typst",
  ["compile", ...flags, "--features", "bundle,html", "--format", "bundle", source, out], { encoding: "utf8" });

/* ── the deck under test ────────────────────────────────────────────── */
export const build = async () => {
  /* the fixture imports the package in dist/: built first, or it tests
     whatever that was the last time someone ran the build */
  await (await import("../../build.mjs")).build();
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
