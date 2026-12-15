import { pair } from "./link.js";
import { isOfferFragment } from "./protocol.js";
import { fetchSignalOrigins, playerRegistryUrl } from "./registry.js";
import { rtcPort } from "./transport.js";
import { presenter } from "../presenter.js";
import { DEFAULTS, HEX_COLOR } from "../transitions.js";
import { strokeWriter } from "../ink.js";
import { palmGuard, prediction } from "./pen.js";
import { tilt } from "./tilt.js";
import styles from "./controller.css?raw";

// Render only text, JPEGs and normalized ink from the Mac. The Pencil draws
// by default. On tablets, fingers and the mouse point until Draw is selected.
// On phones, horizontal swipes turn pages and a double-tap-hold aims by tilt.
function mount(root, port, end) {
  const doc = root.ownerDocument;
  const $ = selector => root.querySelector(selector);
  const view = doc.defaultView;
  const compact = view.matchMedia("(max-width: 740px), (orientation: portrait)");
  let state, pointer, draft, keepPoint, lastPoint, stroke = 0, aiming = false, aim;
  let swipeTouch = null, aimTouch = null, lastTap = null, permissionClickAt = 0;
  let pointSeq = 0, aimOrigin = null, touchOrigin = null;
  const round1 = n => Math.round(n * 10) / 10;
  const DOUBLE_TAP_MS = 300, TAP_SLOP = 12, DOUBLE_TAP_SLOP = 24, SWIPE_MIN = 48;
  const pending = new Map();
  const dispose = presenter(root, port, {
    end,
    render,
    onTilt: pressed => {
      if (!pressed) stopAiming();
      return aim.setEnabled(pressed);
    },
  });
  function render(message) {
    switch (message.type) {
      case "state":
        if (message.label !== state?.label || message.mode !== state.mode || message.black) {
          stopAiming();
          release();
          swipeTouch = null;
          lastTap = null;
          permissionClickAt = 0;
        }
        if (message.label !== state?.label) {
          for (const image of Object.values(images)) {
            image.hidden = true;
            image.removeAttribute("src");
          }
        }
        state = message;
        break;
      case "finished":
        pending.get(message.value)?.remove();
        pending.delete(message.value);
        break;
      case "image":
        if (!["now", "next"].includes(message.slot) || typeof message.data !== "string" ||
            !message.data.startsWith("data:image/jpeg;base64,")) return;
        images[message.slot].src = message.data;
        images[message.slot].hidden = false;
        break;
      case "clear":
        release();
        pending.clear();
        ink.replaceChildren();
        break;
      case "line":
        if (typeof message.points === "string" && /^[\d., e+-]+$/.test(message.points)) {
          const path = line(message);
          path.setAttribute("points", message.points);
        }
        break;
    }
  }
  const current = $("#current");
  const ink = $("#ink"), dot = $("#dot");
  const palm = palmGuard(root, current);
  const images = { now: $("#current img"), next: $("#following img") };
  const ping = () => { if (!doc.hidden) port.send({ type: "ping", value: performance.now() }); };
  const heartbeat = setInterval(ping, 2000);
  ping();
  const motionHint = $("#motion-hint");
  aim = tilt(view, (x, y, time) => {
    if (!state) return;
    dot.hidden = false;
    dot.style.left = x * 100 + "%";
    dot.style.top = y * 100 + "%";
    if (aimOrigin == null && Number.isFinite(time)) aimOrigin = time;
    const s = ++pointSeq;
    const t = Number.isFinite(time) && aimOrigin != null ? round1(Math.max(0, time - aimOrigin)) : round1(performance.now());
    port.send({ type: "point", label: state.label, x, y, s, t });
  }, () => {
    dot.hidden = true;
    aimOrigin = null;
    port.send({ type: "release", s: pointSeq });
  }, motionHint, () => {
    if (aimTouch != null) return;
    motionHint.textContent = compact.matches
      ? "Motion access enabled. Double-tap and hold to aim."
      : "Motion access enabled.";
  });
  if (!aim.supported) $("#aim").hidden = true;
  const pen = $("#pen");
  const lineWidth = width => Math.min(24, Math.max(.1, Number(width) || 3));
  function line({ color, width }, parent = ink) {
    const node = doc.createElementNS(ink.namespaceURI, "polyline");
    node.setAttribute("stroke", HEX_COLOR.test(color) ? color : DEFAULTS.laser.ink);
    node.setAttribute("stroke-width", lineWidth(width));
    node.setAttribute("vector-effect", "non-scaling-stroke");
    parent.append(node);
    return node;
  }
  function point(event, rect, down = false) {
    const unit = value => Math.round(Math.max(0, Math.min(1, value)) * 10000) / 10000;
    const x = unit((event.clientX - rect.left) / rect.width);
    const y = unit((event.clientY - rect.top) / rect.height);
    const sample = { type: draft ? (down ? "down" : "move") : "point", label: state.label, x, y };
    if (draft) {
      if (draft.pen) {
        // Lift usually reports zero pressure. Keep the last contact width.
        sample.pressure = event.pressure > 0 ? unit(event.pressure) : lastPoint?.pressure ?? .5;
        draft.previous = draft.tip;
        draft.tip = { x, y, time: event.timeStamp };
      }
      if (!down && x === lastPoint.x && y === lastPoint.y && sample.pressure === lastPoint.pressure) return;
      draft.width = draft.add(sample);
    } else {
      dot.hidden = false;
      dot.style.left = x * 100 + "%";
      dot.style.top = y * 100 + "%";
      if (down || touchOrigin == null) touchOrigin = event.timeStamp;
      sample.s = ++pointSeq;
      sample.t = round1(Math.max(0, event.timeStamp - touchOrigin));
    }
    lastPoint = sample;
    port.send(sample);
  }
  function clearPrediction() {
    if (!draft?.preview) return;
    clearTimeout(draft.timer);
    draft.preview.remove();
    draft.preview = null;
  }
  function predict(event, rect) {
    const points = prediction(event, draft.previous, draft.tip, rect);
    if (!points) { clearPrediction(); return; }
    if (!draft.preview) {
      draft.preview = line(draft, draft.group);
      draft.preview.setAttribute("data-prediction", "");
    }
    draft.preview.setAttribute("stroke-width", lineWidth(draft.width));
    draft.preview.setAttribute("points", points);
    clearTimeout(draft.timer);
    draft.timer = setTimeout(clearPrediction, 40);
  }
  function stopAiming() {
    if (aimTouch == null && !aiming) return;
    if (aimTouch != null) {
      aimTouch = null;
      swipeTouch = null;
    }
    aiming = false;
    pointer = null;
    dot.hidden = true;
    aim.stop();
  }
  const isControlTarget = event => {
    const target = event.target?.nodeType === 1 ? event.target : event.target?.parentElement;
    if (target?.closest?.("button, select, input, textarea, a, [contenteditable]")) return true;
    return !!(target?.closest?.("#current") && pen.getAttribute("aria-pressed") === "true");
  };
  function blockedTouch(event, touch) {
    if (touch.touchType === "stylus" || pointer != null || draft) return true;
    return isControlTarget(event);
  }
  function canAim() {
    return !!state && state.mode === "present" && !state.black;
  }
  function onTouchStart(event) {
    if (!compact.matches) return;
    if (event.touches.length !== 1 || aimTouch != null) {
      stopAiming();
      swipeTouch = null;
      lastTap = null;
      return;
    }
    const touch = event.changedTouches[0];
    if (!touch) return;
    if (blockedTouch(event, touch)) {
      swipeTouch = null;
      lastTap = null;
      return;
    }
    if (canAim() && lastTap && event.timeStamp - lastTap.time <= DOUBLE_TAP_MS &&
        Math.hypot(touch.clientX - lastTap.x, touch.clientY - lastTap.y) <= DOUBLE_TAP_SLOP) {
      lastTap = null;
      swipeTouch = null;
      aimTouch = touch.identifier;
      event.preventDefault();
      aim.begin();
      return;
    }
    lastTap = null;
    swipeTouch = { id: touch.identifier, x: touch.clientX, y: touch.clientY, time: event.timeStamp };
  }
  function onTouchMove(event) {
    if (aimTouch == null) return;
    for (const touch of Array.from(event.changedTouches)) {
      if (touch.identifier === aimTouch) {
        event.preventDefault();
        return;
      }
    }
  }
  function onTouchEnd(event) {
    if (!compact.matches) return;
    const changed = Array.from(event.changedTouches);
    if (aimTouch != null) {
      const touch = changed.find(item => item.identifier === aimTouch);
      if (touch) {
        aimTouch = null;
        const waiting = !aim.granted;
        aim.stop();
        if (waiting) {
          permissionClickAt = performance.now();
          requestMotion();
        }
        return;
      }
    }
    if (!swipeTouch) return;
    const start = swipeTouch;
    const touch = changed.find(item => item.identifier === start.id);
    if (!touch) return;
    swipeTouch = null;
    const dx = touch.clientX - start.x, dy = touch.clientY - start.y;
    if (Math.abs(dx) >= SWIPE_MIN && Math.abs(dx) > Math.abs(dy) * 1.5) {
      lastTap = null;
      if (!state || state.black) return;
      if (dx < 0) {
        if (state.next) port.send({ type: "next" });
      } else if (!state.first) {
        port.send({ type: "prev" });
      }
      return;
    }
    if (canAim() && Math.hypot(dx, dy) <= TAP_SLOP && event.timeStamp - start.time <= DOUBLE_TAP_MS) {
      lastTap = { x: touch.clientX, y: touch.clientY, time: event.timeStamp };
    } else {
      lastTap = null;
    }
  }
  function onTouchCancel(event) {
    const changed = Array.from(event.changedTouches);
    if (aimTouch != null && changed.some(touch => touch.identifier === aimTouch)) {
      aimTouch = null;
      aim.stop();
    }
    if (swipeTouch && changed.some(touch => touch.identifier === swipeTouch.id)) swipeTouch = null;
    lastTap = null;
  }
  // iOS only prompts from a completed tap/click, never from touchstart.
  function requestMotion() {
    if (!compact.matches || !canAim() || aim.granted || !aim.supported) return;
    aim.request().then(ok => {
      if (ok && canAim() && aimTouch == null)
        motionHint.textContent = "Motion access enabled. Double-tap and hold to aim.";
    });
  }
  function onTapClick(event) {
    if (isControlTarget(event)) return;
    if (!permissionClickAt || performance.now() - permissionClickAt > 500) return;
    permissionClickAt = 0;
    requestMotion();
  }
  const layoutChange = () => {
    if (compact.matches) return;
    stopAiming();
    swipeTouch = null;
    lastTap = null;
  };
  compact.addEventListener?.("change", layoutChange);
  doc.addEventListener("touchstart", onTouchStart, { passive: false });
  doc.addEventListener("touchmove", onTouchMove, { passive: false });
  doc.addEventListener("touchend", onTouchEnd);
  doc.addEventListener("touchcancel", onTouchCancel);
  doc.addEventListener("click", onTapClick, true);
  function release() {
    if (pointer == null) return;
    pointer = null;
    clearInterval(keepPoint);
    dot.hidden = true;
    if (aiming) {
      aiming = false;
      aim.stop();
      return;
    }
    clearPrediction();
    if (draft?.pen) palm.end();
    // Leave the local stroke visible until its authoritative copy arrives.
    const value = draft ? ++stroke : undefined;
    if (draft) pending.set(value, draft.group);
    draft = lastPoint = touchOrigin = null;
    port.send(value == null ? { type: "release", s: pointSeq } : { type: "release", value });
  }
  current.onpointerdown = event => {
    if (!state || state.mode !== "present" || state.black || images.now.hidden || event.button !== 0) return;
    const pencil = event.pointerType === "pen";
    const draw = pencil || pen.getAttribute("aria-pressed") === "true";
    if (compact.matches && !draw) return;
    if (!pencil && (pointer != null || !event.isPrimary)) return;
    event.preventDefault();
    release();
    pointer = event.pointerId;
    current.setPointerCapture(pointer);
    if (pencil) palm.start();
    if (draw) {
      const group = doc.createElementNS(ink.namespaceURI, "g");
      ink.append(group);
      const { color, width } = state;
      draft = { group, color, pen: pencil, add: strokeWriter(width, w => line({ color, width: w }, group)) };
      point(event, current.getBoundingClientRect(), true);
    } else if (aim.press()) {
      aiming = true;
    } else {
      point(event, current.getBoundingClientRect(), true);
      keepPoint = setInterval(() => {
        if (!lastPoint) return;
        lastPoint = { ...lastPoint, s: ++pointSeq, t: round1((lastPoint.t ?? 0) + 750) };
        port.send(lastPoint);
      }, 750);
    }
  };
  current.onpointermove = event => {
    if (pointer !== event.pointerId || aiming) return;
    const rect = current.getBoundingClientRect();
    const samples = draft && event.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [event]) point(sample, rect);
    if (draft?.pen) predict(event, rect);
  };
  current.onlostpointercapture = current.onpointercancel = current.onpointerup = event => {
    if (pointer !== event.pointerId) return;
    if (draft && event.type === "pointerup") point(event, current.getBoundingClientRect());
    release();
  };
  const hide = () => {
    if (!doc.hidden) return;
    stopAiming();
    release();
    swipeTouch = null;
    lastTap = null;
  };
  doc.addEventListener("visibilitychange", hide);
  return () => {
    clearInterval(heartbeat);
    stopAiming();
    release();
    palm.dispose();
    compact.removeEventListener?.("change", layoutChange);
    doc.removeEventListener("touchstart", onTouchStart);
    doc.removeEventListener("touchmove", onTouchMove);
    doc.removeEventListener("touchend", onTouchEnd);
    doc.removeEventListener("touchcancel", onTouchCancel);
    doc.removeEventListener("click", onTapClick, true);
    doc.removeEventListener("visibilitychange", hide);
    dispose();
  };
}

