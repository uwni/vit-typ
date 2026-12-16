import { check, unavailable } from "./context.mjs";

export async function checkMotion({ page, model, labels }) {
  // A <use> instance has its own CSS animations, invisible to getAnimations().
  // Measure the rendered geometry of a constant keyframe in each copy.
  {
    const widths = await page.evaluate(`
      const probe = document.createElement('div');
      probe.innerHTML = '<style>@keyframes vit-probe { from, to { width: 20px } }</style>'
        + '<svg><g id="vit-probe"><rect width="10" height="10" style="animation:vit-probe 1s infinite"/></g></svg>'
        + '<svg class="vit-stand"><use href="#vit-probe"/></svg>'
        + '<svg class="vit-plate" style="display:block"><use href="#vit-probe"/></svg>';
      document.body.append(probe);
      try {
        await new Promise(resolve => requestAnimationFrame(resolve));
        return [...probe.querySelectorAll('g, use')].map(node => node.getBBox().width);
      } finally { probe.remove(); }`);
    check("SVG animations play on stage while the thumbnail and plate stay static",
      widths.join() === "20,10,10", JSON.stringify(widths));
  }

  /* A transition may carry settings of its own. The Typst side turns them into
     a rule and names it after what it holds, and the name travels as one of the
     transition's types. The stylesheet is the only place they are read. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'present'; await window.__settle(300);
      const all = [...document.querySelectorAll('.vit-deck .vit-slide')];
      const frame = all.findIndex(slide => /set-duration-\\d+ms/.test(slide.dataset.transition || ''));
      if (frame < 1) return null;
      const milliseconds = +/set-duration-(\\d+)ms/.exec(all[frame].dataset.transition)[1];
      await window.__done(() => window.vit.go(frame - 1));
      const real = document.startViewTransition.bind(document); let transition;
      document.startViewTransition = options => (transition = real(options));
      window.vit.go(frame); await transition.ready;
      const styleOf = pseudoElement => getComputedStyle(document.documentElement, pseudoElement);
      const out = { milliseconds, types: [...transition.types],
                    ran: styleOf('::view-transition-group(root)').animationDuration };
      document.startViewTransition = real;
      await transition.finished.catch(() => { });
      return out;`);
    check("a transition's own settings reach the stylesheet",
      !result ? unavailable() : result.ran === `${result.milliseconds / 1000}s`,
      result ? `asked for ${result.milliseconds}ms, group ran ${result.ran} · ${result.types.join(" ")}` : "no page in this deck sets any");
  }

  /* An element that runs along a path is placed by `offset-path`, a string of
     pixels measured against the frame's own box, so it is only right once the
     frame is on screen, and it has to be measured again whenever that box
     changes. Wrong, and the thing sits in a corner of the page. */
  {
    const groupIndex = await page.evaluate(`
      await vitFrames.all();
      const groups = [...document.querySelectorAll('.vit-deck .vit-group')];
      const track = document.querySelector('[data-typst-label^="waapi-track:"]');
      return track ? groups.findIndex(group => group.contains(track)) : -1;`);
    const result = groupIndex < 0 ? null : await page.evaluate(`
      const at = '#${groupIndex < 0 ? 1 : model[groupIndex].labels[0]}';
      const out = {};
      for (const mode of ['present', 'desk']) {
        window.vit.mode = mode; await window.__settle(500);
        await window.__done(() => { location.hash = '#${labels[0]}'; }); await window.__settle(200);
        await window.__done(() => { location.hash = at; }); await window.__settle(300);
        const slide = document.querySelector('.vit-slide.is-active');
        const track = slide.querySelector('[data-typst-label^="waapi-track:"] path');
        const dot = [...slide.querySelectorAll('*')].find(element => getComputedStyle(element).offsetPath !== 'none');
        if (!track || !dot) { out[mode] = { missing: true }; continue; }
        const trackBox = track.getBoundingClientRect(), dotBox = dot.getBoundingClientRect();
        const centreX = dotBox.x + dotBox.width / 2, centreY = dotBox.y + dotBox.height / 2;
        out[mode] = { on: centreX >= trackBox.x - 3 && centreX <= trackBox.right + 3 && centreY >= trackBox.y - 3 && centreY <= trackBox.bottom + 3,
                      dot: [Math.round(centreX), Math.round(centreY)],
                      track: [Math.round(trackBox.x), Math.round(trackBox.y), Math.round(trackBox.right), Math.round(trackBox.bottom)] };
      }
      return out;`);
    check("an element that follows a path is on it, in every mode",
      !result ? unavailable() : result.present?.on === true && result.desk?.on === true,
      result ? JSON.stringify(result) : "no deck in this document follows a path");
  }

  /* A drawing that plays itself is the page's, not the deck's: the deck only
     decides when it may run, and a page not on stage is still. */
  {
    /* A frame with states and no steps is one that plays them itself. */
    const groupIndex = await page.evaluate(`
      await vitFrames.all();
      const groups = [...document.querySelectorAll('.vit-deck .vit-group')];
      for (const [index, group] of groups.entries())
        for (const slide of group.querySelectorAll('.vit-slide'))
          if (!window.__stepOf(slide) && slide.querySelector('[data-tween-at]')) return index;
      return -1;`);
    const result = groupIndex < 0 ? null : await page.evaluate(`
      window.vit.mode = 'present';
      await window.__done(() => { location.hash = '#${groupIndex < 0 ? 1 : model[groupIndex].labels[0]}'; });
      await window.__settle(300);
      const slide = document.querySelector('.vit-slide.is-active');
      const play = animations => [...new Set(animations.map(animation => animation.playState))].sort();
      const here = play(slide.getAnimations({ subtree: true }));
      const probe = document.createElement('div');
      probe.innerHTML = '<style>@keyframes vit-motion-probe { to { opacity: 0 } }</style>'
        + '<span style="animation:vit-motion-probe 10s infinite">test</span>';
      slide.append(probe);
      const css = probe.lastElementChild.getAnimations()[0];
      const state = () => play(slide.getAnimations({ subtree: true })).join();
      const visibility = hidden => {
        if (hidden) Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        else delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      };
      const black = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', cancelable: true }));
      const motion = {};
      try {
        visibility(true);
        await window.__settle(100);
        motion.hidden = state();
        const time = css.currentTime;
        await window.__settle(100);
        motion.frozen = time === css.currentTime;
        visibility(false);
        await window.__settle(100);
        motion.resumed = state();
        motion.advanced = css.currentTime > time;
        black();
        motion.black = state();
        black();
        motion.visible = state();
        vit.mode = 'desk';
        motion.capture = state();
        await window.__settle(1200);
        motion.desk = state();
      } finally {
        if (Object.hasOwn(document, 'hidden')) visibility(false);
        if (document.body.classList.contains('vit-black')) black();
        probe.remove();
      }
      await window.__done(window.vit.prev);
      await window.__settle(300);
      return { here, motion, away: play(slide.getAnimations({ subtree: true })) };`);
    const m = result?.motion;
    check("CSS and tween pause during capture, blackout and hidden tabs, then resume",
      !m ? unavailable() : m.hidden === "paused" && m.frozen && m.advanced && m.resumed === "running"
        && m.black === "paused" && m.visible === "running" && m.capture === "paused" && m.desk === "running",
      JSON.stringify(m));
    check("a drawing that plays itself runs on stage and is still off it",
      !result ? unavailable() : result.here.includes("running") && result.away.length > 0 && result.away.every(state => state === "paused"),
      result ? JSON.stringify(result) : "no drawing in this deck plays itself");
  }
}
