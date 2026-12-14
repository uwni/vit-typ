import { controller } from "./controller.js";

// A single classic script works from HTTPS and from a local file.
export { pairing } from "./host.js";

export async function install() {
  controller(window);
  const status = document.querySelector("#offline");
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
    if (navigator.serviceWorker.controller?.scriptURL !== new URL("./sw.js", location.href).href)
      await navigator.serviceWorker.register("./sw.js");
    await navigator.serviceWorker.ready;
    status.textContent = "Ready offline · Add to Home Screen for your next talk";
  } catch {
    status.textContent = "Offline setup unavailable. Open the controller over HTTPS to install it.";
  }
}