export async function controller(view) {
  const { document } = view;
  document.head.appendChild(document.createElement("style")).textContent = styles;
  const setup = document.querySelector("#setup"), remote = document.querySelector("#remote");
  let dispose;
  const resolveSignals = view.location.protocol === "file:"
    ? null
    : () => fetchSignalOrigins({ registryUrl: playerRegistryUrl(view.location.href, true) });
  const link = pair(document.querySelector("#pair"), {
    host: false,
    resolveSignals,
    onOpen(peer, fast) {
      dispose = mount(remote, rtcPort(peer, fast), () => link.start());
      setup.hidden = true;
      remote.hidden = false;
    },
    onClose() {
      dispose?.();
      dispose = null;
      setup.hidden = false;
      remote.hidden = true;
    },
  });
  view.addEventListener("pageshow", event => { if (event.persisted) link.start(); });
  await link.start();
  // A system camera opens the controller with the offer in its fragment.
  // Remove it before pairing so reload and bookmarking cannot replay it.
  const join = () => {
    const offer = view.location.hash.slice(1);
    if (!isOfferFragment(offer)) return;
    view.history.replaceState(null, "", view.location.pathname + view.location.search);
    if (!dispose) link.accept(offer);
  };
  view.addEventListener("hashchange", join);
  join();
}
