import { rtcPort } from "./transport.js";
import { pair } from "./link.js";
import { preview } from "./preview.js";
import { controller } from "./controller.js";
import shell from "./index.html";

function attach(vit) {
  if (window.name.startsWith("vit-mirror")) return;
  const bar = document.querySelector(".vit-bar");
  bar.querySelector(".vit-dl")?.remove(); // the standalone export carries no PDF
  document.querySelector(".vit-speaker-body")?.content.querySelector(".vit-dl")?.remove();
  const button = document.createElement("button");
  button.title = "Pair remote (r)";
  button.setAttribute("aria-label", button.title);
  button.dataset.act = "remote";
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/></svg>';
  bar.append(button);
  const row = document.querySelector(".vit-help tbody")?.insertRow();
  if (row) {
    row.insertCell().innerHTML = "<kbd>r</kbd>";
    row.insertCell().textContent = "Pair or disconnect a remote";
  }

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
    onOpen(peer) {
      channel = peer;
      button.title = "Remote connected (r)";
      button.setAttribute("aria-pressed", "true");
      disconnect.hidden = false;
      panel.close();
      detach = connect(peer);
    },
    onClose() {
      channel.onmessage = null;
      detach?.();
      channel = detach = null;
      button.title = "Pair remote (r)";
      button.setAttribute("aria-pressed", "false");
      disconnect.hidden = true;
    },
  });
  const disconnect = document.createElement("button");
  disconnect.className = "disconnect";
  disconnect.textContent = "Disconnect remote";
  disconnect.hidden = true;
  disconnect.onclick = () => { link.close(); panel.close(); };
  panel.append(disconnect);
  // A local rehearsal uses the same two WebRTC peers. Only the exchange
  // of the two short-lived codes is automatic in this window.
  const demo = document.createElement("button");
  demo.className = "demo";
  demo.textContent = "Try on this Mac";
  demo.onclick = () => {
    if (!link.code || channel) return;
    const popup = window.open("", "_blank", "popup,width=390,height=844");
    if (!popup) {
      panel.querySelector(".notice").textContent = "Allow pop-ups to try the remote on this Mac.";
      return;
    }
    popup.document.open();
    popup.document.write(shell);
    popup.document.close();
    controller(popup, { offer: link.code, reply: link.accept });
  };
  panel.querySelector(".scan").after(demo);
  const dismiss = panel.querySelector(".dismiss");
  dismiss.hidden = false;
  dismiss.onclick = () => panel.close();
  // The close event is queued. A new pairing can already own the dialog.
  panel.addEventListener("close", () => { if (!panel.open && !channel) link.close(); });
  button.onclick = () => {
    if (panel.open || document.querySelector("dialog[open]") || document.body.classList.contains("vit-black")) return;
    if (!channel) link.start();
    panel.showModal();
  };
  // Do not let the deck handle arrow keys, Space or Esc in the pairing UI.
  window.addEventListener("keydown", event => {
    if (panel.open) { event.stopPropagation(); return; }
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat || event.key.toLowerCase() !== "r"
      || event.target.isContentEditable || event.target.closest?.("input,textarea,select")) return;
    event.preventDefault();
    button.click();
  }, true);
  for (const type of ["wheel", "click", "pointerdown", "pointermove"]) {
    panel.addEventListener(type, event => event.stopPropagation());
  }
}

if (window.vit) attach(window.vit);
else document.addEventListener("vit:ready", event => attach(event.detail), { once: true });
