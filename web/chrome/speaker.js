import { unmount } from "svelte";
import { INK_VIEWBOX } from "../ink.js";
import { presenter, windowPorts } from "../presenter.js";
import {
  session, root, vit, deck, chromes, chromeIn, fractionOf
} from "./session.js";
import {
  svgNamespace, copyStrokes, fitStrokes, strokeCopies, mayPoint, overControl, inkClicks,
  lasing, trailMode
} from "./laser.js";

/* ── speaker view ────────────────────────────────────────────────────
   A separate window for another screen. "Current" and "next" are two iframes
   loading this very HTML, positioned by #hash, so there is no second renderer
   and the real transitions play there too. The window is about:blank and
   same-origin, so its own DOM is built directly; after initial load only the
   iframes' fragments change (and local-folder files are sent over a
   MessageChannel). Sync is driven by vit:move-begin and vit:move-here. */

export function createSpeaker({ connect, wireChrome, guard, typing, KEYS, onKey, syncTools }) {
  const syncDocument = style => {
    style.textContent = document.getElementById("vit-style")?.textContent ?? "";
    style.ownerDocument.title = `Speaker view · ${document.title}`;
  };
  const openSpeaker = () => {
    if (session.speaker && !session.speaker.closed) { session.speaker.focus(); return; }
    const local = location.protocol === "file:";
    session.speaker = open(local ? "" : "speaker.html", "vit-speaker", "popup,width=1040,height=640");
    if (!session.speaker) { console.warn("[vit] the speaker view was blocked by the browser; allow pop-ups for this page."); return; }

    const mountSpeaker = () => {
      if (!session.speaker || session.speaker.closed) return;
      /* Keep the deck's size, easing, toolbar and theme in the popup. */
      const speakerDocument = session.speaker.document;
      speakerDocument.head.replaceChildren();
      speakerDocument.body.replaceChildren();
      for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
        const copy = link.cloneNode(false);
        copy.href = link.href;
        speakerDocument.head.append(copy);
      }
      const style = speakerDocument.createElement("style");
      syncDocument(style);
      speakerDocument.head.append(style);
      speakerDocument.documentElement.className = "vit-speaker";
      speakerDocument.documentElement.dataset.theme = root.dataset.theme;
      const [stagePort, speakerPort] = windowPorts(session.speaker);
      const rootView = speakerDocument.body.appendChild(speakerDocument.createElement("div"));
      const dispose = presenter(rootView, speakerPort, { speaker: true });
      const disconnect = connect(stagePort, { live: true });
      session.parts = {
        style,
        note: rootView.querySelector(".vit-notes"),
        now: speakerDocument.querySelector("main iframe"), next: speakerDocument.querySelector("aside iframe"),
        strokes: speakerDocument.createElementNS(svgNamespace, "svg"), strokeBounds: null,
        inkHit: speakerDocument.createElement("div"),
      };
      session.parts.strokes.classList.add("vit-strokes");
      session.parts.strokes.setAttribute("aria-hidden", "true");
      session.parts.strokes.setAttribute("viewBox", INK_VIEWBOX);
      session.parts.strokes.setAttribute("preserveAspectRatio", "none");
      speakerDocument.body.appendChild(session.parts.strokes);
      session.parts.inkHit.className = "vit-ink-hit";
      session.parts.inkHit.setAttribute("aria-hidden", "true");
      speakerDocument.body.appendChild(session.parts.inkHit);
      copyStrokes(); fitStrokes();
      session.parts.inkHit.classList.toggle("is-on", vit.mode === "present");
      new session.speaker.ResizeObserver(fitStrokes).observe(session.parts.now);
      session.speaker.addEventListener("resize", fitStrokes);
      speakerDocument.addEventListener("scroll", fitStrokes, true);
      for (const frame of [session.parts.now, session.parts.next]) frame.addEventListener("load", tellPace);
      // Only the two live local previews may ask for the selected SVG files.
      // The phone receives thumbnails through the separate presenter port.
      const sendFiles = async event => {
        if (event.data?.vit !== "files" || !event.ports[0]) return;
        if (![session.parts.now, session.parts.next].some(frame => frame.contentWindow === event.source)) return;
        event.ports[0].postMessage(await vitFrames.local);
        event.ports[0].close();
      };
      if (vitFrames.local) window.addEventListener("message", sendFiles);

      /* The speaker's tools stay in the header. */
      const speakerChrome = wireChrome(speakerDocument, rootView.querySelector(".tools"));
      session.speaker.addEventListener("pagehide", () => {
        window.removeEventListener("message", sendFiles);
        disconnect();
        unmount(speakerChrome.ui);
        dispose();
        chromes.splice(chromes.indexOf(speakerChrome), 1);
        strokeCopies.clear();
      });

      /* A key pressed here is a key pressed at the deck, so this window doubles
         as a remote. The exception is the chrome's own keys, which act on the
         window they were pressed in: the help and the settings belong where the
         presenter is looking, not on the audience's screen. */
      speakerDocument.addEventListener("keydown", guard, true);
      speakerDocument.addEventListener("keydown", event => {
        if (event.metaKey || event.ctrlKey || event.altKey || typing(event.target) || KEYS[event.key]) return;
        event.preventDefault();
        document.dispatchEvent(new KeyboardEvent("keydown", { key: event.key, cancelable: true }));
      });
      speakerDocument.addEventListener("keydown", onKey);

      /* The "current" preview stands in for the main deck: clicking it is
         clicking the deck (same fractionOf/tap), and moving over it with the laser on
         points on the main window. That window has no mouse whose cursor could
         change, so it gets the DOM dot; coordinates map preview box → main deck
         box proportionally. */
      speakerDocument.addEventListener("click", event => {
        /* a link in the notes to an element of the deck takes the deck there */
        if (vit.follow(event.target.closest("a[href]"))) { event.preventDefault(); return; }
        if (!mayPoint(speakerDocument) || event.target.closest("a, button")) return;
        if (lasing && event.pointerType !== "mouse") return;
        const fraction = fractionOf(event, session.parts.now);
        if (fraction) speakerPort.send({ type: "tap", x: fraction.x });
      });
      speakerDocument.addEventListener("wheel", event => {
        if (mayPoint(speakerDocument) && !event.ctrlKey && fractionOf(event, session.parts.now)) speakerPort.send({ type: "wheel", value: event.deltaY, unit: event.deltaMode });
      }, { passive: true });
      let pen = null;
      const lift = () => { pen = null; speakerPort.send({ type: "release" }); };
      const pointFromSpeaker = event => {
        if (event.isPrimary === false) return;
        if (!lasing || vit.mode !== "present" || !mayPoint(speakerDocument) || overControl(event)) {
          lift(); return;
        }
        const point = fractionOf(event, session.parts.now);
        if (!point) { lift(); return; }
        const send = type => speakerPort.send({ type, label: vit.label(), ...point });
        send("point");
        if (trailMode !== "keep") return;
        if (event.type === "pointerdown" && event.button === 0 && (event.buttons & 1)) {
          // The preview can move before its resize observer runs, including
          // when a rebuild changes the layout of the speaker window.
          fitStrokes();
          pen = event.pointerId;
          inkClicks.set(speakerDocument, { pointerId: pen, pointerType: event.pointerType });
          event.preventDefault();
          send("down");
        } else if (event.pointerId === pen) {
          if (event.buttons & 1) send("move"); else lift();
        }
      };
      for (const type of ["pointermove", "pointerdown"]) speakerDocument.addEventListener(type, pointFromSpeaker);
      for (const type of ["pointerup", "pointercancel"]) speakerDocument.addEventListener(type, event => {
        if (pen == null || pen === event.pointerId) lift();
      });
      session.speaker.addEventListener("blur", lift);
      speakerDocument.documentElement.addEventListener("pointerleave", lift);

      syncSpeaker();
      syncTools();
      /* The audience's screen wants nothing on it, and still believes the
         pointer is on its toolbar. */
      chromeIn(document).bar?.classList.remove("is-reached");
    };

    if (local || (session.speaker.document.readyState === "complete" && session.speaker.location.href !== "about:blank")) {
      mountSpeaker();
    } else {
      session.speaker.addEventListener("load", mountSpeaker, { once: true });
    }
  };

  /* Only the src changes: a navigation that differs from the current URL by
     the fragment alone does not reload, the deck inside gets hashchange and
     follows. */
  const show = (frame, hash) => {
    const url = new URL(location.href);
    if (vitFrames.local) url.searchParams.set("vit-local", "1");
    url.hash = hash;
    if (frame.getAttribute("src") !== url.href) frame.src = url.href;
  };

  /* `tellPace` pushes speed changes into both preview iframes; they also listen
     for `vit:move-begin` (sent before capture so the mirror starts alongside the
     audience) and `vit:move-here` (correcting aim if a move was overtaken). */
  const tellPace = () => {
    if (!session.parts || session.speaker.closed) return;
    for (const frame of [session.parts.now, session.parts.next]) {
      frame.contentWindow?.postMessage({ vit: "speed", speed: vit.speed }, "*");
    }
  };

  const syncSpeaker = position => {
    if (!session.parts || session.speaker.closed) return;
    const index = position?.index, step = position?.step;
    const upcoming = vit.after(index, step);
    session.parts.note.innerHTML = vit.note(index);
    show(session.parts.now, vit.label(index, step));
    session.parts.next.hidden = !upcoming;
    if (upcoming) show(session.parts.next, vit.label(upcoming.index, upcoming.step));
  };

  const initializeSpeaker = () => {
    /* `vit:move-begin` targets the destination before capture; `vit:move-here`
       settles the mirror once the move finishes or is overtaken. */
    deck.addEventListener("vit:move-begin", event => syncSpeaker(event.detail));
    deck.addEventListener("vit:move-here", () => syncSpeaker());
    deck.addEventListener("vit:reload", () => {
      if (!session.parts || session.speaker.closed) return;
      syncDocument(session.parts.style);
      syncSpeaker();
      fitStrokes();
      // Only the main window subscribes to Typst. The two same-origin
      // previews follow their updated src even when its hash did not change.
      for (const frame of [session.parts.now, session.parts.next]) {
        frame.contentDocument?.dispatchEvent(new Event("vit:watch"));
      }
    });
    /* close it when the main window goes, so no window is left out of sync */
    addEventListener("pagehide", () => { if (session.speaker && !session.speaker.closed) session.speaker.close(); });
  };

  return { openSpeaker, initializeSpeaker, tellPace };
}
