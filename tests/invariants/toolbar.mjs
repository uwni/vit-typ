import { check, unavailable, applicable } from "./context.mjs";

export async function checkToolbar({ page, labels, frameCount }) {
  /* The deck answers the keys, unless something modal is up: then only its own
     keys act and the deck stays where it is. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'present'; await window.__settle(400);
      const key = name => document.dispatchEvent(new KeyboardEvent('keydown', { key: name, cancelable: true }));
      await window.__done(() => { location.hash = '#${labels[0]}'; });
      const was = location.hash, held = {};
      key('b'); await window.__settle(120);
      held.blackHides = getComputedStyle(document.querySelector('.vit-deck')).visibility;
      key('ArrowRight'); await window.__settle(300); held.black = location.hash === was;
      key('.'); await window.__settle(120);
      key('?'); await window.__settle(120); held.helpOpen = document.querySelector('.vit-help').open;
      key('ArrowRight'); await window.__settle(300); held.help = location.hash === was;
      key('?'); await window.__settle(120);
      key(','); await window.__settle(120); held.panelOpen = document.querySelector('.vit-settings').open;
      key('ArrowRight'); await window.__settle(300); held.panel = location.hash === was;
      key(','); await window.__settle(120);
      key('ArrowRight'); await window.__settle(400); held.thenMoves = location.hash !== was;
      return held;`);
    check("a modal holds the deck where it is",
      labels.length < 2 ? unavailable() : result.black && result.help && result.panel && result.helpOpen && result.panelOpen && result.thenMoves, JSON.stringify(result));
    check("the black screen hides the deck", result.blackHides === "hidden", result.blackHides);
  }

  /* Pressing faster than the deck moves: each press counts from the target
     already accepted, not from the frame still on stage, and a transition cut
     short by the next leaves every name where it found it. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'present';
      await window.__move(() => { location.hash = '#${labels[0]}'; });
      for (let press = 0; press < ${Math.min(5, labels.length - 1)}; press++) { window.vit.next(); await window.__settle(40); }
      window.vit.prev();
      await window.__settle(1500);
      return { hash: location.hash,
               names: [...document.querySelectorAll('.vit-slide.is-active .vit-mark')]
                 .map(mark => getComputedStyle(mark).viewTransitionName) };`);
    check("every press counts, however fast", labels.length < 2 ? unavailable() : result.hash === "#" + labels[Math.max(0, Math.min(5, labels.length - 1) - 1)], `${result.hash}, want #${labels[Math.max(0, Math.min(5, labels.length - 1) - 1)]}`);
    check("a transition cut short leaves every name intact", labels.length < 2 ? unavailable() : !result.names.includes("none"), result.names.join(" "));
  }

  /* The pointer is presentation state: the overview only tucks the cursor away,
     and it comes back on leaving. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'present'; await window.__settle(400);
      const key = name => document.dispatchEvent(new KeyboardEvent('keydown', { key: name, cancelable: true }));
      const look = () => ({ lasing: document.body.classList.contains('vit-lasing'),
                            cursor: getComputedStyle(document.querySelector('.vit-deck')).cursor.slice(0, 4) });
      key('l'); await window.__settle(150); const on = look();
      window.vit.mode = 'overview'; await window.__settle(500); const over = look();
      window.vit.mode = 'present'; await window.__settle(500); const back = look();
      key('l'); await window.__settle(150);
      return { on, over, back, off: look() };`);
    check("the laser survives the overview",
      result.on.lasing && result.over.lasing && result.back.lasing && !result.off.lasing, JSON.stringify(result));
    check("but does not point at a thumbnail",
      result.on.cursor === "url(" && result.over.cursor === "defa" && result.back.cursor === "url(", JSON.stringify(result));
  }

  /* The toolbar floats over the page, so it is captured as a group of its own to
     stay in sight while the page moves under it, but only while it is out: a
     group carries backdrop-filter, and a hidden toolbar with one would be an
     invisible sheet of frosted glass over the deck. */
  if (applicable(frameCount > 1, [
    "a hidden toolbar has no group of its own",
    "a shown one keeps its glass through a transition"
  ], "requires at least two frames")) {
    const result = await page.evaluate(`
      window.vit.mode = 'present';
      await window.__done(() => { location.hash = '#${labels[0]}'; });
      await window.__settle(300);
      const bar = document.querySelector('.vit-bar');
      const during = async () => {
        const real = document.startViewTransition.bind(document); let transition;
        document.startViewTransition = options => (transition = real(options));
        window.vit.go(window.vit.index === 0 ? 1 : 0); await transition.ready;
        const out = { name: getComputedStyle(bar).viewTransitionName,
                      glass: getComputedStyle(document.documentElement, '::view-transition-group(vit-bar)').backdropFilter };
        document.startViewTransition = real;
        await transition.finished.catch(() => { });
        return out;
      };
      window.__reach(false); await window.__settle(250);
      const hidden = await during();
      window.__reach(true); await window.__settle(250);
      const shown = await during();
      window.__reach(false);
      return { hidden, shown };`);
    check("a hidden toolbar has no group of its own", result.hidden.name === "none", JSON.stringify(result.hidden));
    check("a shown one keeps its glass through a transition",
      result.shown.name === "vit-bar" && /blur/.test(result.shown.glass), JSON.stringify(result.shown));
  }

  /* Over a page being shown, the toolbar is out only while somebody is reaching
     for it, and it is not there to be pressed when it is not: the corner it
     sits in belongs to the page, and a press there turns the page. What is
     reached is a patch of page under it, which therefore has to cover it, or
     part of the toolbar could not be reached at all. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'present';
      await window.__done(() => { location.hash = '#${labels[0]}'; });
      await window.__settle(400);
      const bar = document.querySelector('.vit-bar'), reach = document.querySelector('.vit-reach');
      const shown = () => window.__barOut();
      const barBox = bar.getBoundingClientRect(), reachBox = reach.getBoundingClientRect();
      const middle = [(barBox.left + barBox.right) / 2, (barBox.top + barBox.bottom) / 2];
      const out = {
        onArrival: shown(),
        covers: reachBox.left <= barBox.left && reachBox.top <= barBox.top && reachBox.right >= barBox.right && reachBox.bottom >= barBox.bottom,
        underPointer: String(document.elementFromPoint(...middle)?.className ?? ''),
      };
      window.__reach(true); await window.__settle(250); out.reaching = shown();
      window.__reach(false); await window.__settle(250); out.gaveUp = shown();
      /* and the press that lands there while it is hidden turns the page */
      const was = location.hash;
      document.elementFromPoint(...middle).dispatchEvent(
        new MouseEvent('click', { bubbles: true, clientX: middle[0], clientY: middle[1] }));
      await window.__settle(900);
      out.turned = location.hash !== was;
      return out;`);
    check("the toolbar is out only while it is being reached for",
      !result.onArrival && result.reaching && !result.gaveUp, JSON.stringify(result));
    check("and hidden it is not in the page's way",
      labels.length < 2 ? unavailable() : result.covers && !/vit-bar/.test(result.underPointer) && result.turned,
      JSON.stringify({ covers: result.covers, under: result.underPointer, turned: result.turned }));
  }

  /* While the deck moves, the browser cannot say where the pointer is: what was
     captured is not hit-tested, so it reports the pointer leaving the toolbar
     and arriving on <html> although it has not moved. If that were trusted, the
     toolbar would hide for every transition and come back after it. */
  if (applicable(frameCount > 1, [
    "the toolbar does not blink when the deck moves under it"
  ], "requires at least two frames")) {
    const result = await page.evaluate(`
      /* the mode change is a transition of its own: let it finish, or the move
         below overtakes it and what answers __done is the wrong one */
      window.vit.mode = 'present';
      await window.__settle(500);
      await window.__done(() => { location.hash = '#${labels[0]}'; });
      await window.__settle(300);
      const bar = document.querySelector('.vit-bar');
      window.__reach(true); await window.__settle(250);
      const out = { reaching: window.__barOut(), low: 1 };
      let stop = false;
      const tick = () => { out.low = Math.min(out.low, +getComputedStyle(bar).opacity);
                           if (!stop) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
      window.vit.go(1);
      await window.__settle(60);
      out.moving = window.vit.moving;
      /* what the browser says when it cannot tell */
      document.documentElement.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
      await window.__settle(120);
      out.during = window.__barOut();
      await window.__settle(1200);
      stop = true;
      out.after = window.__barOut();
      return out;`);
    check("the toolbar does not blink when the deck moves under it",
      result.reaching && result.moving && result.during && result.after && result.low === 1, JSON.stringify(result));
  }

  /* While the deck moves, the document is not hit-tested: pointer events still
     arrive with their position, and with <html> for a target. So what follows
     the pointer's position keeps up, and what needs its target does not. The
     deck takes no press while it is a picture, and the keys are the fast path. */
  if (applicable(frameCount > 1, [
    "what follows the pointer's position keeps up while the deck moves",
    "and a press that lands on a picture is not a press on the page"
  ], "requires at least two frames")) {
    const result = await page.evaluate(`
      window.vit.mode = 'present';
      await window.__done(() => { location.hash = '#${labels[0]}'; });
      await window.__settle(300);
      const laser = document.querySelector('.vit-laser');
      const key = name => document.dispatchEvent(new KeyboardEvent('keydown', { key: name, cancelable: true }));
      const touch = (type, x, y) => document.dispatchEvent(
        new PointerEvent(type, { pointerType: 'touch', clientX: x, clientY: y, bubbles: true }));
      key('l');                                   // the laser, as the DOM dot touch gets
      touch('pointerdown', 300, 300);
      await window.__settle(200);
      const out = { atRest: laser.style.transform };
      const was = window.vit.index;
      window.vit.go(1);
      await window.__settle(80);
      out.moving = window.vit.moving;
      out.target = String(document.elementFromPoint(640, 300)?.tagName ?? '');
      touch('pointermove', 700, 420);             // the position is true …
      const deck = document.querySelector('.vit-deck');
      deck.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 1100, clientY: 300 }));
      await window.__settle(120);
      out.followed = laser.style.transform;
      out.turnedByPress = window.vit.index !== was + 1;
      await window.__settle(1400);
      out.settled = window.vit.index === was + 1;
      key('l');
      return out;`);
    check("what follows the pointer's position keeps up while the deck moves",
      result.moving && result.target === "HTML" && result.atRest === "translate(300px, 300px)"
        && result.followed === "translate(700px, 420px)", JSON.stringify(result));
    check("and a laser press does not turn the page during a transition",
      !result.turnedByPress && result.settled, JSON.stringify({ turned: result.turnedByPress, settled: result.settled }));
  }

  /* Reaching for it is not only with a pointer: a toolbar that cannot be got at
     from the keyboard is a toolbar somebody cannot use at all. */
  {
    /* Reached for with the Tab key, not with `focus()`. Whether a scripted
       focus counts as a visible one is the browser's own reading of what the
       user last did, which nothing here sets; pressing the key is both what
       the claim says and the only way to ask it without that hidden state. */
    const tab = async () => {
      for (const type of ["rawKeyDown", "keyUp"])
        await page.send("Input.dispatchKeyEvent",
          { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
    };
    await page.evaluate(`
      window.vit.mode = 'present'; await window.__settle(400);
      window.__reach(false); document.activeElement?.blur();
      await window.__settle(200); return 1;`);
    const result = { hidden: await page.evaluate("return !window.__barOut();"), focused: false };
    for (let attempt = 0; attempt < 30 && !result.focused; attempt++) {
      await tab();
      result.focused = await page.evaluate(
        "return !!document.querySelector('.vit-bar')?.contains(document.activeElement);");
    }
    await page.evaluate("await window.__settle(200); return 1;");
    result.shown = await page.evaluate("return window.__barOut();");
    await page.evaluate("document.activeElement?.blur(); await window.__settle(200); return 1;");
    result.afterBlur = await page.evaluate("return window.__barOut();");
    check("and the keyboard reaches it too", result.hidden && result.focused && result.shown && !result.afterBlur, JSON.stringify(result));
  }

  /* The laser is state, and what it looks like is drawn from that state, not
     only when the pointer moves. Drawn only then, the dot is left behind on
     screen when the deck changes mode under it. */
  {
    const result = await page.evaluate(`
      const laser = document.querySelector('.vit-laser');
      const key = name => document.dispatchEvent(new KeyboardEvent('keydown', { key: name, cancelable: true }));
      window.vit.mode = 'present'; await window.__settle(500);
      key('l');
      document.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', clientX: 400, clientY: 300, bubbles: true }));
      await window.__settle(200);
      const out = { presenting: laser.classList.contains('is-on'), lasing: document.body.classList.contains('vit-lasing') };
      window.vit.mode = 'overview';
      await window.__settle(700);
      /* no pointer event in between: the mode changing is what puts it out */
      out.afterMode = laser.classList.contains('is-on');
      out.stillOn = document.body.classList.contains('vit-lasing');
      window.vit.mode = 'present'; await window.__settle(700);
      key('l');
      await window.__settle(150);
      out.afterOff = document.body.classList.contains('vit-lasing');
      return out;`);
    check("the laser goes out when the deck changes under it",
      result.presenting && result.lasing && !result.afterMode && result.stillOn && !result.afterOff, JSON.stringify(result));
  }

  /* At the desk the toolbar is furniture, not chrome over a picture: it stays. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'desk'; await window.__settle(400);
      window.__reach(false);
      await window.__settle(1500);
      return window.__barOut();`);
    check("at the desk the toolbar stays out", result === true, String(result));
  }
}
