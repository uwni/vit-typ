import {
  session, vit, clients, refresh, store
} from "./session.js";
import {
  strokePages, strokePage, laserColor, laserPixels, lasing, trailMode, stroke, endStroke,
  pointOwner, stopPoint, clearStrokes, setTrailMode, toggleLaser, keepStroke, pointAt
} from "./laser.js";
import {
  isDiagEnabled, registerDiagStats, recordPhoneDiagReport, finishDiagHold
} from "./laser-diag.js";

/* The stage owns navigation, time and ink. A second window and a paired
   device both exchange typed messages through send/receive. Only the
   local speaker gets HTML notes, live frames and direct copies of strokes. */
export function createConnector({ toggleBlack, setSpeed }) {
  return (port, { live = false, stats = null } = {}) => {
    let last = "", page = "", sent = 0, pointFloor = 0;
    const identity = { live };
    if (stats) registerDiagStats(identity, stats);
    const ink = () => {
      if (live) return;
      const lines = strokePages.get(strokePage) ?? [];
      if (page !== strokePage || sent > lines.length || !lines.length) {
        page = strokePage;
        sent = 0;
        port.send({ type: "clear" });
      }
      for (; sent < lines.length; sent++) {
        const line = lines[sent];
        port.send({ type: "line", points: line.getAttribute("points"),
          color: line.getAttribute("stroke"), width: +line.getAttribute("stroke-width") });
      }
    };
    const sync = () => {
      const label = vit.label();
      const key = [label, vit.mode, vit.speed, session.black, session.began, laserColor, laserPixels, lasing, trailMode].join("/");
      if (last === key) return;
      last = key;
      const next = vit.after();
      const note = document.createElement("template");
      if (!live) {
        note.innerHTML = vit.note();
        for (const el of note.content.querySelectorAll("p,li,br")) el.after("\n");
      }
      port.send({
        type: "state", label, pages: vit.pages, title: vit.title(), mode: vit.mode,
        index: vit.index, step: vit.step, after: next, progress: vit.progress(),
        notes: note.content.textContent.trim(), first: vit.index === 0 && vit.step === 0,
        next: next ? vit.label(next.index, next.step) : null, speed: vit.speed, black: session.black,
        elapsed: session.began ? Date.now() - session.began : null, color: laserColor, width: laserPixels * .22,
        drawing: lasing && trailMode === "keep",
      });
      if (page !== strokePage) ink();
    };
    const release = () => {
      if (stroke?.identity === identity) endStroke();
      if (pointOwner === identity) { finishDiagHold(identity); stopPoint(); }
    };
    const receive = message => {
      if (!message || typeof message !== "object") return;
      const { type, value, x, y } = message;
      if (type === "ping" && Number.isFinite(value)) { port.send({ type: "pong", value }); return; }
      if (type === "diag-report") { recordPhoneDiagReport(identity, message); return; }
      if (type === "release") {
        if (Number.isInteger(message.s) && message.s > pointFloor) pointFloor = message.s;
        release();
        if (Number.isInteger(value)) port.send({ type: "finished", value });
        return;
      }
      if (type === "timer") { session.began = Date.now(); refresh(); return; }
      if (document.querySelector("dialog[open]")) return;
      if (type === "blank") { toggleBlack(); return; }
      if (session.black) return;
      switch (type) {
        case "next": vit.next(); break;
        case "prev": vit.prev(); break;
        case "tap": if (Number.isFinite(x)) vit.tap(x); break;
        case "wheel": if (Number.isFinite(value)) vit.wheel(value, message.unit); break;
        case "mode": vit.mode = value; break;
        case "page":
          if (Number.isInteger(value) && value > 0 && value <= vit.pages) {
            let frame = 0;
            while (frame < vit.total && Number(vit.label(frame, 0).split(".")[0]) !== value) frame++;
            if (frame < vit.total) vit.go(frame, 0);
          }
          break;
        case "speed": if (Number.isFinite(value) && value >= .25 && value <= 4) setSpeed(value); break;
        case "clear": if (!message.label || message.label === vit.label()) clearStrokes(); break;
        case "draw":
          if (live) {
            const draw = !(lasing && trailMode === "keep");
            if (draw) { store("vit-trail-mode", "keep"); setTrailMode("keep"); }
            if (lasing !== draw) toggleLaser();
          }
          break;
        case "point": case "down": case "move": {
          if (vit.mode !== "present" || message.label !== vit.label() || !Number.isFinite(x)
              || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) return;
          if (type === "point") {
            if (Number.isInteger(message.s)) {
              if (message.s <= pointFloor) return;
              pointFloor = message.s;
            }
            pointAt(identity, x, y, message);
            return;
          }
          if (type === "down") endStroke();
          else if (stroke?.identity !== identity) return;
          keepStroke({ x, y, pressure: message.pressure }, identity);
          break;
        }
      }
    };
    const diag = on => { if (!live) port.send({ type: "diag", value: !!on }); };
    const client = { sync, ink, diag };
    clients.add(client);
    port.receive(receive);
    sync();
    if (!live && isDiagEnabled()) diag(true);
    return () => { clients.delete(client); port.receive(null); release(); };
  };
}
