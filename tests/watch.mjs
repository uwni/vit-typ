// Exercise Typst's real bundle server and SSE stream, not a mock reload call.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { buildInto } from "../build.mjs";
import { createLocalSource, parseManifest } from "../web/source.js";
import { TRAIL_FRAME_MS } from "../web/transitions.js";
import { open } from "./cdp.mjs";
import { serve } from "./serve.mjs";

for (const pages of [[], [{ frames: [] }]]) {
  const data = JSON.stringify({ schema: 1, pages });
  assert.throws(() => parseManifest(data), /empty page|no slides/);
  const local = await createLocalSource(new Map([["manifest.json", new Blob([data])]]));
  assert.match(local.error, /empty page|no slides/);
}

const scratch = mkdtempSync(join(tmpdir(), "vit-watch-"));
const source = join(scratch, "test.typ");
const save = ({ color = "red", side = "left", note = "", before = "", count = 4, after = true, split = false, options = "", follow = false } = {}) =>
  writeFileSync(source, `#import "vit/lib.typ": *
#import "@local/tween:0.1.0": tween, waapi
#show: deck.with(title: "Watch", width: 640pt, height: 360pt, duration: 160${options})
#slide(title: "One")[One]
${before}
#slide(title: "Two"${note ? ", note: [" + note + "]" : ""})[First frame][
  ${follow ? `#place(dx: 40pt, dy: 40pt, waapi.track("loop", polygon(
    (0pt, 0pt), (60pt, 0pt), (60pt, 60pt), (0pt, 60pt))))
  #place(dx: 40pt, dy: 40pt, waapi.animate(follow: "loop", duration: 3000)[
    #circle(radius: 4pt, fill: green)
  ])` : ""}
  #place(${side} + horizon, mark("dot", circle(radius: 20pt, fill: ${color})))
  #place(center + bottom, tween(play: (duration: 800, iterations: none),
    ..range(3).map(n => box(fill: blue, width: (1+n)*12pt, height: 10pt))))
  ${split ? '#place(right + horizon, mark("dot", circle(radius: 10pt, fill: orange)))' : ""}
  #align(center + horizon, tween(..range(${count}).map(n => box(fill: blue, width: (1+n)*10pt, height: 20pt))))
]
${after ? '#slide(title: "End")[End]' : ""}`);

