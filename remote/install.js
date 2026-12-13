import { controller } from "./controller.js";

controller(window);
const status = document.querySelector("#offline");
async function install() {
  if (location.protocol === "file:") {
    status.textContent = "Offline copy · No server needed";
    return;
  }
  for (const [rel, href] of [["manifest", "manifest.webmanifest"], ["icon", "icon.svg"]]) {
    const link = document.createElement("link");
    link.rel = rel;
    link.href = href;
    document.head.append(link);
  }
  try {
    if (!navigator.serviceWorker.controller) await navigator.serviceWorker.register("./sw.js");
    await navigator.serviceWorker.ready;
    status.textContent = "Ready offline · Add to Home Screen for your next talk";
  } catch {
    status.textContent = "Offline setup unavailable. Open the controller over HTTPS to install it.";
  }
}
install();
