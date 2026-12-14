import { open } from "../cdp.mjs";
import { check, same } from "./context.mjs";

export async function checkPositions({ page, address, labels }) {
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
}
