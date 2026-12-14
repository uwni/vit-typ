import { pair } from "./link.js";
import { rtcPort } from "./transport.js";
import { presenter } from "../presenter.js";
import { strokeWriter } from "../ink.js";
import { palmGuard, prediction } from "./pen.js";
import { tilt } from "./tilt.js";
import styles from "./controller.css";

// Render only text, JPEGs and normalized ink from the Mac. The Pencil draws
// by default. Fingers and the mouse point until Draw is selected.
function mount(root, port, end) {
  const doc = root.ownerDocument;
  const $ = selector => root.querySelector(selector);
  const view = doc.defaultView;
  let state, pointer, draft, keepPoint, lastPoint, stroke = 0, aiming = false, aim;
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
  aim = tilt(view, (x, y) => {
    if (!state) return;
    dot.hidden = false;
    dot.style.left = x * 100 + "%";
    dot.style.top = y * 100 + "%";
    port.send({ type: "point", label: state.label, x, y });
  }, () => {
    dot.hidden = true;
    port.send({ type: "release" });
  }, $("#motion-hint"));
  if (!aim.supported) $("#aim").hidden = true;
  const pen = $("#pen");
  const lineWidth = width => Math.min(24, Math.max(.1, Number(width) || 3));
  function line({ color, width }, parent = ink) {
    const node = doc.createElementNS(ink.namespaceURI, "polyline");
    node.setAttribute("stroke", /^#[a-f\d]{6}$/i.test(color) ? color : "#ff473f");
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
    if (!aiming) return;
    aiming = false;
    pointer = null;
    dot.hidden = true;
    aim.stop();
  }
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
    draft = lastPoint = null;
    port.send({ type: "release", value });
  }
  current.onpointerdown = event => {
    if (!state || state.mode !== "present" || state.black || images.now.hidden || event.button !== 0) return;
    const pencil = event.pointerType === "pen";
    if (!pencil && (pointer != null || !event.isPrimary)) return;
    event.preventDefault();
    release();
    pointer = event.pointerId;
    current.setPointerCapture(pointer);
    if (pencil) palm.start();
    if (pencil || pen.getAttribute("aria-pressed") === "true") {
      const group = doc.createElementNS(ink.namespaceURI, "g");
      ink.append(group);
      const { color, width } = state;
      draft = { group, color, pen: pencil, add: strokeWriter(width, w => line({ color, width: w }, group)) };
      point(event, current.getBoundingClientRect(), true);
    } else if (aim.press()) {
      aiming = true;
    } else {
      point(event, current.getBoundingClientRect(), true);
      keepPoint = setInterval(() => port.send(lastPoint), 750);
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
  const hide = () => { if (doc.hidden) { stopAiming(); release(); } };
  doc.addEventListener("visibilitychange", hide);
  return () => {
    clearInterval(heartbeat);
    stopAiming();
    release();
    palm.dispose();
    doc.removeEventListener("visibilitychange", hide);
    dispose();
  };
}

export async function controller(view) {
  const { document } = view;
  document.head.appendChild(document.createElement("style")).textContent = styles;
  const setup = document.querySelector("#setup"), remote = document.querySelector("#remote");
  let dispose;
  const link = pair(document.querySelector("#pair"), {
    host: false,
    onOpen(peer) {
      dispose = mount(remote, rtcPort(peer), () => link.start());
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
    if (!offer.startsWith("vit1:offer:")) return;
    view.history.replaceState(null, "", view.location.pathname + view.location.search);
    if (!dispose) link.accept(offer);
  };
  view.addEventListener("hashchange", join);
  join();
}
