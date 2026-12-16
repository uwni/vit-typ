import { rtcPort } from "./transport.js";
import { pair } from "./link.js";
import { preview } from "./preview.js";
import { fetchSignalOrigins, playerRegistryUrl } from "./registry.js";

export function pairing(vit, status, options = {}) {
  const panel = document.createElement("dialog");
  panel.setAttribute("aria-label", "Pair remote");
  document.body.append(panel);
  let channel, fastChannel, detach;

  function connect(peer, fast) {
    const port = rtcPort(peer, fast), cache = new Map();
    const key = label => `${vit.revision}/${label}`;
    let label;
    async function image(slot, index, step, target) {
      const position = key(vit.label(index, step));
      let data = cache.get(position);
      if (!data) {
        data = await preview(index, step);
        if (!data || label !== target) return;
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
        if (message.type !== "state") return;
        const target = key(message.label);
        if (target === label) return;
        label = target;
        const { index, step, after } = message;
        const failed = error => console.warn("[vit remote] Thumbnail unavailable", error);
        image("now", index, step, label).catch(failed);
        if (after) image("next", after.index, after.step, label).catch(failed);
      },
    });
  }

  const offline = !!options.offline;
  const controllerURL = offline ? null : (options.controllerURL || vit.deck.dataset.controller || null);
  const resolveSignals = __VIT_HOSTED__ && !offline
    ? () => fetchSignalOrigins({ registryUrl: playerRegistryUrl(location.href, false) })
    : null;
  const link = pair(panel, {
    host: true,
    offline,
    controllerURL,
    resolveSignals,
    onOpen(peer, fast) {
      channel = peer;
      fastChannel = fast;
      status("connected");
      panel.close();
      detach = connect(peer, fast);
    },
    onClose() {
      channel.onmessage = null;
      if (fastChannel) fastChannel.onmessage = null;
      detach?.();
      channel = fastChannel = detach = null;
      status("idle");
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
