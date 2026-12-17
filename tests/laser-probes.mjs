// Browser-side probes for the stage and the live speaker mirror.
export const install = page => page.evaluate(`
  if (!document.querySelector('svg.vit-strokes')) throw new Error('compiled HTML has no persistent laser overlay');
  const key = key => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  const idle = async () => {
    const start = performance.now();
    while (vit.moving) {
      if (performance.now() - start > 5000) throw new Error('laser setup did not settle');
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  };
  const panel = () => document.querySelector('.vit-settings');
  const openSettings = () => { if (!panel().open) document.querySelector('.vit-bar [data-act="settings"]').click(); };
  const preference = () => {
    openSettings();
    const control = panel().querySelector('[data-set="trail-mode"]');
    if (!control) throw new Error('missing trail-mode setting');
    const value = control.matches('input, select') ? control.value
      : control.querySelector('[aria-pressed="true"]')?.dataset.value;
    panel().close(); return value;
  };
  const setPreference = value => {
    openSettings();
    const control = panel().querySelector('[data-set="trail-mode"]');
    if (!control) throw new Error('missing trail-mode setting');
    if (control.matches('input, select')) {
      control.value = value; control.dispatchEvent(new Event('input', { bubbles: true }));
    } else control.querySelector('[data-value="' + value + '"]').click();
    panel().close();
  };
  const laser = on => { if (document.body.classList.contains('vit-lasing') !== on) key('l'); };
  const clear = () => key('c');
  const present = async (frame, step = 0) => {
    vit.mode = 'present'; await idle(); vit.go(frame, step); await idle(); laser(true);
  };
  const painted = line => {
    const style = getComputedStyle(line);
    return line.getClientRects().length && style.visibility !== 'hidden' && +style.opacity > 0
      && +style.strokeOpacity > 0 && style.stroke !== 'none' && parseFloat(style.strokeWidth) > 0;
  };
  const probe = () => {
    const svg = document.querySelector('svg.vit-strokes'), style = getComputedStyle(svg);
    const lines = [...svg.querySelectorAll('polyline')];
    const visible = style.display !== 'none' && style.visibility !== 'hidden' && +style.opacity > 0;
    const active = lines.filter(line => visible && painted(line) && line.getTotalLength() > 1);
    return { visible, ink: active.length > 0, hasInk: svg.classList.contains('has-ink'),
      length: active.reduce((sum, line) => sum + line.getTotalLength(), 0),
      allLength: lines.reduce((sum, line) => sum + line.getTotalLength(), 0),
      boxes: active.map(line => { const box = line.getBBox(); return [box.x, box.y, box.width, box.height]; }),
      signature: active.map(line => line.getAttribute('points')).join('|') };
  };
  const hit = (x, y) => {
    const bounds = vit.deck.getBoundingClientRect(), svg = document.querySelector('svg.vit-strokes');
    if (!probe().visible) return false;
    const point = new DOMPoint(bounds.left + bounds.width * x, bounds.top + bounds.height * y);
    return [...svg.querySelectorAll('polyline')].some(line => painted(line) && line.getTotalLength() > 1
      && line.isPointInStroke(point.matrixTransform(line.getScreenCTM().inverse())));
  };
  const pointer = (type, x, y, pointerType = 'mouse', buttons = /^(pointerdown|pointermove)$/.test(type) ? 1 : 0) => {
    const bounds = vit.deck.getBoundingClientRect();
    const clientX = bounds.left + bounds.width * x, clientY = bounds.top + bounds.height * y;
    const target = document.elementFromPoint(clientX, clientY) || document;
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType, pointerId: 17, isPrimary: true,
      button: /^(pointermove|pointercancel)$/.test(type) ? -1 : 0, buttons, clientX, clientY }));
  };
  const stroke = (points, pointerType = 'mouse', release = true) => {
    pointer('pointerdown', ...points[0], pointerType, 1);
    for (const point of points) pointer('pointermove', ...point, pointerType, 1);
    if (release) {
      pointer('pointerup', ...points.at(-1), pointerType, 0);
      pointer('click', ...points.at(-1), pointerType, 0);
    }
  };
  const groups = new Map(), steps = (vit.deck.dataset.steps || '').split(' ').map(Number);
  for (let frame = 0; frame < vit.total; frame++) {
    const label = vit.label(frame, 0).split('.')[0];
    if (!groups.has(label)) groups.set(label, []); groups.get(label).push(frame);
  }
  const home = [...groups.values()].find(frames => frames.length > 1) || [...groups.values()][0];
  window.__laserTest = { key, idle, preference, setPreference, laser, clear, present, probe, hit, pointer, stroke };
  const initialPreference = preference();
  const tailLimit = Number(panel().querySelector('[data-set="trail"] [role="slider"]')?.getAttribute('aria-valuemax'));
  if (!Number.isFinite(tailLimit) || tailLimit <= 0) throw new Error('tracer slider has no positive aria-valuemax');
  return { home: home[0], samePageFrame: home[1] ?? null,
    away: [...groups.values()].find(frames => frames[0] !== home[0])?.[0] ?? null,
    stepFrame: steps.findIndex(count => count > 0), initialPreference, tailLimit };`);

