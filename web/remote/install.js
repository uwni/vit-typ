import { controller } from "./controller.js";

// Phone remote PWA entry point (served at `/remote/`).
// Self-initializes without inline scripts so strict CSP (`script-src 'self'`) holds.
export async function install() {
  controller(window);
  const status = document.querySelector("#offline");
  if (!status) return;
  if (location.protocol === "file:") {
    status.textContent = "Offline copy · No server needed";
    return;
  }
  for (const [rel, href] of [["manifest", "manifest.webmanifest"], ["icon", "icon.svg"]]) {
    if (document.head.querySelector(`link[rel="${rel}"]`)) continue;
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
    status.textContent = "Offline setup unavailable. Open the remote over HTTPS to install it.";
  }
}

if (typeof document !== "undefined") {
  const boot = () => { if (document.querySelector("#pair")) install(); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
  else boot();
}
