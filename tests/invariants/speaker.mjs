import { open } from "../cdp.mjs";
import { check, PATHMODE, unavailable, WAIT_FOR_DRAWINGS } from "./context.mjs";

/* A speaker view's two previews are this deck in two frames of the
   presenter's window, in its process, and put their drawings in while it is
   idle. A check that times something in that window is about the window, not
   about how long that takes, so it lets them finish first (with `speaker` the
   speaker view's window). */
const PREVIEWS_IN = `
  for (const preview of speaker.document.querySelectorAll('iframe')) {
    const start = performance.now();
    while (performance.now() - start < 20000 && !(preview.contentWindow?.vit
      && Array.from({ length: preview.contentWindow.vit.total }, (_, frame) => frame).every(preview.contentWindow.vitFrames.arrived)))
      await new Promise(resolve => setTimeout(resolve, 100));
  }`;

export async function checkSpeaker({ page, address, labels, frameCount }) {
  /* The speaker view is another window on another screen. It drives the deck
     like a remote, and what belongs to the presenter rather than to the
     audience belongs in it: its own help and its own settings panel, and the
     audience's screen left with nothing on it. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'present'; await window.__settle(500);
      await window.__done(() => { location.hash = '#${labels[0]}'; });
      await window.__settle(200);
      const bar = document.querySelector('.vit-bar');
      window.__reach(true);
      await window.__settle(200);
      const shownBefore = window.__barOut();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', cancelable: true }));
      await window.__settle(900);
      const speaker = window.open('', 'vit-speaker');
      if (!speaker || speaker.closed || !speaker.document.querySelector('.vit-bar')) return null;
      const speakerDocument = speaker.document;
      ${PREVIEWS_IN}
      const out = { shownBefore, shownAfter: window.__barOut(),
                    ownDialogs: !!speakerDocument.querySelector('.vit-settings') && !!speakerDocument.querySelector('.vit-help'),
                    /* it drives the deck, it does not decide what the audience is shown */
                    noModes: !speakerDocument.querySelector('.vit-bar [data-act="desk"], .vit-bar [data-act="overview"]'),
                    hasModes: !!document.querySelector('.vit-bar [data-act="overview"]'),
                    noteOnOpen: speakerDocument.querySelector('.vit-notes')?.innerHTML,
                    expectedNoteOnOpen: window.vit.note(), canAdvance: !!window.vit.after() };
      speakerDocument.querySelector('.vit-bar [data-act="settings"]').click();
      await window.__settle(250);
      out.opensThere = !!speakerDocument.querySelector('.vit-settings').open;
      out.notHere = !document.querySelector('.vit-settings').open;
      const was = location.hash;
      speakerDocument.dispatchEvent(new speaker.KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }));
      await window.__settle(500);
      out.heldWhileOpen = location.hash === was;
      speakerDocument.querySelector('.vit-settings').close();
      await window.__settle(200);
      await window.__done(() => speakerDocument.dispatchEvent(new speaker.KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true })));
      await window.__settle(300);
      out.remote = location.hash !== was;
      out.noteAfterRemote = speakerDocument.querySelector('.vit-notes')?.innerHTML;
      out.expectedNoteAfterRemote = window.vit.note();
      window.__reach(true);
      await window.__settle(200);
      out.backOnHover = window.__barOut();
      speaker.close();
      await window.__settle(300);
      return out;`);
    /* A window that has been behind another one paints nothing, and what does
       not paint does not advance: the checks after this need the page back. */
    await page.send("Page.bringToFront");
    await page.evaluate("await new Promise(resolve => setTimeout(resolve, 300)); return 1;");
    check("the speaker view is the presenter's window, and the deck's remote",
      !result ? unavailable() : result.shownBefore && !result.shownAfter && result.backOnHover && result.ownDialogs
        && result.noModes && result.hasModes && result.opensThere && result.notHere && result.heldWhileOpen
        && (!result.canAdvance || result.remote),
      result ? JSON.stringify(result) : "the browser would not open the window");
    check("speaker notes match the selected page when the window opens",
      !result ? unavailable() : result.noteOnOpen === result.expectedNoteOnOpen
        && (PATHMODE || result.expectedNoteOnOpen.trim().length > 0),
      result ? JSON.stringify({ shown: result.noteOnOpen, expected: result.expectedNoteOnOpen }) : "no speaker window");
    check("speaker notes follow remote navigation",
      !result || !result.canAdvance ? unavailable() : result.remote
        && result.noteAfterRemote === result.expectedNoteAfterRemote
        && (PATHMODE || result.noteOnOpen !== result.noteAfterRemote),
      result ? JSON.stringify({ shown: result.noteAfterRemote, expected: result.expectedNoteAfterRemote }) : "no speaker window");
  }

  /* A move is said out twice: once when it has been accepted and nothing has
     been captured, once when it has landed. The first is what lets another
     window showing this deck start at the same time, so it has to be sent
     early, before the capture, and it has to carry where the
     deck is going, since where it is has not changed yet. A change of mode is
     a transition but not a move and says neither. */
  {
    const result = await page.evaluate(`
      window.vit.mode = 'present'; await window.__settle(500);
      await window.__done(() => { location.hash = '#${labels[0]}'; });
      await window.__settle(300);
      const deck = document.querySelector('.vit-deck');
      const seen = [];
      const watch = kind => event => seen.push({ kind, index: event.detail.index,
                                                 where: window.vit.index, moving: window.vit.moving });
      const onBegin = watch('begin'), onDone = watch('done');
      deck.addEventListener('vit:move-begin', onBegin);
      deck.addEventListener('vit:move-done', onDone);
      await window.__done(() => window.vit.go(Math.min(1, window.vit.total - 1)));
      await window.__settle(250);
      const afterTurn = seen.length;
      window.vit.mode = 'desk'; await window.__settle(800);
      window.vit.mode = 'present'; await window.__settle(800);
      const quiet = seen.length === afterTurn;
      deck.removeEventListener('vit:move-begin', onBegin);
      deck.removeEventListener('vit:move-done', onDone);
      return { seen, quiet };`);
    const begin = result.seen.filter(entry => entry.kind === "begin"), done = result.seen.filter(entry => entry.kind === "done");
    check("a move is said out before it is captured, and again once it has landed",
      frameCount < 2 ? unavailable() : begin.length === 1 && done.length === 1
        && begin[0].moving === false && begin[0].index !== begin[0].where
        && done[0].index === begin[0].index && done[0].where === done[0].index,
      JSON.stringify(result.seen));
    check("and a change of mode, being no move, says neither", result.quiet, JSON.stringify(result));
  }

  /* The clock times the talk, not the window. It cannot be checked here, since
     this deck has been on stage since the model was read, so it is checked in a
     window that has never presented. */
  {
    const freshPage = await open({ width: 1000, height: 700, port: 9354, args: ["--disable-popup-blocking"] });
    let result = null;
    try {
      await freshPage.goto(address, ".vit-deck[data-ready]");
      const clock = () => freshPage.evaluate(`const speaker = window.open('', 'vit-speaker');
        return speaker && !speaker.closed ? speaker.document.querySelector('time').textContent : null;`);
      const hold = milliseconds => freshPage.evaluate(`await new Promise(resolve => setTimeout(resolve, ${milliseconds})); return 1;`);
      await freshPage.evaluate(`localStorage.clear();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 2000));
        const speaker = window.open('', 'vit-speaker');
        if (speaker && !speaker.closed) { ${PREVIEWS_IN} }
        return 1;`);
      result = { mode: await freshPage.evaluate("return window.vit.mode;") };
      await hold(1400);
      result.waiting = await clock();
      await freshPage.evaluate("window.vit.mode = 'present'; await new Promise(resolve => setTimeout(resolve, 200)); return 1;");
      await hold(1400);
      result.onStage = await clock();
      /* and it does not stop for a look at the desk: the slot is still burning */
      await freshPage.evaluate("window.vit.mode = 'desk'; await new Promise(resolve => setTimeout(resolve, 200)); return 1;");
      await hold(1400);
      result.andAtTheDesk = await clock();
    } finally { freshPage.close(); }
    check("the clock times the talk, not the window it is shown in",
      !result?.waiting ? unavailable() : result.mode === "desk" && result.waiting === "00:00"
        && result.onStage !== "00:00" && result.andAtTheDesk > result.onStage,
      result ? JSON.stringify(result) : "the browser would not open the window");
  }

  /* A preview inside the speaker view is this same document in a window that
     says so in its name. It is checked in a window of its own, named the way
     the template names it.

     The two are not the same kind of thing. The mirror shows what the
     audience is looking at, so it plays the page change out and its drawings
     start on the same gate as theirs. The one that runs ahead shows what has
     not happened yet, so there is nothing to be in step with and it lands at
     once, legible while it is being read. */
  {
    const ask = async (name, port) => {
      const preview = await open({ width: 900, height: 560, port });
      try {
        await preview.goto("about:blank");
        await preview.evaluate(`window.name = ${JSON.stringify(name)}; return 1;`);
        await preview.goto(address, ".vit-deck[data-ready]");
        return await preview.evaluate(`
          ${WAIT_FOR_DRAWINGS}
          await vitFrames.all();
          const deck = document.querySelector('.vit-deck');
          const done = action => new Promise(resolve => { let finished = false;
            const finish = () => { if (finished) return; finished = true; deck.removeEventListener('vit:move-done', finish); resolve(); };
            deck.addEventListener('vit:move-done', finish); action(); setTimeout(finish, 3000); });
          let started = 0;
          const real = document.startViewTransition.bind(document);
          document.startViewTransition = options => { started++; return real(options); };
          const from = window.vit.index;
          await done(() => window.vit.go(Math.min(1, window.vit.total - 1)));
          const out = { started, from, to: window.vit.index, mode: window.vit.mode,
                        rail: !!document.querySelector('.vit-rail'),
                        bar: !!document.querySelector('.vit-bar') };
          if (window.name === "vit-mirror-ahead") out.attached = await attachedFrames(1);
          /* a frame that plays itself: states of its own, no steps, looked for
             once every frame's drawing is in (they come in behind the first) */
          await vitFrames.all();
          const slides = [...deck.querySelectorAll('.vit-slide')];
          const steps = (deck.dataset.steps || '').split(' ').filter(Boolean).map(Number);
          const frame = slides.findIndex((slide, index) => !(steps[index] || 0) && slide.querySelector('[data-tween-at]'));
          if (frame < 0) out.plays = null;
          else {
            await done(() => window.vit.go(frame));
            await new Promise(resolve => setTimeout(resolve, 300));
            const state = animations => [...new Set(animations.map(animation => animation.playState))].sort();
            out.plays = state(slides[frame].getAnimations({ subtree: true })).includes('running');
          }
          const probe = document.createElement("div");
          probe.innerHTML = '<style>@keyframes vit-speaker-test { to { opacity: 0 } }</style>'
            + '<span style="animation:vit-speaker-test 1s infinite">test</span>';
          deck.querySelector(".vit-slide.is-active").append(probe);
          out.css = getComputedStyle(probe.lastElementChild).animationName;
          probe.remove();
          const stepped = steps.findIndex(n => n > 0);
          if (stepped >= 0 && window.name === "vit-mirror-ahead") {
            if (vit.index !== stepped) await done(() => vit.go(stepped, 0));
            vit.step = 1;
            out.step = vit.step;
            out.interpolating = slides[stepped].getAnimations({ subtree: true }).some(a => a.id === "vit-step");
          }
          /* The pace is sent to it, and only by the window that made it. Here
             there is no such window (this one was opened by the suite, not by
             a deck), so what can be checked is the half that must hold anyway:
             a message from anyone else is ignored. That it is taken from its
             maker is a thing of three windows. */
          const before = window.vit.speed;
          postMessage({ vit: 'speed', speed: 4 }, '*');
          await new Promise(resolve => setTimeout(resolve, 150));
          out.pace = window.vit.speed;
          out.deaf = out.pace === before;
          return out;
        `);
      } finally { preview.close(); }
    };
    const mirror = await ask("vit-mirror", 9353);
    const ahead = await ask("vit-mirror-ahead", 9355);
    check("a preview presents, with neither the rail nor the toolbar",
      [mirror, ahead].every(side => side.mode === "present" && !side.rail && !side.bar), JSON.stringify({ mirror, ahead }));
    check("the one that mirrors the audience plays the page change out",
      frameCount < 2 ? unavailable() : mirror.started >= 1 && mirror.to === mirror.from + 1, JSON.stringify(mirror));
    check("and the one that runs ahead of them lands at once",
      frameCount < 2 ? unavailable() : ahead.started === 0 && ahead.to === ahead.from + 1, JSON.stringify(ahead));
    check("the next-slide preview keeps only its current drawing",
      ahead.attached?.length === 1 && ahead.attached[0] === ahead.to, JSON.stringify(ahead));
    check("only the current speaker preview plays CSS animations",
      mirror.css === "vit-speaker-test" && ahead.css === "none", JSON.stringify({ mirror, ahead }));
    check("the next preview jumps directly to the requested step",
      ahead.step == null ? unavailable() : ahead.step === 1 && !ahead.interpolating, JSON.stringify(ahead));
    check("only the current speaker preview plays continuous drawings",
      mirror.plays === null ? unavailable() : mirror.plays === true && ahead.plays === false,
      mirror.plays === null ? "no frame in this deck plays itself"
        : JSON.stringify({ mirror: mirror.plays, ahead: ahead.plays }));
    check("and neither takes a pace from a window that did not make it",
      mirror.deaf && ahead.deaf, JSON.stringify({ mirror: mirror.pace, ahead: ahead.pace }));
  }
}