export async function checkSpeakerInk(page, model, check) {
  await page.evaluate(`await __laserTest.present(${model.home}); __laserTest.clear(); __laserTest.key('s'); return 1;`);
  let speakerResult;
  try {
    speakerResult = await page.evaluate(`
      const speaker = window.open('', 'vit-speaker');
      if (!speaker || speaker.closed) throw new Error('speaker window did not open');
      try {
        const start = performance.now();
        // The popup navigates from about:blank to the deck's speaker.html.
        let doc, frame, svg;
        do {
          doc = speaker.document;
          frame = doc.querySelector('main iframe'); svg = doc.querySelector('svg.vit-strokes');
          if (frame?.clientWidth && frame.clientHeight && svg) break;
          if (performance.now() - start > 5000) throw new Error('speaker stroke surface did not initialize');
          await new Promise(resolve => setTimeout(resolve, 20));
        } while (true);
        const bounds = () => { const box = frame.getBoundingClientRect(); return {
          left: box.left + frame.clientLeft, top: box.top + frame.clientTop,
          width: frame.clientWidth, height: frame.clientHeight,
        }; };
        const event = (type, x, y, buttons, pointerType = 'mouse') => {
          const target = doc.elementFromPoint(x, y) || doc;
          target.dispatchEvent(new speaker.PointerEvent(type, {
            bubbles: true, cancelable: true, pointerType, pointerId: 29, isPrimary: true,
            button: type === 'pointermove' ? -1 : 0, buttons, clientX: x, clientY: y,
          }));
        };
        const at = point => { const b = bounds(); return [b.left + b.width * point[0], b.top + b.height * point[1]]; };
        const move = (point, buttons = 0) => event('pointermove', ...at(point), buttons);
        const draw = (points, pointerType = 'mouse', release = true) => {
          event('pointerdown', ...at(points[0]), 1, pointerType);
          for (const point of points) event('pointermove', ...at(point), 1, pointerType);
          if (release) {
            event('pointerup', ...at(points.at(-1)), 0, pointerType);
            event('click', ...at(points.at(-1)), 0, pointerType);
          }
        };
        const popupHit = (x,y) => {
          const b = bounds(), style = speaker.getComputedStyle(svg);
          if (style.display === 'none' || style.visibility === 'hidden' || +style.opacity === 0) return false;
          const point = new speaker.DOMPoint(b.left + b.width * x, b.top + b.height * y);
          return [...svg.querySelectorAll('polyline')].some(line => {
            const style = speaker.getComputedStyle(line);
            return line.getClientRects().length && style.stroke !== 'none' && +style.strokeOpacity > 0
              && line.getTotalLength() > 1 && line.isPointInStroke(point.matrixTransform(line.getScreenCTM().inverse()));
          });
        };
        for (const point of [[.2,.2],[.3,.2],[.4,.2]]) move(point);
        const hoverIgnored = !__laserTest.probe().ink && !popupHit(.3,.2), hash = location.hash;
        let navigated = 0;
        const begin = () => navigated++;
        vit.deck.addEventListener('vit:move-begin', begin);
        draw([[.2,.2],[.3,.2],[.4,.2]], 'mouse', false);
        const first = { main: __laserTest.hit(.3,.2), popup: popupHit(.3,.2) };
        const signature = __laserTest.probe().signature;
        const next = doc.querySelector('aside iframe').getBoundingClientRect();
        event('pointermove', (next.left + next.right) / 2, (next.top + next.bottom) / 2, 1);
        const nextIgnored = __laserTest.probe().signature === signature;
        move([.6,.7], 1); move([.8,.7], 1);
        const requiresPress = !__laserTest.hit(.7,.7);
        event('pointerup', ...at([.8,.7]), 0); event('click', ...at([.8,.7]), 0);
        draw([[.6,.7],[.7,.7],[.8,.7]]);
        const afterRelease = __laserTest.probe().signature;
        move([.9,.2]);
        const releaseIgnored = __laserTest.probe().signature === afterRelease;
        try {
          for (const pointerType of ['touch','pen']) draw([[.5,.55],[.52,.55]], pointerType);
        } finally { vit.deck.removeEventListener('vit:move-begin',begin); }
        return { first, nextIgnored, mainSecond: __laserTest.hit(.7,.7), popupSecond: popupHit(.7,.7),
          mainBridge: __laserTest.hit(.5,.45), popupBridge: popupHit(.5,.45), navigated,
          hoverIgnored, releaseIgnored, requiresPress, hashHeld: location.hash === hash };
      } finally { speaker.close(); }
    `);
  } finally { await page.send("Page.bringToFront"); }
  check("the speaker current preview maps ink to the same place on the main stage",
    speakerResult.first.main && speakerResult.first.popup && speakerResult.mainSecond && speakerResult.popupSecond,
    speakerResult);
  check("the speaker next preview records nothing and separates consecutive strokes",
    speakerResult.nextIgnored && speakerResult.requiresPress && !speakerResult.mainBridge && !speakerResult.popupBridge, speakerResult);
  check("speaker hover and released movement do not record ink",
    speakerResult.hoverIgnored && speakerResult.releaseIgnored, speakerResult);
  check("speaker mouse, touch and pen drawing clicks do not navigate",
    speakerResult.navigated === 0 && speakerResult.hashHeld, speakerResult);
}
