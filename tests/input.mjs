/* Actual browser input, including the <html> hit target during a View
   Transition. Run against an existing deck; no Typst compiler is needed:
     node tests/input.mjs examples/tutorial */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { open } from "./cdp.mjs";
import { serve } from "./serve.mjs";

export const rapidInput = async page => {
  const count = await page.evaluate(`
    const counts = (vit.deck.dataset.steps || '').split(' ').filter(Boolean).map(Number);
    return Math.min(3, counts.reduce((sum, steps) => sum + steps + 1, 0) - 1);`);
  if (count < 2) return null;
  await page.evaluate(`
    window.__inputEvents = [];
    window.__inputTransitions = 0;
    window.__inputStartTransition = document.startViewTransition;
    if (typeof window.__inputStartTransition === 'function') document.startViewTransition = function(...args) {
      window.__inputTransitions++;
      return window.__inputStartTransition.apply(this, args);
    };
    window.__inputListen = event => window.__inputEvents.push({
      kind: event.type, at: event.timeStamp, trusted: event.isTrusted,
      target: event.target.tagName, moving: vit.moving, deltaY: event.deltaY,
    });
    for (const type of ['click', 'wheel']) addEventListener(type, window.__inputListen, { capture: true });
    return 1;`);
  const results = [];
  try {
    for (const kind of ["click", "wheel"]) {
      const point = await page.evaluate(`
        vit.mode = 'present'; vit.go(0, 0);
        const start = performance.now();
        while (vit.moving) {
          if (performance.now() - start > 6000) throw new Error('setup did not settle');
          await new Promise(resolve => requestAnimationFrame(resolve));
        }
        window.__inputEvents = [];
        window.__inputTransitions = 0;
        const bounds = vit.deck.getBoundingClientRect();
        return { x: bounds.left + bounds.width * .6, y: bounds.top + bounds.height * .88 };`);
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
      for (let press = 0; press < count; press++) {
        if (kind === "click") {
          await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
          await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
        } else {
          await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...point, deltaX: 0, deltaY: 100 });
        }
      }
      results.push(await page.evaluate(`
        const start = performance.now();
        while (vit.moving) {
          if (performance.now() - start > 6000) throw new Error('rapid input did not settle');
          await new Promise(resolve => requestAnimationFrame(resolve));
        }
        const steps = (vit.deck.dataset.steps || '').split(' ').filter(Boolean).map(Number);
        const labels = steps.flatMap((steps, frame) => Array.from({ length: steps + 1 }, (_, step) => vit.label(frame, step)));
        const events = window.__inputEvents.filter(event => event.kind === ${JSON.stringify(kind)});
        const gaps = events.slice(1).map((event, index) => event.at - events[index].at);
        return { kind: ${JSON.stringify(kind)}, count: ${count}, hash: location.hash,
          expected: '#' + labels[${count}], events, gaps,
          allTrusted: events.length === ${count} && events.every(event => event.trusted),
          rapid: gaps.length > 0 && gaps.every(gap => gap < 300),
          transitions: window.__inputTransitions,
          duringTransition: events.slice(1).some(event => event.moving) };`));
    }
  } finally {
    await page.evaluate(`
      for (const type of ['click', 'wheel']) removeEventListener(type, window.__inputListen, { capture: true });
      document.startViewTransition = window.__inputStartTransition;
      delete window.__inputStartTransition; delete window.__inputTransitions;
      delete window.__inputListen; delete window.__inputEvents; return 1;`);
  }
  return results;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  /* a bundle's directory, served here: its page reads its frames over HTTP */
  const deck = await serve(resolve(process.argv[2] ?? "examples/tutorial").replace(/\/index\.html$/, ""));
  const page = await open({ width: 1280, height: 800, port: 9468 });
  try {
    await page.goto(deck.url(), ".vit-deck[data-ready]");
    const results = await rapidInput(page);
    if (!results) throw new Error("rapid input needs at least three positions");
    for (const result of results) {
      const ok = result.hash === result.expected && result.allTrusted && result.rapid
        && (result.duringTransition || result.transitions === 0);
      console.log(`${ok ? "ok" : "FAIL"} rapid ${result.kind}: ${JSON.stringify(result)}`);
      if (!ok) process.exitCode = 1;
    }
    if (page.errors.length) { console.error(page.errors); process.exitCode = 1; }
  } finally { page.close(); await deck.close(); }
}
