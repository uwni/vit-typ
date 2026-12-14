import { check, same, unavailable, applicable } from "./context.mjs";

export async function checkModes({ page, model, labels, frameCount }) {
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
}
