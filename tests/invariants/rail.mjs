import { open } from "../cdp.mjs";
import { check, unavailable } from "./context.mjs";

export async function checkRail({ page, address }) {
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
}
