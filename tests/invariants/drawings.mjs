import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { open } from "../cdp.mjs";
import { ROOT, check, same, unavailable, applicable, WAIT_FOR_DRAWINGS } from "./context.mjs";

export async function checkDrawings({ page, address, model, frameCount, drawings, file }) {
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
     `waapi-anim` or a path follower) or steps of its own to cut short: a move onto such a frame
     asks, a move between two frames with neither asks nothing. */
  if (applicable(frameCount > 1, [
    "navigation enumerates animations only on the old and new frames",
    "and none between frames where nothing runs by itself",
  ], "requires at least two frames")) {
    const result = await page.evaluate(`
      window.vit.mode = 'present'; await window.__settle(400);
      await vitFrames.all();
      const slides = [...vit.deck.querySelectorAll('.vit-slide')];
      const runs = slides.map(slide => !!slide.querySelector('[data-typst-label="tween-play"], waapi-anim, .vit-follow'));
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

  /* A jump restores the same nodes before capture. Only the current
     drawing and its neighbours should remain after the idle callback. */
  const retention = "presentation keeps only adjacent drawings and restores the same SVG on a jump";
  const names = "hidden neighbours do not claim transition names";
  if (applicable(frameCount >= 5, [retention, names], "requires at least five frames")) {
    const result = await page.evaluate(`
      ${WAIT_FOR_DRAWINGS}
      vit.mode = 'present';
      await vitFrames.all();
      const pages = [...vit.deck.querySelectorAll('.vit-page')];
      const drawings = pages.map(page => page.querySelector(':scope > svg'));
      const ends = [1, pages.length - 2];
      if (vit.index === ends[0]) ends.reverse();
      const checks = [];
      let repeated = 0;
      const onFrame = () => repeated++;
      document.addEventListener('vit:frame', onFrame);
      try {
        for (const target of [...ends, ends[0]]) {
          let beforeCapture = false;
          vit.deck.addEventListener('vit:move-begin', event => {
            beforeCapture = event.detail.index === target && drawings[target]?.parentNode === pages[target];
          }, { once: true });
          await window.__done(() => vit.go(target, 0));
          const attached = await attachedFrames(3);
          const neighbours = [target - 1, target + 1].map(i => pages[i].closest('.vit-slide'));
          const marks = neighbours.flatMap(slide => [...slide.querySelectorAll('.vit-mark')]);
          checks.push({ target, attached, beforeCapture,
            same: vit.deck.querySelector('.vit-slide.is-active .vit-page > svg') === drawings[target],
            hidden: neighbours.every(slide => getComputedStyle(slide).visibility === 'hidden'),
            marks: marks.length,
            named: marks.filter(mark => getComputedStyle(mark).viewTransitionName !== 'none').length });
        }
        await vitFrames.all();
        return { checks, repeated, restored: drawings.every((svg, i) => svg && svg.parentNode === pages[i]) };
      } finally { document.removeEventListener('vit:frame', onFrame); }`);
    check(retention, !result.repeated && result.restored && result.checks.every(
      ({ attached, target, same, beforeCapture, hidden }) =>
        beforeCapture && same && hidden && attached.join() === [target - 1, target, target + 1].join()
    ), JSON.stringify(result));
    check(names, result.checks.some(item => item.marks) ? result.checks.every(item => !item.named) : unavailable(),
      JSON.stringify(result.checks));
  }
}
