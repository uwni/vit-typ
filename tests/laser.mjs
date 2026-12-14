/* Persistent laser strokes through the public settings and pointer events.
   No compiler is needed: node tests/laser.mjs path/to/deck, a bundle's
   directory, which is served here over HTTP (its page reads its frames).
   This owns a fresh browser on 9473 so real pointer state cannot leak into the
   invariant suite's synthetic toolbar-hover checks. */
import { resolve } from "node:path";
import { open } from "./cdp.mjs";
import { laserTransitionPixels } from "./laser-transition.mjs";
import { install, checkSpeakerInk } from "./laser-probes.mjs";
import { serve } from "./serve.mjs";

if (!process.argv[2]) throw new Error("usage: node tests/laser.mjs path/to/deck");
const deck = await serve(resolve(process.argv[2]).replace(/\/index\.html$/, ""));
const url = deck.url();
const page = await open({ width: 1280, height: 800, port: 9473, args: ["--disable-popup-blocking"] });
let checks = 0, failed = 0, skipped = 0;
const check = (name, ok, detail = "") => {
  checks++;
  if (ok === "n/a") skipped++;
  else if (!ok) failed++;
  console.log(`${ok === "n/a" ? "n/a" : ok ? "ok" : "FAIL"} ${name}${ok === true ? "" : ": " + JSON.stringify(detail)}`);
};
const mouse = async (type, point, buttons = 0, button = "none") => {
  const bounds = await page.evaluate(`const b = vit.deck.getBoundingClientRect(); return { left: b.left, top: b.top, width: b.width, height: b.height };`);
  await page.send("Input.dispatchMouseEvent", {
    type, x: bounds.left + bounds.width * point[0], y: bounds.top + bounds.height * point[1],
    buttons, button, ...(type === "mouseMoved" ? {} : { clickCount: 1 }),
  });
};
const hover = async points => { for (const point of points) await mouse("mouseMoved", point); };
const draw = async (points, { release = true, button = "left" } = {}) => {
  const buttons = button === "left" ? 1 : 2;
  await hover([points[0]]);
  await mouse("mousePressed", points[0], buttons, button);
  try { for (const point of points) await mouse("mouseMoved", point, buttons, button); }
  finally { if (release) await mouse("mouseReleased", points.at(-1), 0, button); }
};
const shape = () => page.evaluate(`return { ...__laserTest.probe(), a: __laserTest.hit(.3,.2), b: __laserTest.hit(.7,.7), bridge: __laserTest.hit(.5,.45) };`);
const A = [[.2, .2], [.3, .2], [.4, .2]], B = [[.6, .7], [.7, .7], [.8, .7]];

