import layout from "./presenter.html";
import styles from "./presenter.css" with { type: "text" };

// A port sends one structured message at a time and has one receiver.
// The popup belongs to the same origin. Synchronous events keep ink and
// transitions in the same paint as the stage. WebRTC implements the same port.
export function windowPorts(view) {
  const desktop = new EventTarget(), popup = new view.EventTarget();
  function port(inbox, outbox) {
    let receive;
    inbox.addEventListener("message", event => receive?.(event.detail));
    return {
      send: data => outbox.dispatchEvent(new CustomEvent("message", { detail: data })),
      receive: handler => { receive = handler; },
    };
  }
  return [port(desktop, popup), port(popup, desktop)];
}

// Both front ends use this layout and command protocol. Only the preview
// renderer differs: two live iframes locally, two still images over WebRTC.
export function presenter(root, port, render) {
  const doc = root.ownerDocument, view = doc.defaultView;
  if (!doc.getElementById("vit-presenter-style")) {
    const sheet = doc.head.appendChild(doc.createElement("style"));
    sheet.id = "vit-presenter-style";
    sheet.textContent = styles;
  }
  root.classList.add("vit-presenter");
  root.innerHTML = layout;
  const $ = selector => root.querySelector(selector);
  let start = null, timer, state;
  const tick = () => {
    const seconds = start == null ? 0 : Math.max(0, Math.floor((Date.now() - start) / 1000));
    const fields = [Math.floor(seconds / 60) % 60, seconds % 60];
    if (seconds >= 3600) fields.unshift(Math.floor(seconds / 3600));
    $("time").textContent = fields.map(n => String(n).padStart(2, "0")).join(":");
  };
  const send = (type, value) => port.send({ type, value });
  $("#position").onclick = () => {
    const page = Number(view.prompt("Page number (1–" + state.pages + ")", state.label.split(".")[0]));
    if (Number.isInteger(page) && page > 0 && page <= state.pages) send("page", page);
  };
  for (const id of ["next", "prev", "timer", "blank"]) $("#" + id).onclick = () => send(id);
  $("#clear").onclick = () => port.send({ type: "clear", label: state.label });
  $("#mode").onclick = () => send("mode", state.mode === "present" ? "desk" : "present");
  $("#speed").onchange = event => send("speed", Number(event.target.value));

  port.receive(message => {
    if (message.type === "state") {
      state = message;
      const showing = state.mode === "present";
      root.classList.toggle("on-stage", showing);
      $("#mode").textContent = showing ? "Desk" : "Present";
      $("#position").textContent = state.label + " / " + state.pages;
      $("#title").textContent = state.title;
      $("#progress").style.width = state.progress;
      $(".upcoming").hidden = !state.next;
      $("#upnext").textContent = "Next · " + state.next;
      $("#next").disabled = !state.next || state.black;
      $("#prev").disabled = state.first || state.black;
      $("#mode").disabled = state.black;
      $("#position").disabled = $("#speed").disabled = state.black;
      $("#pen").disabled = !showing || state.black;
      $("#clear").disabled = !showing || state.black;
      $("#blank").setAttribute("aria-pressed", String(state.black));
      $("#blank").textContent = state.black ? "Restore" : "Blackout";
      const speed = $("#speed");
      speed.querySelector("[data-custom]")?.remove();
      speed.value = String(state.speed);
      if (!speed.value) {
        const option = doc.createElement("option");
        option.dataset.custom = "";
        option.value = state.speed;
        option.textContent = Number(state.speed.toFixed(2)) + "×";
        speed.add(option);
        speed.value = option.value;
      }
      start = state.elapsed == null ? null : Date.now() - state.elapsed;
      tick();
      timer ??= view.setInterval(tick, 500);
    }
    render(message);
  });
  return () => {
    view.clearInterval(timer);
    port.receive(null);
    root.replaceChildren();
  };
}
