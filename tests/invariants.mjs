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
   opened over HTTP by this suite. tests/remote.mjs exercises file URLs. */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { open } from "./cdp.mjs";
import { serve } from "./serve.mjs";
import { ROOT, results, check, sources, unavailable, build } from "./invariants/context.mjs";
import { checkPositions } from "./invariants/positions.mjs";
import { checkRail } from "./invariants/rail.mjs";
import { checkLoading } from "./invariants/loading.mjs";
import { checkDrawings } from "./invariants/drawings.mjs";
import { checkRegions } from "./invariants/regions.mjs";
import { checkModes } from "./invariants/modes.mjs";
import { checkToolbar } from "./invariants/toolbar.mjs";
import { checkMotion } from "./invariants/motion.mjs";
import { checkSpeaker } from "./invariants/speaker.mjs";
import { checkInteractions } from "./invariants/interactions.mjs";
import { checkCompiler } from "./invariants/compiler.mjs";
import { checkScale } from "./invariants/scale.mjs";

/* The deck: its directory, its page, and the drawings of its frames (read for
   what only they carry, the labels the SVG export writes). */
const file = process.argv[2] ? resolve(process.argv[2]).replace(/\/index\.html$/, "") : await build();
const html = readFileSync(join(file, "index.html"), "utf8");
const drawings = readdirSync(join(file, "frames")).map(name => readFileSync(join(file, "frames", name), "utf8")).join("\n");
const served = await serve(file);
const address = served.url("index.html");

/* ── what the two sides agree on, read from the source ─────────────── */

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
const player = readFileSync(join(ROOT, "web/chrome.js"), "utf8");
const librarySource = sources();
/* the deck carries its own scripts and stylesheet inline, and those mention the
   very attribute names being looked for, so the markup is read on its own */
const markup = html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "");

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

/* ── and what only the browser can answer ───────────────────────────── */
let model = [], labels = [], settings = [];
const page = await open({ width: 1280, height: 800, port: 9351, args: ["--disable-popup-blocking"] });
try {
  await page.goto(address, ".vit-deck[data-ready]");
  /* focus events are not delivered to a document the window is not showing */
  await page.send("Page.bringToFront");

  /* Chrome is mounted per window and Settings is created on first use. */
  const controls = await page.evaluate(`
    const buttons = document.querySelectorAll(".vit-bar [data-act]");
    document.querySelector(".vit-bar [data-act=settings]")?.click();
    const panel = document.querySelector(".vit-settings");
    const attributes = name => Array.from(panel?.querySelectorAll("[data-" + name + "]") ?? [], el => el.dataset[name]);
    const result = { actions: Array.from(buttons, el => el.dataset.act), settings: attributes("set"), outs: attributes("out") };
    panel?.close();
    document.activeElement?.blur();
    return result;
  `);
  settings = controls.settings;
  const bound = topKeys(player, "const actions = {");
  const dials = topKeys(player, "const DIALS = {");
  check("every mounted toolbar button is bound",
    controls.actions.length > 0 && controls.actions.every(action => bound?.includes(action)),
    `emitted ${controls.actions.join(" ")}; bound ${bound?.join(" ")}`);
  check("every mounted settings control has a dial",
    settings.length > 0 && settings.every(setting => dials?.includes(setting)),
    `emitted ${settings.join(" ")}; dials ${dials?.join(" ")}`);
  check("every readout names a control that exists", controls.outs.length > 0 && controls.outs.every(key => settings.includes(key)),
    controls.outs.join(" "));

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

  const deck = { page, address, model, labels, frameCount, html, drawings, file };
  await checkPositions(deck);
  await checkRail(deck);
  await checkLoading(deck);
  await checkDrawings(deck);
  await checkRegions(deck);
  await checkModes(deck);
  await checkToolbar(deck);
  await checkMotion(deck);
  await checkSpeaker(deck);
  await checkInteractions(deck);

  check("the page reported nothing", page.errors.length === 0, page.errors.slice(0, 3).join(" | "));
} catch (error) {
  /* A check that throws (a transition that never started, a page the deck does
     not have) ends the browser part here; what was found so far still counts. */
  check("the browser checks ran to the end", false, String(error?.stack ?? error).split("\n").slice(0, 3).join(" | "));
} finally {
  page.close();
}

await checkCompiler();
await checkScale({ labels, html, file });

/* Real pointer state belongs to its own browser, after the invariant browser
   has closed, so ink tests cannot change the toolbar-hover probes above. */
{
  const supported = /class="vit-strokes"/.test(markup) && settings.includes("trail-mode");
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
