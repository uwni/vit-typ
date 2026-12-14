import { check, PATHMODE, unavailable, applicable } from "./context.mjs";

export async function checkRegions({ page, html, drawings }) {
  /* Where a region sits on its page is worked out when the document is
     compiled, from the layout, and written into the element. Nothing in the
     browser measures it any more, so nothing else can put it right: if the
     compiler answered zero to the positions inside its frames, or a layer of a
     stack were placed anywhere but where its copy was laid out, this is the only thing that
     notices. Reading the attribute back would compare a constant with itself,
     so these ask what the page actually shows. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'present'; await window.__settle(400);
      const out = { marks: 0, noAt: 0, off: [], at: [], ink: [], empty: [] };
      // Check every drawing on stage. Wait for each
      // move to finish: a page in the middle of a view transition is out of the
      // live rendering and measures as nothing.
      for (let frame = 0; frame < window.vit.total; frame++) {
        if (window.vit.index !== frame) await window.__done(() => window.vit.go(frame));
        await window.__settle(120);
        const pageElement = document.querySelector('.vit-slide.is-active .vit-page');
        const box = pageElement?.getBoundingClientRect();
        const drawing = pageElement?.querySelector(':scope > svg');
        if (!box?.width || !drawing) continue;
        const [, , viewWidth, viewHeight] = drawing.getAttribute('viewBox').split(' ').map(Number);
        // every region's element, a nested one too (inside an animated
        // element, which carries it)
        for (const mark of pageElement.querySelectorAll('.vit-mark')) {
          out.marks++;
          const said = mark.dataset.vitAt;
          if (!said) { out.noAt++; continue; }
          out.at.push(frame + ':' + said);
          /* A declaration's host is where it starts, and only that: an element
             that runs along a path is put on the path by the runtime, which
             writes its own left and top. So this asks the marks, whose position
             nothing in the browser is allowed to touch. The box is where it was
             laid out rather than where it is drawn, since a region in the middle
             of a transition carries a transform. */
          if (!mark.dataset.vitKey) continue;
          const [x, y] = said.split(' ').map(Number);
          // offset from the page, through the element it is nested in if any
          let offsetX = 0, offsetY = 0, element = mark;
          while (element && element !== pageElement) { offsetX += element.offsetLeft; offsetY += element.offsetTop; element = element.offsetParent; }
          const distance = element === pageElement
            ? Math.max(Math.abs(offsetX - box.width * x / viewWidth), Math.abs(offsetY - box.height * y / viewHeight))
            : Infinity;
          if (distance > 1.5) out.off.push(mark.dataset.vitKey + ' by ' + distance.toFixed(2) + 'px');
          /* The ink is moved into the element, not drawn again, and the
             element's viewBox is what cuts it out of the page's coordinates:
             a viewBox given the wrong corner leaves the element placed right
             and its ink drawn back where the page had it. The centre of the
             ink's own box, in the element's units, has to be inside the
             viewBox. Measured still: a drawing that plays inside a mark is
             paused and set back to its first state for the measurement, and
             then left as it was. */
          const svg = mark.querySelector(':scope > svg');
          if (!svg) { out.empty.push(mark.dataset.vitKey); continue; }
          const animations = svg.getAnimations({ subtree: true });
          const was = animations.map(animation => [animation.playState, animation.currentTime]);
          animations.forEach(animation => { animation.pause(); animation.currentTime = 0; });
          const viewBox = svg.viewBox.baseVal, bounds = svg.getBBox();
          animations.forEach((animation, index) => { animation.currentTime = was[index][1]; if (was[index][0] === 'running') animation.play(); });
          if (!bounds.width && !bounds.height) continue;
          const centreX = bounds.x + bounds.width / 2, centreY = bounds.y + bounds.height / 2;
          if (centreX < viewBox.x || centreX > viewBox.x + viewBox.width || centreY < viewBox.y || centreY > viewBox.y + viewBox.height) {
            out.ink.push(mark.dataset.vitKey + ' on frame ' + (frame + 1) + ': ink at ' + [bounds.x, bounds.y, bounds.width, bounds.height].map(value => value.toFixed(0)).join(' ')
              + ', box at ' + [viewBox.x, viewBox.y, viewBox.width, viewBox.height].map(value => value.toFixed(0)).join(' '));
          }
        }
      }
      return { ...out, spots: new Set(out.at.map(entry => entry.split(':')[1])).size,
               at: undefined, off: out.off.slice(0, 4), ink: out.ink.slice(0, 4) };`);
    check("every placed region says where it is", result.marks === 0 ? unavailable() : result.noAt === 0,
      `${result.noAt} of ${result.marks} regions carry no data-vit-at`);
    check("a region is drawn where the layout put it", result.marks === 0 ? unavailable() : result.off.length === 0,
      result.off.join(", "));
    check("the positions are the layout's, not one corner", PATHMODE ? "n/a" : result.spots > 1,
      `${result.spots} distinct positions across ${result.marks} regions`);
    check("every region was moved into its element", result.marks === 0 ? unavailable() : result.empty.length === 0, `empty: ${result.empty.join(" ")}`);
    check("a region's ink is inside its element", result.marks === 0 ? unavailable() : result.ink.length === 0, result.ink.join("; "));
  }

  /* A layer on two frames around different company is the same part in a
     different box, and glides to it held by the anchor `layers` put in it.
     Stretched into the box the group interpolates, the green box would come
     out smaller or bigger than it is, or twice. Paused early (the deck's
     easing does most of the moving in the first half, and it is early that
     the box differs most from either end), it has to be one box at its own
     size. Read back as the browser drew it: a screenshot, decoded by the page.
     Twice: on the Layers page the green box is the first layer and another
     arrives after it; on "Layers behind" it is the last, and the new one
     arrives in front of it in the list, so which layer stays is not which one
     is last. */
  if (applicable(!PATHMODE, [
    "a layer glides held by its anchor, at its own size, not stretched into the box",
    "and so does the last layer, when one arrives in front of it",
    "a veiled mark is not drawn",
    "a field set for a scope holds for the marks under it",
    "and not for the marks outside it",
    "a mark inside a drawing's states is a node of it",
    "a run's turning, and its settings, hold for every page of the run"
  ], "requires tests/fixture.typ")) {
    const glide = async arriving => {
      const drawn = await page.evaluate(`
        window.vit.mode = 'present'; await window.__settle(200);
        await vitFrames.all();
        const slides = [...document.querySelectorAll('.vit-deck .vit-slide')];
        const second = slides.findIndex(slide => slide.querySelector('[data-vit-key="${arriving}"]'));
        if (second < 1) return null;
        await window.__done(() => window.vit.go(second - 1)); await window.__settle(200);
        const drawing = slides[second - 1].querySelector('.vit-page');
        const scale = drawing.getBoundingClientRect().width
          / +drawing.querySelector(':scope > svg').getAttribute('viewBox').split(' ')[2];
        window.vit.go(second);
        const transitions = () => document.getAnimations()
          .filter(animation => animation.effect?.pseudoElement?.startsWith('::view-transition'));
        for (let frame = 0; frame < 200 && !transitions().length; frame++) await new Promise(done => requestAnimationFrame(done));
        transitions().forEach(animation => animation.pause());
        await new Promise(done => setTimeout(done, 0));   // the transition is ready: what it starts then, it has started
        for (const animation of transitions()) {
          animation.pause();
          const timing = animation.effect.getComputedTiming();
          animation.currentTime = (timing.delay || 0) + timing.activeDuration / 10;
        }
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        return { width: 40 * scale * devicePixelRatio, height: 80 * scale * devicePixelRatio };`);
      if (!drawn) return { drawn };
      const screenshot = await page.send("Page.captureScreenshot", { format: "png" });
      const seen = await page.evaluate(`
        const image = new Image(); image.src = 'data:image/png;base64,${screenshot.data}'; await image.decode();
        const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
        const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        let left = Infinity, top = Infinity, right = -1, bottom = -1;
        for (let offset = 0; offset < pixels.length; offset += 4) {
          const green = Math.abs(pixels[offset] - 0x8c) <= 24 && Math.abs(pixels[offset + 1] - 0xe9) <= 24
            && Math.abs(pixels[offset + 2] - 0x9a) <= 24;
          if (!green) continue;
          const pixel = offset / 4, x = pixel % canvas.width, y = Math.floor(pixel / canvas.width);
          left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
        }
        document.getAnimations().filter(animation => animation.effect?.pseudoElement?.startsWith('::view-transition'))
          .forEach(animation => animation.finish());
        await window.__settle(300);
        return { width: right - left + 1, height: bottom - top + 1 };`);
      return { drawn, seen };
    };
    for (const [name, arriving] of [
      ["a layer glides held by its anchor, at its own size, not stretched into the box", "pic-2"],
      ["and so does the last layer, when one arrives in front of it", "behind-1"],
    ]) {
      const { drawn, seen } = await glide(arriving);
      check(name, !drawn ? false : Math.abs(seen.width - drawn.width) <= 2 && Math.abs(seen.height - drawn.height) <= 2,
        drawn ? `green box a tenth of the way in ${seen.width}×${seen.height} px, drawn ${drawn.width.toFixed(1)}×${drawn.height.toFixed(1)}` : "");
    }

    /* A mark that has not arrived yet keeps its place in the layout and leaves no
       ink, so the deck must not draw it: on paper it is simply hidden, and the
       two backends have to agree about that. */
    {
      const result = await page.evaluate(`
        window.vit.mode = 'present'; await window.__settle(200);
        await vitFrames.all();
        return [...document.querySelectorAll('.vit-page')]
          .map(pageElement => pageElement.querySelectorAll(':scope > [data-vit-key=later]').length);`);
      check("a veiled mark is not drawn", result.length > 0 && result.includes(0) && result.includes(1),
        `hosts for the veiled key, frame by frame: ${result.join(" ")}`);
    }

    /* The constructs are elements, and a field set for a scope holds for every
       instance under it and none outside: `e.set_(mark, transition: "zoom")`
       around one page gives that page's mark the effect, which reaches the
       browser through the marks table and the class the runtime writes. */
    {
      const table = /const vitMarks = (\{[\s\S]*?\});<\/script>/.exec(html);
      let marks = {};
      try { marks = JSON.parse(table?.[1] ?? "{}"); } catch { }
      const classes = await page.evaluate(`
        await vitFrames.all();
        return [...document.querySelectorAll('.vit-mark[data-vit-key=ruled]')].map(mark => mark.style.viewTransitionClass);`);
      check("a field set for a scope holds for the marks under it",
        marks.ruled?.transition === "enter-zoom leave-zoom" && classes.length === 1 && /enter-zoom/.test(classes[0]),
        `table ${JSON.stringify(marks.ruled)}, class ${JSON.stringify(classes)}`);
      check("and not for the marks outside it", !("run" in marks) && !("box" in marks),
        `table keys ${Object.keys(marks).join(" ")}`);
    }

    /* A mark inside a drawing's states is a node of that drawing: the runtime
       steps the states as a whole, and a node lifted out would no longer line up.
       So it gets no element and no label, and the drawing still steps. */
    {
      const result = await page.evaluate(`
        const all = [...document.querySelectorAll('.vit-deck .vit-slide')];
        const frame = all.findIndex((slide, index) => window.vit.title(index) === 'Node');
        return { frame, hosts: document.querySelectorAll('.vit-mark[data-vit-key=node]').length };`);
      const steps = (/data-steps="([^"]*)"/.exec(/<div class="vit-deck"[^>]*>/.exec(html)?.[0] ?? "")?.[1] ?? "").split(" ");
      check("a mark inside a drawing's states is a node of it",
        result.frame >= 0 && result.hosts === 0 && !/data-typst-label="vit:node"/.test(drawings) && steps[result.frame] === "2",
        `frame ${result.frame}: ${result.hosts} host(s), steps ${steps[result.frame]}`);
    }

    /* `turning` for a run of pages: the settings are written once, by the rule,
       and every page of the run turns with them. */
    {
      const result = await page.evaluate(`
        window.vit.mode = 'present'; await window.__settle(300);
        const all = [...document.querySelectorAll('.vit-deck .vit-slide')];
        const frameA = all.findIndex((slide, index) => window.vit.title(index) === 'Run A');
        const frameB = all.findIndex((slide, index) => window.vit.title(index) === 'Run B');
        if (frameA < 1 || frameB < 0) return null;
        const measure = async to => {
          await window.__done(() => window.vit.go(to - 1));
          const real = document.startViewTransition.bind(document); let transition;
          document.startViewTransition = options => (transition = real(options));
          window.vit.go(to);
          document.startViewTransition = real;
          if (!transition) return { types: [], ran: "no transition" };
          await transition.ready;
          const ran = getComputedStyle(document.documentElement, '::view-transition-group(root)').animationDuration;
          await transition.finished.catch(() => { });
          return { types: [...transition.types], ran };
        };
        return { runA: await measure(frameA), runB: await measure(frameB), typesA: all[frameA].dataset.transition, typesB: all[frameB].dataset.transition };`);
      const ok = result && [result.runA, result.runB].every(run => Math.abs(parseFloat(run.ran) * 1000 - 90) < 1 && run.types.some(type => /set-duration-90ms/.test(type)))
        && /enter-slide leave-slide set-duration-90ms/.test(result.typesA) && /enter-slide leave-slide set-duration-90ms/.test(result.typesB);
      check("a run's turning, and its settings, hold for every page of the run", ok,
        result ? `ran ${result.runA.ran} / ${result.runB.ran}; ${result.typesA} · ${result.typesB}` : "no run pages found");
    }

  }
}
