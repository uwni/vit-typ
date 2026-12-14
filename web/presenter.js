import { mount, unmount } from "svelte";
import Presenter from "./Presenter.svelte";
import styles from "./presenter.css" with { type: "text" };

export function applyTheme(doc) {
  if (doc.getElementById("vit-ui-style")) return;
  const sheet = doc.head.appendChild(doc.createElement("style"));
  sheet.id = "vit-ui-style";
  sheet.textContent = __VIT_UI_STYLE__;
}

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
export function presenter(root, port, { speaker = false, render, end, onTilt }) {
  const doc = root.ownerDocument;
  applyTheme(doc);
  if (!doc.getElementById("vit-presenter-style")) {
    const sheet = doc.head.appendChild(doc.createElement("style"));
    sheet.id = "vit-presenter-style";
    sheet.textContent = styles;
  }
  root.classList.add("vit-presenter");
  const ui = mount(Presenter, { target: root, props: { port, view: doc.defaultView, speaker, end, onTilt } });
  port.receive(message => {
    if (message.type === "state" || message.type === "pong") ui.update(message);
    render?.(message);
  });
  return () => {
    port.receive(null);
    unmount(ui);
  };
}
