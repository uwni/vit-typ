/* Placed regions per page, their geometry, and console errors.
   Region coordinates are emitted into manifest.json and placed by hoist.js as
   percentages of the page, so where the browser puts a region **must be the same
   fraction of the page at every window size**: a region that drifts with the window is a region being
   positioned by something other than the layout. What is compared is the
   rendered box, not the attribute: the attribute is a compile-time constant
   and comparing it across windows compares it with itself.

   Driven by tests/cdp.mjs, the same one-file driver the invariants and
   verify.mjs use: one browser, resized through the protocol, rather than a
   second browser package with a path written down in here.
     node tools/check.mjs        (needs examples/tutorial/ compiled, a bundle,
                                  which is served here over HTTP)              */
import { open } from '../tests/cdp.mjs';
import { serve } from '../tests/serve.mjs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const deck = await serve(join(HERE, '..', 'examples', 'tutorial'));
const url = deck.url();

const SIZES = [{ width: 1280, height: 720 }, { width: 1920, height: 1080 },
{ width: 900, height: 600 }, { width: 1440, height: 900 }];

const page = await open({ width: SIZES[0].width, height: SIZES[0].height, port: 9412 });
const sleep = milliseconds => page.evaluate(`await new Promise(resolve => setTimeout(resolve, ${milliseconds})); return 1;`);

/* The deck opens on the desk; everything here is about the page being
   presented. `.vit-deck[data-ready]` is a wait and not a timeout. The viewport
   is set before the load, so each size gets the deck as it lays itself out at
   that size rather than a resized one. `__done` is the move having finished:
   a frame in the middle of a view transition is out of the live rendering and
   measures as nothing. */
