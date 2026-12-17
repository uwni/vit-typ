// Run beside the real hosted player (tests/worker.mjs). Two loopback ports
// are different origins but the same site, so the test does not depend on
// whether the browser permits third-party cookies on a particular device.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

export async function checkDeckCredentials(page, hostedUrl, check) {
  const origin = new URL(hostedUrl).origin;
  const manifest = {
    schema: 1, title: "Sessions", notes: "notes.html", pictures: { 0: ["plot.svg"] },
    pages: ["a", "b"].map(id => ({ frames: [{ src: `frames/${id}.svg` }] })),
  };
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><rect width="40" height="30"/></svg>';
  const seen = [];
  const deck = createServer((req, res) => {
    const path = req.url, session = req.headers.cookie === "deck_session=test";
    if (path === "/private/") {
      const redirect = readFileSync("web/redirect.html", "utf8")
        .replace("__VIT_PLAYER_URL__", hostedUrl)
        .replace("__VIT_CREDENTIALS__", "include");
      res.writeHead(200, { "Content-Type": "text/html" }).end(redirect);
      return;
    }
    if (path === "/favicon.ico") { res.writeHead(204).end(); return; }
    seen.push({ path, session });
    if (path.startsWith("/public/")) {
      res.setHeader("Access-Control-Allow-Origin", "*");
    } else {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      if (!session || path === "/expired/manifest.json") { res.writeHead(403).end(); return; }
    }
    if (path.endsWith("/manifest.json")) {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(manifest));
    } else if (path.endsWith("/notes.html")) {
      res.writeHead(307, { location: "notes" }).end();
    } else if (path.endsWith("/notes")) {
      res.writeHead(200, { "Content-Type": "text/html" }).end('<aside data-page="0"><p>Session note</p></aside>');
    } else {
      res.writeHead(200, { "Content-Type": "image/svg+xml" }).end(svg);
    }
  });
  await new Promise(resolve => deck.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${deck.address().port}/`;
  async function visit(url) {
    seen.length = 0;
    await page.goto(url, ".vit-deck[data-ready], .vit-local input");
    return page.evaluate(`
      if (!window.vit) return { error: window.vitOpen?.error };
      await vitFrames.all();
      return { pages: vit.pages, notes: vit.note(0).includes("Session note"), image: !!vitFrames.picture("plot.svg") };
    `);
  }
  try {
    await page.send("Network.setCookie", { name: "deck_session", value: "test", url: base, httpOnly: true });
    const privateDeck = await visit(base + "private/");
    const reads = ["manifest.json", "notes.html", "notes", "frames/a.svg", "frames/b.svg", "assets/plot.svg"];
    check("Online redirect includes cookies from the first request through frames, pictures and notes",
      privateDeck.pages === 2 && privateDeck.image && privateDeck.notes
        && seen.filter(r => r.path.endsWith("/manifest.json")).length === 1
        && seen.every(r => r.session) && reads.every(file => seen.some(r => r.path === "/private/" + file)),
      JSON.stringify({ privateDeck, seen }));
    if (privateDeck.pages) {
      const blocked = await page.evaluate(`
        return vitFrames.source.text("%2e%2e/unrelated").then(() => false, () => true);
      `);
      check("Deck reads stay inside the selected directory", blocked && !seen.some(r => r.path === "/unrelated"));
    }
    const direct = folder => hostedUrl + "?src=" + encodeURIComponent(base + folder + "/");
    const publicDeck = await visit(direct("public"));
    check("Public CORS * decks use no cross-origin cookies by default",
      publicDeck.pages === 2 && publicDeck.notes && publicDeck.image && seen.every(r => !r.session),
      JSON.stringify({ publicDeck, seen }));
    for (const mode of ["", "omit", "include"]) {
      const result = await visit(direct("expired") + (mode ? "&credentials=" + mode : ""));
      check(`HTTP 403 does not trigger a retry (${mode || "default"})`,
        result.error?.includes("403") && seen.length === 1 && seen[0].session === (mode === "include"),
        JSON.stringify({ result, seen }));
    }
  } finally {
    deck.close();
  }
}
