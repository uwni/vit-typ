// Run on the loopback TLS player in registry.mjs, with registry access disabled.
export async function checkMirrors(desktop, check) {
  const mirrors = await desktop.evaluate(`
    document.querySelector("[data-act=speaker]").click();
    const pop = window.open("", "vit-speaker");
    const assets = doc => JSON.stringify([...doc.querySelectorAll('script[src],link[rel="stylesheet"]')]
      .map(el => [el.src || el.href, el.integrity]));
    try {
      for (let i = 0; i < 100; i++) {
        const frames = [...pop.document.querySelectorAll("iframe")];
        if (frames.length === 2 && frames.every(f => f.contentDocument?.querySelector(".vit-deck[data-ready]")))
          return pop.location.origin === location.origin && frames.every(f => {
            const { source } = f.contentWindow.vitFrames;
            return f.contentWindow.location.origin === location.origin && source.kind === "http"
              && source.baseURL.href === vitFrames.source.baseURL.href && source.credentials === "same-origin"
              && assets(f.contentDocument) === assets(document);
          });
        await new Promise(resolve => setTimeout(resolve, 60));
      }
      return false;
    } finally { pop.close(); }
  `);
  check("both speaker previews keep the deck origin, HTTP source, runtime URL and integrity", mirrors);
}

export async function checkFileMirrors(desktop, folder, check) {
  const { root } = await desktop.send("DOM.getDocument");
  const { nodeId } = await desktop.send("DOM.querySelector", { nodeId: root.nodeId, selector: ".vit-local input" });
  await desktop.send("DOM.setFileInputFiles", { files: [folder], nodeId });
  const opened = await desktop.evaluate(`
    const ready = new Set();
    const receive = ({ data }) => { if (data?.kind === "local") ready.add(data.readyMirror); };
    window.addEventListener("message", receive);
    for (let i = 0; i < 100 && !document.querySelector("[data-act=speaker]"); i++)
      await new Promise(resolve => setTimeout(resolve, 30));
    document.querySelector("[data-act=speaker]").click();
    const pop = window.open("", "vit-speaker");
    try {
      for (let i = 0; i < 100 && ready.size !== 2; i++) await new Promise(resolve => setTimeout(resolve, 60));
      return ready.has("vit-mirror") && ready.has("vit-mirror-ahead");
    } finally {
      pop.close();
      window.removeEventListener("message", receive);
    }
  `);
  check("file:// previews reuse the selected folder and already resolved player", opened);
}

// Hold each asset in turn, then deliver it after the deadline. Shorten just
// the loader's timer so this exercises real native script loading and SRI.
export async function checkAssetTimeouts(desktop, address, check) {
  const { identifier } = await desktop.send("Page.addScriptToEvaluateOnNewDocument", { source: `
    const later = window.setTimeout;
    window.setTimeout = (fn, ms, ...args) => later(fn, ms === 10000 ? 500 : ms, ...args);
    window.alert = text => window.warning = text;
  ` });
  let paused = false;
  desktop.on(event => { if (event.method === "Fetch.requestPaused") paused = true; });
  const hold = async file => {
    paused = false;
    await desktop.send("Fetch.enable", { patterns: [{ urlPattern: "*/runtime/*/" + file }] });
  };
  try {
    for (const file of ["player.css", "chrome.js", "player.js"]) {
      await hold(file);
      const next = new URL(address);
      next.searchParams.set("delayed", file);
      const loaded = desktop.goto(next.href);
      for (let i = 0; i < 100 && !paused; i++) await new Promise(resolve => setTimeout(resolve, 30));
      const failed = paused && await desktop.evaluate(`
        for (let i = 0; i < 100 && !document.body.innerText.includes("unavailable"); i++)
          await new Promise(resolve => setTimeout(resolve, 30));
        return document.body.innerText.includes("unavailable") && !!document.querySelector("button");
      `);
      await desktop.send("Fetch.disable");
      await loaded;
      check(file + " timeout offers retry and ignores late completion", failed && await desktop.evaluate(`
        await new Promise(resolve => setTimeout(resolve, 100));
        return !window.vit && !document.querySelector("#vit-player, #vit-chrome, link[rel=stylesheet]");
      `));
    }
    await desktop.goto(address, ".vit-deck[data-ready]");
    await hold("remote.js");
    const idle = await desktop.evaluate(`
      window.states = [];
      vit.deck.addEventListener("vit:pairing", event => states.push(event.detail));
      vit.pair();
      vit.pair();
      for (let i = 0; i < 100 && !window.warning; i++) await new Promise(resolve => setTimeout(resolve, 30));
      return window.warning?.includes("unavailable") && states.join() === "loading,idle";
    `);
    await desktop.send("Fetch.disable");
    check("remote.js timeout releases the lock and late delivery cannot open pairing", paused && idle
      && await desktop.evaluate(`
        await new Promise(resolve => setTimeout(resolve, 200));
        return !document.querySelector(".vit-pair") && states.join() === "loading,idle";
      `));
    check("remote pairing can be retried", await desktop.evaluate(`
      vit.pair();
      for (let i = 0; i < 100 && !document.querySelector(".vit-pair"); i++)
        await new Promise(resolve => setTimeout(resolve, 30));
      return !!document.querySelector(".vit-pair");
    `));
  } finally {
    await desktop.send("Fetch.disable");
    await desktop.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  }
}
