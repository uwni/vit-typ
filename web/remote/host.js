import { rtcPort } from "./transport.js";
import { pair } from "./link.js";
import { preview } from "./preview.js";
import { controller } from "./controller.js";
import shell from "./index.html";

export function pairing(vit, status) {
  const panel = document.createElement("dialog");
  panel.setAttribute("aria-label", "Pair remote");
  document.body.append(panel);
  let channel, detach;

  function connect(peer) {
    const port = rtcPort(peer), cache = new Map();
    let label;
    async function image(slot, index, step, target) {
      const position = vit.label(index, step);
      let data = cache.get(position);
      if (!data) {
        data = await preview(index, step);
        if (label !== target) return;
        cache.set(position, data);
        if (cache.size > 4) cache.delete(cache.keys().next().value);
      }
      while (label === target && peer.readyState === "open" && peer.bufferedAmount > 512 * 1024)
        await new Promise(resolve => setTimeout(resolve, 80));
      if (label === target) port.send({ type: "image", slot, data });
    }
    return vit.connect({
      receive: port.receive,
      send(message) {
        port.send(message);
        if (message.type !== "state" || message.label === label) return;
        label = message.label;
        const { index, step, after } = message;
        const failed = error => console.warn("[vit remote] Thumbnail unavailable", error);
        image("now", index, step, label).catch(failed);
        if (after) image("next", after.index, after.step, label).catch(failed);
      },
    });
  }

  const link = pair(panel, {
    host: true,
    controllerURL: vit.deck.dataset.controller ||
      (location.protocol === "https:" ? new URL("./controller/", location.href).href : null),
    onOpen(peer) {
      channel = peer;
      status("connected");
      panel.close();
      detach = connect(peer);
    },
    onClose() {
      channel.onmessage = null;
      detach?.();
      channel = detach = null;
      status("idle");
    },
    // Rehearsal uses two WebRTC peers with an automatic code exchange.
    onDemo(offer, reply) {
      const popup = window.open("", "_blank", "popup,width=390,height=844");
      if (!popup) return false;
      popup.document.open();
      popup.document.write(shell);
      popup.document.close();
      controller(popup, { offer, reply });
      return true;
    },
  });
  // The close event is queued. A new pairing can already own the dialog.
  panel.addEventListener("close", () => { if (!panel.open && !channel) link.close(); });
  window.addEventListener("keydown", event => {
    if (panel.open) event.stopPropagation();
  }, true);
  for (const type of ["wheel", "click", "pointerdown", "pointermove"]) {
    panel.addEventListener(type, event => event.stopPropagation());
  }
  return () => {
    if (!channel) link.start();
    panel.showModal();
  };
}
