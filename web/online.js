import { loadAsset } from "./loader.js";
import { requestPreview } from "./preview.js";

(async () => {
  const target = document.currentScript.dataset.playerUrl;
  const parsePlayer = value => {
    if (typeof value !== "string" || value.length > 512) return null;
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
      if (!url.pathname.endsWith("/")) url.pathname += "/";
      return url;
    } catch { return null; }
  };
  const preview = await requestPreview();
  let player = null;
  if (preview) {
    player = parsePlayer(preview.player);
  } else if (target.endsWith(".json")) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    try {
      const res = await fetch(target, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", signal: ctrl.signal });
      if (res.ok) {
        const data = await res.json();
        if (data?.schema === 1 && Array.isArray(data.players) && data.players.length <= 32) {
          for (const entry of data.players) {
            player = parsePlayer(entry);
            if (player) break;
          }
        }
      }
    } catch { }
    finally { clearTimeout(timer); }
  } else {
    player = parsePlayer(target);
  }
  if (!player) throw new Error("No usable player URL");
  // Previews reuse the resolved player directory. Each copy of the deck HTML
  // pins the release and integrity digests used to load its assets.
  const base = new URL("runtime/" + __VIT_BUILD__ + "/", player);
  const integrity = __VIT_INTEGRITY__;
  const load = (file, element) => loadAsset(element, new URL(file, base), integrity[file]);
  const css = document.createElement("link");
  css.rel = "stylesheet";
  const chrome = document.createElement("script");
  chrome.id = "vit-chrome";
  const script = document.createElement("script");
  script.id = "vit-player";
  script.dataset.playerRoot = player.href;
  script.dataset.controller = new URL("remote/", player).href;
  script.dataset.remoteIntegrity = integrity["remote.js"];
  script.vitPreview = preview;
  try {
    await Promise.all([load("player.css", css), load("chrome.js", chrome)]);
    await load("player.js", script);
  } catch (error) {
    css.remove();
    chrome.remove();
    throw error;
  }
})().catch(error => {
  console.error("[vit]", error);
  document.body.textContent = 'Online player unavailable. Recompile with player: "standalone" for offline use. ';
  const retry = document.createElement("button");
  retry.textContent = "Retry";
  retry.onclick = () => location.reload();
  document.body.append(retry);
});
