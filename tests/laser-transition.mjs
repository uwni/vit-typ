/* Pixel evidence on the caller's existing browser. Freeze a real transition
   so screenshots cannot accidentally observe the completed page instead. */
export const laserTransitionPixels = async (page, model) => {
  const kinds = ["existing", "empty"];
  const available = await page.evaluate(`return typeof document.startViewTransition === 'function'
    && !matchMedia('(prefers-reduced-motion: reduce)').matches
    && +vit.deck.dataset.duration > 0;`);
  if (!available || model.away === null) return kinds.map(kind => ({ kind, available: false, reason: "requires two pages with native View Transitions" }));
  const hasEffect = await page.evaluate(`return !![...vit.deck.querySelectorAll('.vit-slide')][${Math.max(model.home, model.away)}]?.dataset.transition;`);
  if (!hasEffect) return kinds.map(kind => ({ kind, available: false, reason: "the selected pages have no transition" }));
  const prior = await page.evaluate(`
    const panel = document.querySelector('.vit-settings');
    document.querySelector('.vit-bar [data-act="settings"]').click();
    const values = { ink: panel.querySelector('[data-set="ink"]').value,
      size: panel.querySelector('[data-set="size"]').value, speed: vit.speed };
    panel.close(); return values;`);
  const settings = (ink, size) => page.evaluate(`
    document.querySelector('.vit-bar [data-act="settings"]').click();
    const panel = document.querySelector('.vit-settings');
    for (const [name, value] of ${JSON.stringify([["ink", ink], ["size", size]])}) {
      const control = panel.querySelector('[data-set="' + name + '"]');
      control.value = value; control.dispatchEvent(new Event('input', { bubbles: true }));
    }
    panel.close(); return 1;`);
  const dispose = () => page.evaluate(`
    const probe = window.__laserVT;
    if (probe) {
      try {
        if (probe.transition) { probe.transition.skipTransition(); await probe.transition.finished.catch(() => {}); }
        await __laserTest.idle();
      } finally {
        document.startViewTransition = probe.original;
        for (const animation of probe.paused) {
          const slide = animation.effect?.target?.closest?.('.vit-slide');
          if (animation.playState === 'paused' && (!slide || slide.classList.contains('is-active'))) animation.play();
        }
        delete window.__laserVT;
      }
    }
    return 1;`);
  const shot = async () => (await page.send("Page.captureScreenshot", {
    format: "png", fromSurface: true, captureBeyondViewport: false,
  })).data;
  const results = [];
  try {
    await settings("#00ff00", "24");
    await page.evaluate(`__laserTest.setPreference('keep'); vit.speed = 1; return 1;`);
    for (const kind of kinds) {
      try {
        const setup = await page.evaluate(`
          await __laserTest.present(${model.home}); __laserTest.clear();
          const draw = y => {
            __laserTest.pointer('pointerdown', .15, y, 'mouse', 1);
            for (let i = 0; i <= 16; i++) __laserTest.pointer('pointermove', .15 + .1 * i / 16, y, 'mouse', 1);
            __laserTest.pointer('pointerup', .25, y, 'mouse', 0);
            __laserTest.pointer('click', .25, y, 'mouse', 0);
          };
          if (${JSON.stringify(kind)} === 'existing') draw(.65);
          const seeded = __laserTest.probe().ink;
          await __laserTest.present(${model.away});
          const probe = window.__laserVT = { original: document.startViewTransition,
            transition: null, finished: false, paused: [], draw,
            paint: () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))) };
          for (const animation of document.getAnimations()) if (animation.playState === 'running') {
            animation.pause(); probe.paused.push(animation);
          }
          probe.freeze = () => {
            const animations = document.getAnimations().filter(animation => animation.effect?.pseudoElement?.startsWith('::view-transition'));
            if (!animations.length) throw new Error('native transition has no animations to freeze');
            const midpoint = Math.max(...animations.map(animation => animation.effect.getComputedTiming().endTime).filter(Number.isFinite)) / 2;
            for (const animation of animations) { animation.pause(); animation.currentTime = midpoint; }
          };
          document.startViewTransition = function(...args) {
            const transition = probe.original.apply(this, args); probe.transition = transition;
            transition.finished.then(() => { probe.finished = true; }, () => { probe.finished = true; });
            transition.ready.then(probe.freeze, () => {}); return transition;
          };
          vit.go(${model.home}, 0);
          if (!probe.transition) return { available: false, reason: 'navigation did not start a native transition' };
          await probe.transition.ready; probe.freeze(); await probe.paint();
          return { available: true, seeded, moving: vit.moving, finished: probe.finished,
            targetVertices: [...document.querySelectorAll('.vit-strokes polyline')]
              .reduce((sum, line) => sum + line.points.numberOfItems, 0) };`);
        if (!setup.available) { results.push({ kind, ...setup }); continue; }
        const before = await shot();
        const immediate = await page.evaluate(`
          const vertices = () => [...document.querySelectorAll('.vit-strokes polyline')].reduce((sum, line) => sum + line.points.numberOfItems, 0);
          const before = vertices(); window.__laserVT.draw(.85);
          return { before, after: vertices(), moving: vit.moving };`);
        await page.evaluate(`await window.__laserVT.paint(); return 1;`);
        const after = await shot();
        const result = await page.evaluate(`
          const decode = async data => {
            const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode();
            const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
            const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
            return { width: image.width, height: image.height, data: context.getImageData(0, 0, image.width, image.height).data };
          };
          const before = await decode(${JSON.stringify(before)}), after = await decode(${JSON.stringify(after)});
          const box = vit.deck.getBoundingClientRect();
          const x = Math.round((box.left + box.width * .2) * after.width / innerWidth);
          const y = Math.round((box.top + box.height * .85) * after.height / innerHeight);
          const sample = image => {
            const sum = [0, 0, 0];
            for (let py = y - 1; py <= y + 1; py++) for (let px = x - 1; px <= x + 1; px++) {
              const offset = (py * image.width + px) * 4;
              for (let channel = 0; channel < 3; channel++) sum[channel] += image.data[offset + channel];
            }
            return sum.map(value => Math.round(value / 9));
          };
          const old = sample(before), next = sample(after), green = rgb => rgb[1] - Math.max(rgb[0], rgb[2]);
          return { moving: vit.moving, finished: window.__laserVT.finished, before: old, after: next,
            gain: green(next) - green(old), green: green(next),
            sameSize: before.width === after.width && before.height === after.height };`);
        results.push({ kind, available: true, setup, immediate, ...result,
          passed: setup.seeded === (kind === "existing") && (kind === "existing" ? setup.targetVertices > 1 : setup.targetVertices === 0)
            && setup.moving && !setup.finished && immediate.moving && immediate.after > immediate.before
            && result.moving && !result.finished && result.sameSize && result.gain >= 50 && result.green >= 60 });
      } finally { await dispose(); }
    }
  } finally {
    try { await dispose(); }
    finally {
      await settings(prior.ink, prior.size);
      await page.evaluate(`vit.speed = ${JSON.stringify(prior.speed)}; return 1;`);
    }
  }
  return results;
};
