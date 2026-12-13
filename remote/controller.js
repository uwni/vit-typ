import { pair } from "./link.js";
import { rtcPort } from "./transport.js";
import { presenter } from "../web/presenter.js";
import { tilt } from "./tilt.js";
import styles from "./controller.css";

// Render only text, JPEGs and normalized ink from the Mac. The Pencil draws
// by default. Fingers and the mouse point until Draw is selected.
function mount(root, port, end) {
  const doc = root.ownerDocument;
  const $ = selector => root.querySelector(selector);
  const view = doc.defaultView;
  let state, pointer, drawing, draft, keepPoint, lastPoint, stroke = 0;
  const pending = new Map();
  const dispose = presenter(root, port, message => {
    switch (message.type) {
      case "state":
        if (message.label !== state?.label || state.mode !== message.mode || message.black) {
          stopAim();
          release();
        }
        if (message.label !== state?.label) {
          for (const image of Object.values(images)) {
            image.hidden = true;
            image.removeAttribute("src");
          }
        }
        state = message;
        $("#notes").textContent = state.notes || "No notes for this page.";
        ink.toggleAttribute("hidden", state.mode !== "present");
        $("#aim").disabled = state.mode !== "present" || state.black;
        break;
      case "pong":
        $("#latency").textContent = Math.round(performance.now() - message.value) + " ms";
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
  });
  const current = $("#current");
  $(".tools").innerHTML = '<span id="latency" title="Round trip to the deck"></span>';
  $("#timer").insertAdjacentHTML("beforebegin", '<button id="aim" disabled></button>');
  $(".actions").insertAdjacentHTML("afterend", '<p id="motion-hint" role="status"></p>');
  current.innerHTML = '<img alt="Current slide" draggable="false" hidden><svg id="ink" viewBox="0 0 1000 1000" preserveAspectRatio="none"></svg><i id="dot" hidden></i>';
  $("#following").innerHTML = '<img alt="Next slide" draggable="false" hidden>';
  const ink = $("#ink"), dot = $("#dot");
  const images = { now: $("#current img"), next: $("#following img") };
  const ping = () => { if (!doc.hidden) port.send({ type: "ping", value: performance.now() }); };
  const heartbeat = setInterval(ping, 2000);
  ping();
  const stopAim = tilt(view, $("#aim"), (x, y) => {
    if (pointer != null || !state) return;
    dot.hidden = false;
    dot.style.left = x * 100 + "%";
    dot.style.top = y * 100 + "%";
    port.send({ type: "point", label: state.label, x, y });
  }, () => {
    dot.hidden = true;
    port.send({ type: "release" });
  }, $("#motion-hint"));
  const pen = $("#pen");
  pen.title = "Draw with a finger or mouse. Apple Pencil always draws.";
  pen.onclick = () => pen.setAttribute("aria-pressed", String(pen.getAttribute("aria-pressed") !== "true"));
  $("#end").onclick = end;
  function line({ color, width }) {
    const node = doc.createElementNS(ink.namespaceURI, "polyline");
    node.setAttribute("stroke", /^#[a-f\d]{6}$/i.test(color) ? color : "#ff473f");
    node.setAttribute("stroke-width", Math.min(20, Number(width) || 3));
    node.setAttribute("vector-effect", "non-scaling-stroke");
    ink.append(node);
    return node;
  }
  function point(event, down = false) {
    const rect = current.getBoundingClientRect();
    const unit = value => Math.round(Math.max(0, Math.min(1, value)) * 10000) / 10000;
    const x = unit((event.clientX - rect.left) / rect.width);
    const y = unit((event.clientY - rect.top) / rect.height);
    if (drawing && !down && x === lastPoint.x && y === lastPoint.y) return;
    if (drawing) {
      const vertex = ink.createSVGPoint();
      vertex.x = x * 1000;
      vertex.y = y * 1000;
      draft.points.appendItem(vertex);
    } else {
      dot.hidden = false;
      dot.style.left = x * 100 + "%";
      dot.style.top = y * 100 + "%";
    }
    lastPoint = { type: drawing ? (down ? "down" : "move") : "point", label: state.label, x, y };
    port.send(lastPoint);
  }
  function release() {
    if (pointer == null) return;
    pointer = null;
    dot.hidden = true;
    clearInterval(keepPoint);
    // Leave the local stroke visible until its authoritative copy arrives.
    const value = draft ? ++stroke : undefined;
    if (draft) pending.set(value, draft);
    draft = null;
    port.send({ type: "release", value });
  }
  current.onpointerdown = event => {
    if (!state || state.mode !== "present" || state.black || images.now.hidden || event.button !== 0) return;
    const pencil = event.pointerType === "pen";
    if (!pencil && (pointer != null || !event.isPrimary)) return;
    event.preventDefault();
    stopAim();
    release();
    pointer = event.pointerId;
    current.setPointerCapture(pointer);
    drawing = pencil || pen.getAttribute("aria-pressed") === "true";
    if (drawing) draft = line(state);
    point(event, true);
    if (!drawing) keepPoint = setInterval(() => port.send(lastPoint), 750);
  };
  current.onpointermove = event => {
    if (pointer !== event.pointerId) return;
    const samples = drawing && event.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [event]) point(sample);
  };
  current.onlostpointercapture = current.onpointercancel = current.onpointerup = event => {
    if (pointer !== event.pointerId) return;
    if (drawing && event.type === "pointerup") point(event);
    release();
  };
  const hide = () => { if (doc.hidden) { stopAim(); release(); } };
  doc.addEventListener("visibilitychange", hide);
  return () => {
    clearInterval(heartbeat);
    stopAim();
    release();
    doc.removeEventListener("visibilitychange", hide);
    dispose();
  };
}

export async function controller(view, local) {
  const { document } = view;
  document.head.appendChild(document.createElement("style")).textContent = styles;
  const setup = document.querySelector("#setup"), remote = document.querySelector("#remote");
  let dispose;
  const link = pair(document.querySelector("#pair"), {
    host: false,
    onCode: local?.reply,
    onOpen(peer) {
      dispose = mount(remote, rtcPort(peer), () => local ? view.close() : link.start());
      setup.hidden = true;
      remote.hidden = false;
    },
    onClose() {
      dispose?.();
      dispose = null;
      setup.hidden = false;
      remote.hidden = true;
      if (local) view.close();
    },
  });
  view.addEventListener("pageshow", event => { if (event.persisted) link.start(); });
  await link.start();
  if (local) await link.accept(local.offer);
}
