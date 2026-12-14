import { rapidInput } from "../input.mjs";
import { check, PATHMODE, unavailable, applicable } from "./context.mjs";

export async function checkInteractions({ page, labels, html }) {
  /* The desk's two boundaries are the presenter's to move: the width of the
     rail, and the height the deck leaves the notes. A drag sets a length, the
     stylesheet says how far it may be taken, and the deck follows because it is
     measured against the cell it sits in and nothing else. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'desk'; await window.__settle(500);
      const box = selector => { const bounds = document.querySelector(selector).getBoundingClientRect();
                                return [Math.round(bounds.width), Math.round(bounds.height)]; };
      const drag = (which, deltaX, deltaY) => {
        const grip = document.querySelector('.vit-grip[data-grip=' + which + ']');
        const bounds = grip.getBoundingClientRect(), x = (bounds.left + bounds.right) / 2, y = (bounds.top + bounds.bottom) / 2;
        const at = (type, pointX, pointY) => new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: pointX, clientY: pointY });
        grip.dispatchEvent(at('pointerdown', x, y));
        document.dispatchEvent(at('pointermove', x + deltaX, y + deltaY));
        document.dispatchEvent(at('pointerup', x + deltaX, y + deltaY));
      };
      const drawn = { rail: box('.vit-rail')[0], pane: box('.vit-pane')[1],
                      notes: box('.vit-notes')[1], deck: box('.vit-deck')[0] };
      drag('rail', 90, 0); await window.__settle(150);
      const wider = box('.vit-rail')[0];
      drag('notes', 0, -120); await window.__settle(200);
      const shorter = { pane: box('.vit-pane')[1], notes: box('.vit-notes')[1], deck: box('.vit-deck')[0] };
      const kept = [localStorage.getItem('vit-rail'), localStorage.getItem('vit-split')];
      /* taken past the end of the range, and the stylesheet holds it there */
      drag('rail', 4000, 0); await window.__settle(150);
      const capped = box('.vit-rail')[0];
      /* double-click is the way back to the size the stylesheet draws */
      for (const which of ['rail', 'notes']) {
        document.querySelector('.vit-grip[data-grip=' + which + ']')
          .dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      }
      await window.__settle(200);
      const back = { rail: box('.vit-rail')[0], pane: box('.vit-pane')[1], deck: box('.vit-deck')[0] };
      const gone = [localStorage.getItem('vit-rail'), localStorage.getItem('vit-split')];
      /* and nowhere else is there a boundary to move */
      const elsewhere = {};
      for (const mode of ['present', 'overview']) {
        window.vit.mode = mode; await window.__settle(400);
        elsewhere[mode] = getComputedStyle(document.querySelector('.vit-grip')).display;
      }
      window.vit.mode = 'desk'; await window.__settle(400);
      return { drawn, wider, shorter, capped, back, kept, gone, elsewhere };`);
    check("the desk's boundaries move, and only where there are two sides to move",
      result.wider === result.drawn.rail + 90
      && result.shorter.pane === result.drawn.pane - 120 && result.shorter.notes === result.drawn.notes + 120
      && result.shorter.deck < result.drawn.deck
      && result.capped === Math.round(0.4 * 1280)
      && result.kept.every(value => /^-?\d+px$/.test(value ?? ""))
      && result.back.rail === result.drawn.rail && result.back.pane === result.drawn.pane && result.back.deck === result.drawn.deck
      && result.gone.every(value => value === null)
      && Object.values(result.elsewhere).every(display => display === "none"),
      JSON.stringify(result));
  }

  /* Everything the player can be asked to do, once each. The captures are
     counted across all of it. */
  {
    const captures = await page.evaluate(`
      const key = name => document.dispatchEvent(new KeyboardEvent('keydown', { key: name, cancelable: true }));
      window.vit.mode = 'present'; await window.__settle(400);
      for (const name of ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'End', 'Home']) { key(name); await window.__settle(); }
      for (const mode of ['overview', 'desk', 'present', 'desk', 'overview', 'present']) { window.vit.mode = mode; await window.__settle(400); }
      window.vit.mode = 'overview'; await window.__settle(400);
      document.querySelector('.vit-deck .vit-group:nth-child(3) .vit-slide')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await window.__settle(400);
      for (const name of ['?', '?', ',', ',', 'l', 'l', 'b', 'b', '-', '=', '0']) { key(name); await window.__settle(80); }
      await window.__settle(400);
      const seen = window.__vit;
      /* And once more with nothing watching: a rejection the player does not
         handle itself only surfaces when no test is holding it. Fast enough
         that a transition is overtaken before it is even ready. Any later and
         there is nothing left to reject. */
      document.startViewTransition = window.__real;
      window.vit.mode = 'present';
      await window.__move(() => { location.hash = '#${labels[0]}'; });
      for (let press = 0; press < 4; press++) { key('ArrowRight'); await window.__settle(8); }
      await window.__settle(900);
      return seen;`);
    /* A transition overtaken by the next one is skipped on purpose. That is
       how the player handles a presenter pressing faster than the deck moves.
       Anything else is a capture that did not happen: no transition at all. */
    const aborted = captures.failed.filter(failure => !/skipped/i.test(failure.why));
    check("every capture succeeded", aborted.length === 0,
      `${captures.started} transitions, ${captures.failed.length - aborted.length} overtaken, aborted: ${JSON.stringify(aborted.slice(0, 6))}`);
    check("the sweep actually transitioned", captures.started > 8, `${captures.started} transitions`);
  }

  /* A field set for a scope is replaced by the one an element gives, not mixed
     with it: a run inside a run turns the inner way only, and a mark's own
     transition drops the settings of the one set around it. elembic joins two
     dictionaries by default; a native field would not. */
  if (applicable(!PATHMODE, [
    "a run inside a run turns the inner way, not a mix of the two",
    "a mark's own transition replaces the one set for its scope, settings and all",
    "a turn set on the field directly has its settings in the stylesheet",
    "a box inside a box is the layout's box for what it holds",
    "and what is inside an animated element moves with it"
  ], "requires tests/fixture.typ")) {
    {
      const result = await page.evaluate(`
        const all = [...document.querySelectorAll('.vit-deck .vit-slide')];
        const at = title => { const index = all.findIndex((slide, position) => window.vit.title(position) === title); return index < 0 ? null : all[index].dataset.transition; };
        return { inner: at('Inner run'), fields: at('Fields') };`);
      const fixture = result.inner != null && result.fields != null;
      const table = /const vitMarks = (\{[\s\S]*?\});<\/script>/.exec(html);
      let marks = {};
      try { marks = JSON.parse(table?.[1] ?? "{}"); } catch { }
      check("a run inside a run turns the inner way, not a mix of the two",
        !fixture ? false : result.inner === "enter-rise leave-rise", `Inner run: ${result.inner}`);
      check("a mark's own transition replaces the one set for its scope, settings and all",
        !fixture ? false : marks.mixed?.transition === "enter-zoom leave-fade" && marks.given?.transition === "enter-rise leave-rise set-duration-400ms",
        `mixed ${JSON.stringify(marks.mixed)}, given ${JSON.stringify(marks.given)}`);
      /* The settings of every page are written once, by the deck, from what the
         page resolved to, however its turn was set. */
      const turn = await page.evaluate(`
        window.vit.mode = 'present'; await window.__settle(300);
        const all = [...document.querySelectorAll('.vit-deck .vit-slide')];
        const frame = all.findIndex((slide, index) => window.vit.title(index) === 'Fields');
        if (frame < 1) return null;
        await window.__done(() => window.vit.go(frame - 1));
        const real = document.startViewTransition.bind(document); let transition;
        document.startViewTransition = options => (transition = real(options));
        window.vit.go(frame);
        document.startViewTransition = real;
        if (!transition) return { none: true, transition: all[frame].dataset.transition ?? null };
        await transition.ready;
        const ran = getComputedStyle(document.documentElement, '::view-transition-group(root)').animationDuration;
        await transition.finished.catch(() => { });
        return { types: [...transition.types], ran };`);
      check("a turn set on the field directly has its settings in the stylesheet",
        turn === null ? false : !turn.none && Math.abs(parseFloat(turn.ran) * 1000 - 250) < 1 && turn.types.includes("set-duration-250ms"),
        JSON.stringify(turn));
    }

    /* A box inside a box. A declaration's two corners go to the box they were put
       down for, whatever was recorded inside it in between (a mark, another box):
       each element is the layout's box for what it holds, and an inner box lies
       inside its outer one. And what is inside an animated element moves with
       it: the inner region's element is inside the outer's, not beside it, so the
       outer keyframes carry the inner ink. */
    {
      const result = await page.evaluate(`
        const all = [...document.querySelectorAll('.vit-deck .vit-slide')];
        const frame = all.findIndex((slide, index) => window.vit.title(index) === 'Boxes');
        if (frame < 0) return null;
        await window.__done(() => window.vit.go(frame));
        await window.__settle(200);
        const ink = element => { const svg = element.querySelector(':scope > svg'); const bounds = svg?.getBBox(); return !!bounds && bounds.width > 0 && bounds.height > 0; };
        const box = element => element.dataset.vitBox.split(' ').map(Number);
        const animated = [...all[frame].querySelectorAll('waapi-anim.vit-mark')];
        return {
          animated: animated.map(element => ({ box: box(element), running: element.getAnimations().length, ink: ink(element),
            holds: [...element.querySelectorAll('.vit-mark')].some(ink), inside: !!element.parentElement.closest('waapi-anim') })),
          boxed: (() => { const mark = all[frame].querySelector('.vit-mark[data-vit-key=boxed]'); return mark && { carried: !!mark.parentElement.closest('waapi-anim'), ink: ink(mark) }; })(),
        };`);
      const inner = result?.animated.find(entry => entry.inside), outer = result?.animated.find(entry => !entry.inside && entry.holds && entry.ink);
      const within = (contained, container) => contained.box[0] >= container.box[0] && contained.box[1] >= container.box[1]
        && contained.box[0] + contained.box[2] <= container.box[0] + container.box[2] + 0.01 && contained.box[1] + contained.box[3] <= container.box[1] + container.box[3] + 0.01;
      check("a box inside a box is the layout's box for what it holds",
        result === null ? false : result.animated.length === 3 && !!inner && !!outer && within(inner, outer) && outer.box[2] > inner.box[2] + 1,
        JSON.stringify(result?.animated.map(entry => entry.box)));
      check("and what is inside an animated element moves with it",
        result === null ? false : result.animated.every(entry => entry.running > 0 && (entry.ink || entry.holds)) && result.boxed?.carried && result.boxed?.ink && !!inner,
        JSON.stringify(result));
    }

  }

  /* Every settings word the markup uses, on a page's frames or in the marks'
     table, names a rule the deck's stylesheet has: the deck writes them all,
     once, from what the pages and the marks resolved to. */
  {
    const sheet = /<style id="vit-style">([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
    const table = /const vitMarks = (\{[\s\S]*?\});<\/script>/.exec(html)?.[1] ?? "{}";
    const words = new Set([...html.matchAll(/data-transition="([^"]*)"/g), ...table.matchAll(/"transition": "([^"]*)"/g)]
      .flatMap(match => match[1].split(" ")).filter(word => word.startsWith("set-")));
    const missing = [...words].filter(word => !sheet.includes("(" + word + ")") && !sheet.includes("(." + word + ")"));
    check("every settings word in the markup has its rule in the stylesheet", words.size === 0 ? unavailable() : missing.length === 0,
      `${words.size} words, missing: ${missing.join(" ")}`);
  }

  /* Played drawings are found by their place among the labelled groups, and
     moving a marked region out of the page changes that place: each drawing
     has to keep playing with its own options. */
  if (applicable(!PATHMODE, [
    "each drawing that plays keeps its own options when a region is moved"
  ], "requires tests/fixture.typ")) {
    {
      const result = await page.evaluate(`
        const all = [...document.querySelectorAll('.vit-deck .vit-slide')];
        const frame = all.findIndex((slide, index) => window.vit.title(index) === 'Two played');
        if (frame < 0) return null;
        await window.__done(() => window.vit.go(frame));
        await window.__settle(300);
        const out = {};
        for (const animation of document.getAnimations()) {
          const group = animation.effect?.target?.closest?.('[data-typst-label^="tween:"]');
          if (group) (out[group.getAttribute("data-typst-label")] ??= []).push(animation.effect.getTiming().duration);
        }
        return out;`);
      check("each drawing that plays keeps its own options when a region is moved",
        result === null ? false : result["tween:slow"]?.length > 0 && result["tween:slow"].every(duration => duration === 5000)
          && result["tween:fast"]?.length > 0 && result["tween:fast"].every(duration => duration === 300),
        JSON.stringify(result));
    }

  }

  /* Real CDP input moves the physical pointer. Run it after the synthetic
     toolbar-hover checks: a later browser re-hit must not undo their scripted
     pointer state during a transition. */
  {
    const input = await rapidInput(page);
    for (const kind of ["click", "wheel"]) {
      const result = input?.find(result => result.kind === kind);
      check(`every rapid real ${kind} counts, including during a transition`,
        !result ? unavailable() : result.hash === result.expected && result.allTrusted && result.rapid
          && (result.duringTransition || (PATHMODE && result.transitions === 0)),
        result ? JSON.stringify(result) : "requires at least three positions");
    }
  }
}