let watch, page, log = "";
async function until(predicate, what) {
  const start = Date.now();
  while (!await predicate()) {
    if (watch.exitCode != null || Date.now() - start > 12000) {
      throw Error(`Timed out: ${what}\n${log.slice(-700)}\n${page?.errors.join("\n")}`);
    }
    await wait(40);
  }
}
const ready = test => until(() => page.evaluate("return " + test), test);
try {
  await buildInto(join(scratch, "vit"));
  save();
  watch = spawn("typst", ["watch", "--features", "bundle,html", "-f", "bundle", "test.typ", "deck"],
    { cwd: scratch, stdio: ["ignore", "ignore", "pipe"] });
  watch.stderr.on("data", chunk => { log += chunk; });
  const url = () => log.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  await until(() => url() && existsSync(join(scratch, "deck/manifest.json")), "bundle server");
  page = await open({ port: 9491, args: ["--disable-popup-blocking"] });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.frameEvents = [];
    document.addEventListener("vit:frame", ({ detail }) => frameEvents.push(detail));
    window.readyCount = 0;
    document.addEventListener("vit:ready", () => readyCount++);
    window.EventSource = class extends EventSource {
      constructor(...args) { super(...args); window.stream = this; }
    };
  ` });
  await page.goto(url() + "/#2.4", ".vit-deck[data-ready]");
  await ready("window.stream?.readyState === 1");
  await page.evaluate(`
    window.original = [vit, vit.deck, document.querySelector(".vit-bar")];
    window.originalFrames = vitFrames;
    vit.speed = 1.25;
    window.playing = () => waapi.of(vit.deck.querySelector(".is-active"), "tween:play")[0];
    playing().currentTime = 5000;
    window.morphs = [];
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = options => {
      const vt = start(options);
      vt.ready.then(() => morphs.push(document.getAnimations().map(a => a.effect.pseudoElement)), () => {});
      return vt;
    };
    window.states = [];
    vit.connect({ send: msg => { if (msg.type === "state") states.push(msg); }, receive(fn) { window.remote = fn; } });
    window.statusOfDeck = () => [original[0] === vit, original[1] === vit.deck,
      original[2] === document.querySelector(".vit-bar"), vit.mode, vit.speed, vit.pages,
      vit.index, vit.step, location.hash, vit.title()];
  `);
  const check = async (...expected) => assert.deepEqual(await page.evaluate("return statusOfDeck()"), [true, true, true, ...expected]);

  // Hold the new notes until the matching frame is requested. The old
  // revision must remain usable until both are ready.
  await page.evaluate(`
    const read = window.fetch;
    window.fetch = async (url, options) => {
      const response = await read(url, options);
      if (url.endsWith("/frames/2.2.svg")) window.frameLoaded = true;
      if (url.endsWith("/notes.html")) await new Promise(resolve => window.releaseNotes = resolve);
      return response;
    };
    window.resumeNotes = () => { window.fetch = read; releaseNotes(); };
  `);
  const right = { side: "right", note: "Updated" };
  save(right);
  await ready("!!window.releaseNotes && window.frameLoaded");
  assert.deepEqual(await page.evaluate("return [vit.revision, vit.note(), vitFrames === originalFrames]"), [0, "", true]);
  await page.evaluate("resumeNotes()");
  console.log("ok  watch stages the target frame while notes are pending");
  await ready("vit.revision === 1 && !vit.moving");
  await check("desk", 1.25, 3, 2, 2, "#2.4", "Two");
  assert.equal(await page.evaluate("return playing().currentTime >= 5000 && playing().playState === 'running'"), true);
  assert.equal(await page.evaluate(`return morphs[0]?.includes("::view-transition-group(m-dot-1)")
    && states.at(-1).notes === "Updated" && document.querySelector(".vit-notes").textContent.includes("Updated")
    && parseFloat(document.querySelector(".is-active .vit-mark").style.left) > 50;`), true);
  assert.equal(await page.evaluate(`return originalFrames.disposed && originalFrames.source.signal.aborted
    && !vitFrames.disposed && !vitFrames.source.signal.aborted && frameEvents[0].frame === 2
    && frameEvents.every(detail => Object.keys(detail).join() === "frame");`), true);
  console.log("ok  shared mount, public frame events, desk morph, clocks, notes and connected client");

  await page.evaluate(`
    vit.mode = "present";
    document.querySelector('[data-act="speaker"]').click();
    window.popup = window.open("", "vit-speaker");
    window.previews = () => [...popup.document.querySelectorAll("iframe")].map(frame => frame.contentWindow.vit);
  `);
  await ready("!vit.moving && previews().length === 2 && previews().every(Boolean)");
  await page.send("Page.bringToFront");
  // Only the SVG changes, leaving manifest.json byte-for-byte unchanged.
  save({ ...right, color: "green" });
  await ready("vit.revision === 2 && !vit.moving && previews().every(v => v.revision === 1 && !v.moving)");
  assert.equal(await page.evaluate(`return [vit, previews()[0]].every(v =>
    v.deck.querySelector('.is-active .vit-mark [fill="#2ecc40" i]'));`), true);
  await check("present", 1.25, 3, 2, 2, "#2.4", "Two");
  console.log("ok  SVG-only edit and speaker previews");

  await page.evaluate(`
    remote({ type: "down", label: vit.label(), x: .2, y: .3 });
    remote({ type: "move", label: vit.label(), x: .5, y: .4 });
    remote({ type: "release" });
  `);
  const insert = { before: '#slide(title: "Added")[Added]', count: 2, split: true };
  save(insert);
  await ready("vit.revision === 3 && !vit.moving && previews().every(v => v.revision === 2 && !v.moving)");
  await check("present", 1.25, 4, 3, 1, "#3.3", "Two");
  assert.equal(await page.evaluate(`return morphs.at(-1).includes("::view-transition-group(m-dot-2)")
    && document.querySelectorAll(".is-active .vit-mark").length === 2
    && !!document.querySelector(".vit-strokes polyline");`), true);
  assert.deepEqual(await page.evaluate("return [vit.note(), ...previews().map(v => v.label())]"), ["", "3.3", "4"]);
  console.log("ok  insertion, step clamping and removal of notes");

  assert.equal(await page.evaluate(`
    popup.close();
    const link = document.createElement("a");
    link.setAttribute("href", "frames/4.1.svg");
    return vit.follow(link);
  `), true);
  await ready("vit.label() === '4' && !vit.moving");
  await page.evaluate('vit.mode = "overview";');
  await ready("!vit.moving");
  writeFileSync(source, "#let invalid = (");
  await until(() => log.includes("error:"), "invalid edit");
  await check("overview", 1.25, 4, 4, 0, "#4", "End");
  await wait(250);
  save({ after: false });
  await ready("vit.revision === 4 && !vit.moving");
  await check("overview", 1.25, 2, 1, 0, "#2.1", "Two");
  await page.evaluate(`
    await vitFrames.all();
    document.querySelector(".vit-thumb .vit-stand").dispatchEvent(new MouseEvent("click", { bubbles: true }));
  `);
  await ready("!vit.moving");
  await page.evaluate('document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));');
  await ready("!vit.moving");
  await check("present", 1.25, 2, 1, 0, "#2.1", "Two");
  console.log("ok  invalid edit, recovery, deletion, overview, rail and keyboard");

  // Pause a real SVG response. A later save must win even if the earlier
  // request finishes last. A navigation during preparation must also win.
  await page.evaluate(`
    const fetch = window.fetch;
    window.hold = () => { window.release = null; window.waitForFrame = true; };
    window.fetch = async (...args) => {
      const response = await fetch(...args);
      if (waitForFrame && args[0].endsWith("/frames/2.1.svg")) {
        window.waitForFrame = false;
        await new Promise(resolve => window.release = resolve);
      }
      return response;
    };
    hold();
  `);
  save({ note: "Superseded" });
  await ready("!!release");
  await wait(200);
  save({ note: "Latest" });
  await ready("vit.revision === 5 && !vit.moving");
  await page.evaluate("release(); hold();");
  assert.equal(await page.evaluate('return states.at(-1).notes'), "Latest");
  save({ note: "During navigation" });
  await ready("!!release");
  await page.evaluate("vit.next(); release();");
  await ready("vit.revision === 6 && !vit.moving");
  await check("present", 1.25, 3, 2, 0, "#2.2", "Two");
  assert.equal(await page.evaluate('return states.at(-1).notes'), "During navigation");
  console.log("ok  superseded rebuilds and navigation during loading");

  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  const captures = await page.evaluate("return morphs.length");
  save({ note: "Reduced" });
  await ready("vit.revision === 7 && !vit.moving");
  assert.deepEqual(await page.evaluate("return [morphs.length, states.at(-1).notes, playing().playState]"),
    [captures, "Reduced", "paused"]);
  console.log("ok  reduced motion skips morphing and pauses playback");

  // Updating defaults must leave an open settings panel and explicit choices intact.
  await page.evaluate(`
    document.querySelector('.vit-bar [data-act="settings"]').click();
    window.settings = () => {
      const panel = document.querySelector(".vit-settings");
      return [panel.open, panel.querySelector('[data-set="theme"] [aria-pressed="true"]').dataset.value,
        panel.querySelector('[data-out="ink"]').textContent, panel.querySelector('[data-out="size"]').textContent,
        panel.querySelector('[data-out="trail"]').textContent, vit.deck.dataset.pdf ?? null,
        document.querySelectorAll(".vit-trail path").length, localStorage.getItem("vit-trail")];
    };
  `);
  save({ options: ', theme: "light", pdf: none, laser: (ink: rgb("#112233"), size: 48pt, trail: 1600)' });
  await ready("vit.revision === 8");
  assert.deepEqual(await page.evaluate("return settings()"),
    [true, "light", "#112233", "48 px", "1600 ms", null, Math.ceil(1600 / TRAIL_FRAME_MS), null]);
  await page.evaluate(`
    const ink = document.querySelector('[data-set="ink"]');
    ink.value = "#abcdef";
    ink.dispatchEvent(new Event("input", { bubbles: true }));
  `);
  save({ options: ', theme: "dark", laser: (ink: rgb("#112244"), size: 26pt, trail: 0)' });
  await ready("vit.revision === 9");
  assert.deepEqual(await page.evaluate("return settings()"), [true, "dark", "#ABCDEF", "26 px", "off", "", 64, null]);
  await page.evaluate('document.querySelector(".vit-settings").close();');
  console.log("ok  laser and theme defaults, user override, trail capacity and optional PDF");

  // Supersede a real save after startViewTransition but before its update.
  // The stale capture must skip, and the next save must own the new source.
  await page.send("Emulation.setEmulatedMedia", { features: [] });
  await page.evaluate(`
    window.skips = 0;
    const start = document.startViewTransition;
    document.startViewTransition = options => {
      document.startViewTransition = start;
      const vt = start(options);
      const skip = vt.skipTransition.bind(vt);
      vt.skipTransition = () => { skips++; skip(); };
      stream.dispatchEvent(new Event("reload"));
      return vt;
    };
  `);
  save({ note: "Overtake" });
  await ready("vit.revision === 10 && !vit.moving");
  assert.deepEqual(await page.evaluate("return [skips, readyCount, vitFrames.source.signal.aborted, states.at(-1).notes]"),
    [1, 1, false, "Overtake"]);
  console.log("ok  a superseded snapshot skips its transition");

  // Simulate a bad frame response while a new build is being staged.
  await page.evaluate(`
    window.good = vitFrames;
    window.failedStage = false;
    const original = window.fetch;
    window.fetch = (...args) => {
      if (args[0].endsWith("/frames/2.2.svg")) {
        window.fetch = original;
        args[1].signal.addEventListener("abort", () => failedStage = true);
        return Promise.resolve(new Response("<svg></svg>"));
      }
      return original(...args);
    };
  `);
  save({ note: "Bad frame" });
  await ready("failedStage");
  assert.deepEqual(await page.evaluate("return [vit.revision, good === vitFrames, good.disposed, states.at(-1).notes]"),
    [10, true, false, "Overtake"]);
  save({ note: "Recovered" });
  await ready("vit.revision === 11 && !vit.moving");
  assert.equal(await page.evaluate("return good.disposed && states.at(-1).notes === 'Recovered'"), true);
  console.log("ok  failed staging preserves the live revision until a good save");

  await page.evaluate("playing().currentTime = 8000;");
  save({ follow: true });
  await ready("vit.revision === 12 && !vit.moving");
  assert.equal(await page.evaluate(`
    window.oldFits = 0;
    const track = document.querySelector('.is-active [data-typst-label="waapi-track:loop"] path');
    const measure = track.getScreenCTM.bind(track);
    track.getScreenCTM = () => { oldFits++; return measure(); };
    return playing().currentTime >= 8000 && !!waapi.of(vit.deck, "waapi").length;
  `), true);
  save({ note: "No path" });
  await ready("vit.revision === 13 && !vit.moving");
  assert.deepEqual(await page.evaluate(`
    oldFits = 0;
    window.dispatchEvent(new Event("resize"));
    return [oldFits, playing().currentTime >= 8000, readyCount];
  `), [0, true, 1]);
  console.log("ok  removed path callbacks retire and unrelated animation clocks survive");

  // A second reload during the animation must leave the committed source
  // intact until the next mount, even though the first promise is still pending.
  await page.evaluate(`
    vit.deck.addEventListener("vit:reload", () => {
      window.duringCapture = vitFrames;
      stream.dispatchEvent(new Event("reload"));
      window.heldLive = vit.moving && !duringCapture.source.signal.aborted;
    }, { once: true });
  `);
  save({ note: "During capture" });
  await ready("vit.revision === 15 && !vit.moving");
  assert.deepEqual(await page.evaluate(`
    return [heldLive, duringCapture.disposed, vitFrames.source.signal.aborted, states.at(-1).notes];
  `), [true, true, false, "During capture"]);
  console.log("ok  saves during playback leave the committed source running until handoff");

  const server = await serve(join(scratch, "deck"));
  try {
    await page.goto(server.url(), ".vit-deck[data-ready]");
    assert.equal(await page.evaluate("return !!window.stream"), false);
    assert.deepEqual(page.errors, []);
    console.log("ok  ordinary local static server stays disconnected");
  } finally { await server.close(); }
} finally {
  page?.close();
  watch?.kill();
  rmSync(scratch, { recursive: true, force: true });
}