try {
  await page.goto(url, ".vit-deck[data-ready]");
  const model = await install(page);
  await page.evaluate(`__laserTest.setPreference('keep'); vit.speed = 4; await __laserTest.present(${model.home}); __laserTest.clear(); return 1;`);
  await hover(A);
  check("hovering without a button does not draw persistent ink", !(await shape()).ink);
  await draw(A, { button: "right" });
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await page.evaluate(`await __laserTest.present(${model.home}); return 1;`);
  check("dragging with the right button does not draw ink", !(await shape()).ink);
  const drawingHash = await page.evaluate("return location.hash;");
  await draw(A);
  const fresh = await shape();
  check("a left-button drag draws visible ink immediately",
    fresh.visible && fresh.hasInk && fresh.a && fresh.length > 0 && fresh.boxes.some(box => box[2] > 0), fresh);
  check("a drawing gesture's click does not navigate", await page.evaluate(`return location.hash === ${JSON.stringify(drawingHash)};`));
  await hover(B);
  const released = await shape();
  check("moving after release does not continue the stroke", released.signature === fresh.signature && !released.b, released);
  await page.evaluate(`await new Promise(resolve => setTimeout(resolve, ${model.tailLimit + 100})); return 1;`);
  const rested = await shape();
  check("persistent ink remains after the fading tracer's maximum lifetime",
    rested.a && rested.signature === fresh.signature, rested);
  const redraws = await page.evaluate(`
    const original = requestAnimationFrame; let scheduled = 0;
    window.requestAnimationFrame = function(...args) { scheduled++; return original.apply(this, args); };
    try { await new Promise(resolve => setTimeout(resolve, 80)); return scheduled; }
    finally { window.requestAnimationFrame = original; }`);
  check("stationary persistent ink does not schedule a redraw loop", redraws === 0, redraws);

  const outside = await page.evaluate(`const b = vit.deck.getBoundingClientRect();
    return b.top > 4 ? { x: b.left + b.width / 2, y: b.top - 3 }
      : b.left > 4 ? { x: b.left - 3, y: b.top + b.height / 2 } : { x: -3, y: -3 };`);
  await page.evaluate(`__laserTest.clear(); return 1;`);
  await draw(A, { release: false });
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...outside, button: "left", buttons: 1 });
  for (const point of B) await mouse("mouseMoved", point, 1, "left");
  const outsideCancelled = !(await shape()).b;
  await mouse("mouseReleased", B.at(-1), 0, "left");
  await draw(B);
  const broken = await shape();
  check("leaving the stage starts a separate stroke instead of joining distant points",
    outsideCancelled && broken.a && broken.b && !broken.bridge, { outsideCancelled, ...broken });

  for (const boundary of ["cancel", "mode", "laser", "frame", "modal", "blur", "pen-up", "touch-up"]) {
    if (boundary === "frame" && model.samePageFrame === null) {
      check("a same-page frame change keeps old ink and breaks the next stroke", "n/a", "only one frame on each page"); continue;
    }
    const seen = await page.evaluate(`
      await __laserTest.present(${model.home}); __laserTest.clear();
      const test = __laserTest, boundary = ${JSON.stringify(boundary)};
      const kind = boundary === 'pen-up' ? 'pen' : boundary === 'touch-up' ? 'touch' : 'mouse';
      test.stroke([[.2,.2],[.3,.2],[.4,.2]], kind, false);
      if (boundary === 'cancel') test.pointer('pointercancel', .4, .2, kind, 0);
      if (boundary === 'mode') { vit.mode = 'desk'; await test.idle(); vit.mode = 'present'; await test.idle(); }
      if (boundary === 'laser') { test.laser(false); test.laser(true); }
      if (boundary === 'frame') { vit.go(${model.samePageFrame ?? model.home}, 0); await test.idle(); }
      if (boundary === 'modal') {
        test.key(','); document.querySelector('.vit-settings').close();
      }
      if (boundary === 'blur') dispatchEvent(new Event('blur'));
      if (boundary.endsWith('-up')) test.pointer('pointerup', .4, .2, kind, 0);
      test.pointer('pointermove', .6, .7, kind, 1); test.pointer('pointermove', .8, .7, kind, 1);
      const requiresPress = !test.hit(.7,.7);
      const hash = location.hash;
      test.pointer('pointerup', .8, .7, kind, 0);
      test.pointer('click', .8, .7, kind, 0);
      test.stroke([[.6,.7],[.7,.7],[.8,.7]], kind);
      return { ...test.probe(), a: test.hit(.3,.2), b: test.hit(.7,.7), bridge: test.hit(.5,.45),
        requiresPress, clickHeld: location.hash === hash };`);
    check(`${boundary} keeps old ink and requires a new press for the next stroke`,
      seen.requiresPress && seen.clickHeld && seen.a && seen.b && !seen.bridge, seen);
  }

  const immediate = await page.evaluate(`
    __laserTest.clear();
    __laserTest.stroke([[.2,.2],[.3,.2],[.4,.2]]);
    return { ...__laserTest.probe(), hit: __laserTest.hit(.3,.2) };`);
  check("same-task pointer dispatch commits visible geometry before returning", immediate.ink && immediate.hit, immediate);
  const afterSettings = await page.evaluate(`
    const panel = document.querySelector('.vit-settings');
    document.querySelector('.vit-bar [data-act="settings"]').click();
    const button = panel.querySelector('[data-set="trail-mode"] [data-value="keep"]');
    const b = button.getBoundingClientRect();
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles:true, pointerType:'mouse',
      pointerId:17, button:0, buttons:1, clientX:b.left+b.width/2, clientY:b.top+b.height/2 }));
    button.click(); panel.close(); __laserTest.clear();
    __laserTest.stroke([[.45,.5],[.5,.5],[.55,.5]]);
    return { ink:__laserTest.probe(), middle:__laserTest.hit(.5,.5) };`);
  check("closing settings immediately restores drawing through its former position", afterSettings.middle, afterSettings);
  await page.evaluate(`__laserTest.clear(); __laserTest.stroke([[.2,.2],[.3,.2],[.4,.2]]); return 1;`);
  await page.evaluate(`__laserTest.laser(false); return 1;`);
  const off = await shape();
  await hover(B);
  const afterOffMove = await shape();
  check("laser off leaves existing ink visible and stops recording movement",
    off.a && afterOffMove.signature === off.signature && !afterOffMove.b, afterOffMove);
  const navigation = await page.evaluate("return { before: location.hash, available: !!vit.after() };");
  if (navigation.available) {
    await hover([[.6, .88]]);
    await mouse("mousePressed", [.6, .88], 1, "left");
    await mouse("mouseReleased", [.6, .88], 0, "left");
    await page.evaluate("await __laserTest.idle(); return 1;");
    check("turning the laser off restores ordinary click navigation",
      await page.evaluate(`return location.hash !== ${JSON.stringify(navigation.before)};`));
    await page.evaluate(`vit.go(${model.home}, 0); await __laserTest.idle(); return 1;`);
    await page.evaluate(`
      __laserTest.laser(true); __laserTest.clear();
      window.__laserClaimTest = { hash: location.hash, clicks: 0 };
      window.__laserClaimClick = event => { if (event.isTrusted) window.__laserClaimTest.clicks++; };
      addEventListener('click', window.__laserClaimClick, true); return 1;`);
    let claim;
    try {
      await draw(A, { release: false });
      await page.evaluate("__laserTest.laser(false); return 1;");
      await mouse("mouseReleased", A.at(-1), 0, "left");
      claim = await page.evaluate(`await __laserTest.idle(); return {
        consumed: location.hash === window.__laserClaimTest.hash, oldClicks: window.__laserClaimTest.clicks };`);
      await hover([[.6, .88]]);
      await mouse("mousePressed", [.6, .88], 1, "left");
      await mouse("mouseReleased", [.6, .88], 0, "left");
      const next = await page.evaluate(`await __laserTest.idle(); return {
        navigated: location.hash !== window.__laserClaimTest.hash, clicks: window.__laserClaimTest.clicks };`);
      check("a drag claimed before laser-off consumes its click without swallowing the next press",
        claim.consumed && claim.oldClicks === 1 && next.navigated && next.clicks === 2, { ...claim, ...next });
    } finally {
      await page.evaluate(`removeEventListener('click', window.__laserClaimClick, true);
        delete window.__laserClaimClick; delete window.__laserClaimTest; return 1;`);
    }
    await page.evaluate(`vit.go(${model.home}, 0); await __laserTest.idle(); return 1;`);
  } else {
    check("turning the laser off restores ordinary click navigation", "n/a", "no next position");
    check("a drag claimed before laser-off consumes its click without swallowing the next press", "n/a", "no next position");
  }
  for (const mode of ["desk", "overview"]) {
    const seen = await page.evaluate(`vit.mode = ${JSON.stringify(mode)}; await __laserTest.idle(); return __laserTest.probe();`);
    check(`${mode} hides persistent ink`, !seen.visible, seen);
  }
  await page.evaluate(`await __laserTest.present(${model.home}); return 1;`);
  check("returning to presentation restores the ink", (await shape()).a);

  if (model.away !== null) {
    await page.evaluate(`await __laserTest.present(${model.home}); __laserTest.clear(); return 1;`);
    await draw(A);
    await page.evaluate(`await __laserTest.present(${model.away}); return 1;`);
    check("another semantic page starts without the first page's ink", !(await shape()).a);
    await draw(B);
    await page.evaluate(`await __laserTest.present(${model.home}); return 1;`);
    const home = await shape();
    check("returning restores the page's own ink without another page's strokes", home.a && !home.b, home);
    const cleared = await page.evaluate(`const hash = location.hash; __laserTest.clear(); return { ...__laserTest.probe(), held: hash === location.hash };`);
    check("the clear key removes current-page ink without navigating", !cleared.ink && cleared.held, cleared);
    await page.evaluate(`await __laserTest.present(${model.away}); return 1;`);
    check("clearing one page leaves another page's ink intact", (await shape()).b);
  } else check("semantic pages keep separate ink and clear independently", "n/a", "only one page");
  const clearUI = await page.evaluate(`
    let clear = document.querySelector('.vit-bar [data-act="clear-strokes"]');
    if (!clear) { document.querySelector('.vit-bar [data-act="settings"]').click(); clear = document.querySelector('.vit-settings [data-act="clear-strokes"]'); }
    const hash = location.hash;
    if (!clear) throw new Error('missing clear-strokes action'); clear.click();
    const panel = document.querySelector('.vit-settings'); if (panel.open) panel.close();
    return { ...__laserTest.probe(), held: hash === location.hash };`);
  check("the clear action removes ink without navigating", !clearUI.ink && clearUI.held, clearUI);

  if (model.stepFrame >= 0) {
    await page.evaluate(`await __laserTest.present(${model.stepFrame}); __laserTest.clear(); return 1;`);
    await draw(A);
    await page.evaluate(`vit.go(${model.stepFrame}, 1); await __laserTest.idle(); return 1;`);
    check("animation steps on the same page share its ink", (await shape()).a);
  } else check("animation steps on the same page share its ink", "n/a", "no animation steps");

  await page.evaluate(`await __laserTest.present(${model.home}); __laserTest.clear(); return 1;`);
  await draw(A);
  await page.send("Emulation.setDeviceMetricsOverride", { width: 960, height: 700, deviceScaleFactor: 1, mobile: false });
  await page.evaluate(`await __laserTest.idle(); return 1;`);
  const resized = await shape();
  check("resizing keeps ink aligned to the same place on the slide", resized.a && resized.visible, resized);
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

  await checkSpeakerInk(page, model, check);

  for (const result of await laserTransitionPixels(page, model)) {
    check(`new ink is visibly painted during a frozen native transition onto an ${result.kind} target`,
      result.available ? result.passed : "n/a", result);
  }

  await page.goto(url, ".vit-deck[data-ready]");
  const reloaded = await install(page);
  const empty = await shape();
  check("reload retains the selected mode preference and clears session ink",
    reloaded.initialPreference === "keep" && empty.allLength === 0
      && await page.evaluate(`return localStorage.getItem('vit-trail-mode') === 'keep';`), { reloaded, empty });
  await page.evaluate(`vit.speed = 4; await __laserTest.present(${reloaded.home}); return 1;`);
  await draw(A);
  check("the restored preference actually records persistent ink", (await shape()).a);
  const reset = await page.evaluate(`
    document.querySelector('.vit-bar [data-act="settings"]').click();
    document.querySelector('.vit-settings [data-act="reset"]').click();
    document.querySelector('.vit-settings').close();
    return { value: __laserTest.preference(), stored: localStorage.getItem('vit-trail-mode') };`);
  check("reset restores the original preference", reset.value === model.initialPreference, reset);
  await page.evaluate(`__laserTest.setPreference('fade'); __laserTest.clear(); return 1;`);
  for (const point of A) {
    await hover([point]);
    await page.evaluate(`await new Promise(resolve => requestAnimationFrame(resolve)); return 1;`);
  }
  const fading = await page.evaluate(`return [...document.querySelectorAll('.vit-trail path[d]')].some(path => path.getTotalLength() > 1);`);
  await page.evaluate(`await new Promise(resolve => setTimeout(resolve, ${model.tailLimit + 100})); return 1;`);
  const faded = await page.evaluate(`return [...document.querySelectorAll('.vit-trail path[d]')].every(path => path.getTotalLength() === 0);`);
  check("the original fading tracer still draws and expires", fading && faded, { fading, faded });
  check("the browser reported no errors", page.errors.length === 0, page.errors);
  console.log(`${checks - failed - skipped}/${checks - skipped} laser checks hold${skipped ? `, ${skipped} not applicable` : ""}`);
  if (failed) process.exitCode = 1;
} finally { page.close(); await deck.close(); }
