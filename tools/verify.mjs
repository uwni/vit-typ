/* PDF ↔ HTML pixel comparison + frozen mid-transition frames + region decomposition.
   Needs examples/tutorial/ compiled (the bundle, with its PDF beside its page
   as index.pdf), plus poppler (pdftoppm) and ImageMagick (compare). The bundle
   is served here over HTTP: its page reads its frames.
   The browser is driven by tests/cdp.mjs, so there is no package to install,
   and it finds the same Chrome the invariants run against.
   Usage: node tools/verify.mjs            (screenshots land in tools/shots/)      */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { open } from '../tests/cdp.mjs';
import { serve } from '../tests/serve.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'examples', 'tutorial');
const SHOT = join(HERE, 'shots');
rmSync(SHOT, { recursive: true, force: true });
mkdirSync(SHOT, { recursive: true });

const deck = await serve(OUT);
const url = deck.url();
const page = await open({ width: 1280, height: 720, port: 9411 });
/* --window-size is the window; the PDF is rasterised to the viewport, so say
   what the viewport is and let the window be whatever it likes. */
await page.send('Emulation.setDeviceMetricsOverride',
  { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
const wait = milliseconds => page.evaluate(`await new Promise(resolve => setTimeout(resolve, ${milliseconds})); return 1;`);
const shot = async (name, clip) => {
  const { data } = await page.send('Page.captureScreenshot', clip ? { format: 'png', clip } : { format: 'png' });
  writeFileSync(join(SHOT, name), Buffer.from(data, 'base64'));
};
/* the deck opens on the desk; everything here is about the page being presented.
   The toolbar goes: it is chrome, and the PDF has none. */
const present = async () => {
  await page.goto(url, '.vit-deck[data-ready]');
  await wait(500);
  /* the mode change is a view transition of its own (the desk zooms into the
     page); a shot taken before it is over is the desk, half-zoomed. Wait for
     the last pseudo-element animation to be gone rather than for a number. */
  await page.evaluate(`window.vit.mode = 'present';
    const start = performance.now();
    while (performance.now() - start < 4000 && (window.vit.moving || document.getAnimations().some(animation => animation.effect && animation.effect.pseudoElement))) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    await new Promise(resolve => setTimeout(resolve, 100)); return 1;`);
  await page.evaluate("document.querySelector('.vit-bar')?.remove(); return 1;");
};
/* move and wait for it to be over: vit:move-done pairs one for one with
   vit:move-here, so the listener goes on before the move and nothing is
   guessed */
const move = (what, argument) => page.evaluate(`
  const what = ${JSON.stringify(what)}, argument = ${JSON.stringify(argument)};
  await new Promise(resolve => {
    const deck = document.querySelector('.vit-deck');
    const go = what === 'go' ? () => window.vit.go(argument) : () => { window.vit.step = argument === 'end' ? window.vit.steps : argument; };
    if ((what === 'go' && window.vit.index === argument) || (what === 'step' && window.vit.steps === 0)) return resolve();
    deck.addEventListener('vit:move-done', () => resolve(), { once: true });
    go();
  });
  return 1;`);

/* ── 1. frames at rest, compared with the PDF ─────────────────────────── */
const total = await (async () => {
  await present();
  const total = await page.evaluate('return window.vit.total;');
  for (let frame = 0; frame < total; frame++) {
    await move('go', frame);
    /* the PDF is the page at rest: step element animations to the end (the PDF shows the last state), cancel continuous ones (the PDF shows the rest state) */
    await move('step', 'end');
    await page.evaluate("document.querySelector('.vit-slide.is-active').getAnimations({ subtree: true }).forEach(animation => animation.cancel()); return 1;");
    await wait(100);
    await shot(`html-${frame + 1}.png`);
  }
  return total;
})();

execFileSync('pdftoppm', ['-png', '-r', '96', '-scale-to-x', '1280', '-scale-to-y', '720',
  join(OUT, 'index.pdf'), join(SHOT, 'pdf')]);

/* The only valid criterion is "the difference is nothing but hollow glyph
   outlines". A shift or a missing glyph produces solid blobs. The mean is just
   a magnitude: the anti-aliasing difference between two rasterisers sits around
   1, the same page shifted by 2px is more than twice that. Both images are
   blurred by 1px first: a placed region is its own box and the browser snaps
   its position to whole pixels (up to half a pixel off), and a theorem box full
   of small text pushes the mean to 2.3 on that half pixel alone, from
   anti-aliasing rather than displacement. Blurred, it drops to 1.1 while a real 2px
   shift stays at 2.5. The densest page (theorem, definition and proof, the
   bodies in italic) sits at 1.65 on that half pixel, and rolling it by a whole
   2px scores 2.9, so 2 still separates a rasteriser from a displacement. The
   real evidence is diff-N.png: outlines or ghosting is obvious to the eye. */
const LIMIT = 2;
console.log(`PDF vs HTML (mean after a 1px blur, out of 255; limit ${LIMIT})`);
let worst = 0;
for (let frame = 1; frame <= total; frame++) {
  const pad = String(frame).padStart(String(total).length, '0');
  const pdf = join(SHOT, `pdf-${pad}.png`), html = join(SHOT, `html-${frame}.png`);
  const soft = file => { const blurred = file.replace(/\.png$/, '.soft.png'); execFileSync('convert', [file, '-blur', '0x1', blurred]); return blurred; };
  const softPdf = soft(pdf), softHtml = soft(html);
  let out;
  try {
    execFileSync('compare', ['-metric', 'MAE', softPdf, softHtml, 'null:'], { stdio: ['ignore', 'ignore', 'pipe'] });
    out = '0';
  } catch (error) { out = error.stderr.toString(); }
  rmSync(softPdf); rmSync(softHtml);
  execFileSync('convert', [pdf, html, '-compose', 'difference', '-composite',
    '-auto-level', join(SHOT, `diff-${frame}.png`)]);
  const mean = (parseFloat(out) / 65535) * 255;
  worst = Math.max(worst, mean);
  console.log(`  page ${frame}  ${mean.toFixed(3)}`);
}
console.log(`  worst   ${worst.toFixed(3)}  ${worst < LIMIT ? '✓' : '✗'}   diff-N.png should show hollow outlines only`);

/* ── 2. region decomposition: base with holes / regions only / one region only ── */
{
  await present();
  await move('go', 5);                          // the page where the A/B boxes overlap
  await shot('v-full.png');
  await page.evaluate("document.querySelectorAll('.vit-mark').forEach(mark => mark.style.visibility = 'hidden'); return 1;");
  await shot('v-base.png');
  await page.evaluate(`document.querySelectorAll('.vit-mark').forEach(mark => mark.style.visibility = '');
    document.querySelectorAll('.vit-page > svg:not(.vit-mark)').forEach(svg => svg.style.visibility = 'hidden');
    return 1;`);
  await shot('v-regions.png');
  await page.evaluate(`document.querySelectorAll('.vit-mark').forEach(mark => {
      if (mark.style.viewTransitionName !== 'm-A') mark.style.visibility = 'hidden';
    }); return 1;`);
  await shot('v-onlyA.png');
}

/* ── 3. frozen mid-transition frames ──────────────────────────────────
   Never waitForTimeout + screenshot: a screenshot lags by hundreds of ms and
   the animation looks like a jump.                                        */
for (const [tag, time] of [['morph', 0], ['morph', 130], ['morph', 260], ['morph', 700]]) {
  await present();                              // a fresh load: the override below is per document
  await page.evaluate(`
    const original = document.startViewTransition.bind(document); let transition;
    document.startViewTransition = options => (transition = original(options));
    window.vit.go(1); await transition.ready;
    document.getAnimations().forEach(animation => { animation.pause(); animation.currentTime = ${time}; });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return 1;`);
  await shot(`${tag}-${time}.png`);
}
page.close();
await deck.close();
console.log('screenshots: tools/shots/');
