(async () => {
  const target = "__VIT_PLAYER_URL__";
  const parsePlayer = value => {
    if (typeof value !== "string" || value.length > 512) return null;
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
      if (!url.pathname.endsWith("/")) url.pathname += "/";
      return url;
    } catch { return null; }
  };
  let player = null;
  if (target.endsWith(".json")) {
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
  const base = new URL("runtime/__VIT_BUILD__/", player);
  const integrity = __VIT_INTEGRITY__;
  function load(file, properties) {
    return new Promise((resolve, reject) => {
      const css = file.endsWith(".css");
      const element = document.createElement(css ? "link" : "script");
      Object.assign(element, properties, {
        crossOrigin: "anonymous", referrerPolicy: "no-referrer", integrity: integrity[file],
        onload: resolve, onerror: () => reject(new Error("Cannot load " + file)),
      });
      if (file === "player.js") {
        element.dataset.controller = new URL("remote/", player).href;
        element.dataset.remoteIntegrity = integrity["remote.js"];
      }
      element[css ? "href" : "src"] = new URL(file, base).href;
      document.head.append(element);
    });
  }
  await Promise.all([
    load("player.css", { rel: "stylesheet" }),
    load("chrome.js", { id: "vit-chrome" }),
  ]);
  await load("player.js", { id: "vit-player" });
})().catch(error => {
  console.error("[vit]", error);
  document.body.textContent = 'Online player unavailable. Recompile with player: "standalone" for offline use.';
});