const present = async viewport => {
  await page.send('Emulation.setDeviceMetricsOverride',
    { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
  await page.goto(url, '.vit-deck[data-ready]');
  /* The deck is up as soon as its first frame is in, and the rest come in
     behind it; what is measured here is the deck once all of them are, or the
     marks counted across the document would grow as frames arrive. */
  await page.evaluate(`
    await vitFrames.need(vit.total - 1);
    window.__done = action => new Promise(resolve => {
      const deck = document.querySelector('.vit-deck');
      let done = false;
      const finish = () => { if (done) return; done = true; deck.removeEventListener('vit:move-done', finish); resolve(); };
      deck.addEventListener('vit:move-done', finish); action(); setTimeout(finish, 4000);
    });
    window.vit.mode = 'present';
    return 1;`);
  await sleep(400);
};

/* Only the frame on stage has a size, so the deck is walked. What is read is
   the rendered box against the page's own box: reading the percentage back out
   of the element would compare a compile-time constant with itself. A
   declaration's host is listed but not compared — an element running along a
   path is put on the path by the runtime, which writes its own left and top. */
const geometry = () => page.evaluate(`
  const rows = [];
  for (let frame = 0; frame < window.vit.total; frame++) {
    if (window.vit.index !== frame) await window.__done(() => window.vit.go(frame));
    await new Promise(resolve => setTimeout(resolve, 60));
    const pageElement = document.querySelector('.vit-slide.is-active .vit-page');
    const box = pageElement?.getBoundingClientRect();
    if (!box?.width) { rows.push({ frame, marks: null }); continue; }
    rows.push({ frame, marks: [...pageElement.querySelectorAll('.vit-mark')].map(mark => {
      const bounds = mark.getBoundingClientRect();
      return {
        key: mark.dataset.vitKey ?? null,
        tag: mark.tagName.toLowerCase(),
        x: (bounds.left - box.left) / box.width * 100,
        y: (bounds.top - box.top) / box.height * 100,
      };
    }) });
  }
  return rows;`);

const seen = [];
for (const viewport of SIZES) { await present(viewport); seen.push(await geometry()); }

const at = mark => mark.x.toFixed(2) + ' ' + mark.y.toFixed(2);
for (const row of seen[0]) {
  console.log('frame ' + (row.frame + 1) + ':' + (row.marks ? '' : ' not on stage'));
  for (const mark of row.marks ?? []) console.log('   ' + (mark.key ?? mark.tag + ' (runtime-placed)') + ' ' + at(mark));
}

/* The box is snapped to whole pixels before it is reported, so the same
   fraction reads a hair differently at each width; a region positioned by
   something other than the layout misses by percentage points, not by this. */
const TOLERANCE = 0.2;
const drift = [];
for (let sizeIndex = 1; sizeIndex < SIZES.length; sizeIndex++) {
  let worst = 0, how = '';
  for (let frame = 0; frame < seen[0].length; frame++) {
    const reference = seen[0][frame].marks, compared = seen[sizeIndex][frame]?.marks;
    if (!reference || !compared || reference.length !== compared.length) { worst = Infinity; how = 'frame ' + (frame + 1) + ' has a different set of regions'; break; }
    for (let index = 0; index < reference.length; index++) {
      if (reference[index].key == null) continue;                       // the runtime placed it
      const distance = Math.max(Math.abs(reference[index].x - compared[index].x), Math.abs(reference[index].y - compared[index].y));
      if (distance > worst) { worst = distance; how = reference[index].key + ' on frame ' + (frame + 1) + ' by ' + distance.toFixed(3) + 'pp'; }
    }
  }
  if (worst > TOLERANCE) drift.push(SIZES[sizeIndex].width + 'x' + SIZES[sizeIndex].height + ': ' + how);
}
console.log('resolution independence: ' + (drift.length
  ? '✗ ' + drift.join('; ')
  : '✓ ' + SIZES.map(viewport => viewport.width + 'x' + viewport.height).join(' / ') + ' agree to within ' + TOLERANCE + 'pp'));
/* ── one key across several pages: every transition must start where the
   previous one ended. That is the criterion for "continuous change": pairs are
   computed per transition (forward with the next frame, back with the
   previous), but as long as the geometry chains up, what you see is one object
   travelling. */
{
  await present(SIZES[0]);
  const total = await page.evaluate('return window.vit.total;');
  const steps = [];
  for (let index = 1; index < total; index++) {
    await page.evaluate(`window.vit.go(${index - 1}); return 1;`);
    await sleep(760);
    /* String.raw, so that the backslashes in the regexes below reach the page
       as they are written: an ordinary template literal eats them. */
    steps.push(await page.evaluate(String.raw`
      const rest = document.querySelectorAll('.vit-mark').length;
      const original = document.startViewTransition.bind(document); let transition;
      document.startViewTransition = options => (transition = original(options));
      window.vit.go(${index}); await transition.ready;
      const seen = {};
      document.getAnimations().forEach(animation => {
        const pseudoElement = animation.effect && animation.effect.pseudoElement; if (!pseudoElement) return;
        const match = /^::view-transition-(old|new|group)\(m-(.+)\)$/.exec(pseudoElement);
        if (match) (seen[match[2]] = seen[match[2]] || {})[match[1]] = animation;
      });
      const out = {};
      Object.keys(seen).forEach(key => {
        const sides = seen[key];
        if (!sides.old || !sides.new) { out[key] = sides.old ? 'leaves' : 'enters'; return; }
        const keyframes = sides.group && sides.group.effect.getKeyframes();
        if (!keyframes || keyframes.length < 2) { out[key] = 'paired'; return; }
        /* the width/height strings at the two ends differ in precision
           (27.5312px vs 27.531px); normalise before comparing or the chain
           breaks spuriously */
        const rounded = value => Math.round(parseFloat(value) * 100) / 100;
        const box = keyframe => rounded(keyframe.width) + 'x' + rounded(keyframe.height) + ' @' +
          (keyframe.transform || '').replace(/matrix\(|\)/g, '').split(',').slice(4)
            .map(value => Math.round(+value)).join(',');
        out[key] = [box(keyframes[0]), box(keyframes[keyframes.length - 1])];
      });
      const during = document.querySelectorAll('.vit-mark').length;
      /* only fast-forward the transition (pseudo-element animations); continuous tween animations may loop forever and finish() would throw */
      document.getAnimations().forEach(animation => { if (animation.effect && animation.effect.pseudoElement) animation.finish(); });
      await new Promise(resolve => setTimeout(resolve, 200));
      return {
        marks: out,
        cloned: during - rest,
        clean: document.querySelectorAll('.vit-mark').length === rest,
        unique: [...document.querySelectorAll('.vit-slide')].every(slide => {
          const names = [...slide.querySelectorAll('.vit-mark')].map(mark => mark.style.viewTransitionName).filter(Boolean);   // a mark no transition has named yet has none
          return names.length === new Set(names).size;      // uniqueness is only required among elements rendered **together**
        }),
      };`));
  }

  const dirty = steps.map((step, index) => (!step.clean || !step.unique) ? (index + 1) + '→' + (index + 2) : null).filter(Boolean);
  const cloned = steps.map((step, index) => step.cloned ? (index + 1) + '→' + (index + 2) + ' cloned ' + step.cloned : null).filter(Boolean);
  console.log('split/merge: ' + (cloned.length ? cloned.join(', ') : 'no count changes in this deck'));
  console.log('clone clean-up: ' + (dirty.length ? '✗ not clean or duplicate names after ' + dirty.join(', ') : '✓ every transition returns to rest with unique names per page'));

  /* In a transition that changes the count, names are reassigned by position
     (`m-cell-2` is a clone this time and the second real element next time), so
     the name is not an identity across transitions and the chain rightly breaks
     there. Exclude both sides of such a transition; the rest must chain strictly. */
  const breaks = [], runs = {};
  let last = {}, previousCloned = false, skipped = 0;
  steps.forEach((step, index) => {
    const cut = step.cloned > 0 || previousCloned;
    if (cut) skipped++;
    const next = {};
    Object.keys(step.marks).forEach(key => {
      const ends = step.marks[key];
      if (!Array.isArray(ends)) return;           // enters / leaves: the chain restarts
      if (!cut && last[key] !== undefined) {
        if (last[key] !== ends[0]) breaks.push('m-' + key + ' breaks at ' + (index + 1) + '→' + (index + 2));
        else runs[key] = (runs[key] || 1) + 1;
      }
      if (!cut) next[key] = ends[1];
    });
    /* a key absent from this transition also restarts its chain: one on neither
       page, or an unpaired mark folded into root (its name is `none` for the
       duration, so no pseudo-element carries it) */
    last = next;
    previousCloned = step.cloned > 0;
  });
  const longest = Object.keys(runs).sort((first, second) => runs[second] - runs[first])[0];
  console.log('continuity: ' + (breaks.length ? '✗ ' + breaks.join('; ')
    : '✓ every transition starts where the previous one ended' +
    (longest ? ' (longest chain: m-' + longest + ', ' + runs[longest] + ' transitions)' : '') +
    (skipped ? '; skipped ' + skipped + ' transitions with count changes' : '')));
}

console.log('errors:', page.errors.length ? page.errors : 'none');
page.close();
await deck.close();
