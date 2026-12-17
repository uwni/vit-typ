/* Focused tests for player/signaling decoupling:
   - multi-signal registry.json failover + same-origin fallback
   - subpath static player (/vit-typ/) + separate-origin signaling Worker E2E (real CORS OPTIONS + cross-origin WS/POST)
   - in-place shell (HTTP & file://), manifest.remote: false, and ALLOWED_ORIGINS */
import { createServer } from "node:https";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import worker from "../signal/cloudflare/worker.js";
import { buildRuntime, buildWeb, renderPlayerHtml, uiOptions } from "../web/build.mjs";
import { parseManifest } from "../web/source.js";
import {
  MAX_REGISTRY_SIGNALS, MAX_SIGNAL_URL_LENGTH, fetchSignalOrigins, parseSignalOrigins, playerRegistryUrl,
} from "../web/remote/registry.js";
import { canSignal, openSignalRoom, postSignalAnswer, signalWebSocketUrl } from "../web/remote/signal.js";
import { MIME, loopbackTLS, makeWorkerEnv, startSignalServer } from "./signal-harness.mjs";
import { open } from "./cdp.mjs";
import { checkAssetTimeouts, checkFileMirrors, checkMirrors } from "./session.mjs";

const checks = [];
const check = (name, ok, detail = "") => checks.push({ name, ok: !!ok, detail });

const baseManifest = remote => ({
  schema: 1, title: "Subpath Deck", version: "0.1.0", build: "2026-12-16",
  theme: "dark", duration: 100, easing: [0, 0, 1, 1], laser: { ink: "#ff3c3c", size: 32, trail: 400 },
  pdf: null, remote, notes: null,
  pages: [
    { title: "One", frames: [{ src: "frames/1.1.svg", transition: "enter-fade leave-fade", steps: 0 }] },
    { title: "Two", frames: [{ src: "frames/2.1.svg", transition: "enter-fade leave-fade", steps: 0 }] },
  ],
  marks: {}, regions: {}, pictures: {}, plays: {}, rules: [],
});

/* ── 1. Unit tests (pure Node, no network) ───────────────────────────── */
{
  const mOn = parseManifest(baseManifest(true));
  const mOff = parseManifest(baseManifest(false));
  const mMissing = parseManifest(baseManifest(undefined));
  check("parseManifest treats remote as strict boolean",
    mOn.remote === true && mOff.remote === false && mMissing.remote === false,
    JSON.stringify([mOn.remote, mOff.remote, mMissing.remote]));
}

{
  const rootReg = playerRegistryUrl("https://player.example/?src=https://deck.example/", false);
  const subReg = playerRegistryUrl("https://uwni.github.io/vit-typ/?src=https://deck.example/", false);
  const remoteReg = playerRegistryUrl("https://uwni.github.io/vit-typ/remote/#vit2:abc", true);
  check("playerRegistryUrl resolves same-origin registry.json from root, subpath, and /remote/",
    rootReg === "https://player.example/registry.json"
      && subReg === "https://uwni.github.io/vit-typ/registry.json"
      && remoteReg === "https://uwni.github.io/vit-typ/registry.json",
    JSON.stringify({ rootReg, subReg, remoteReg }));
}

{
  const picked = parseSignalOrigins({
    schema: 1,
    signals: [
      123,
      "http://plain.example",
      "https://user:pass@cred.example",
      "https://query.example/?a=1",
      "https://hash.example/#x",
      "https://too-long.example/" + "a".repeat(MAX_SIGNAL_URL_LENGTH),
      "https://signal-a.example/ignored-path",
      "https://signal-b.example",
      "https://signal-a.example",
    ],
  }, "https://player.example");
  const badSchema = parseSignalOrigins({ schema: 2, signals: ["https://signal-a.example"] }, "https://player.example");
  const tooMany = parseSignalOrigins({
    schema: 1,
    signals: Array.from({ length: MAX_REGISTRY_SIGNALS + 1 }, (_, i) => `https://s${i}.example`),
  }, "https://player.example");
  check("parseSignalOrigins preserves ordered unique valid HTTPS origins and rejects invalid payloads",
    JSON.stringify(picked) === JSON.stringify(["https://signal-a.example", "https://signal-b.example"])
      && badSchema.length === 0 && tooMany.length === 0,
    JSON.stringify({ picked, badSchema, tooMany }));
}

{
  let seenInit = null;
  const ok = await fetchSignalOrigins({
    registryUrl: "https://player.example/registry.json",
    currentOrigin: "https://player.example",
    fetchImpl: async (_url, init) => {
      seenInit = init;
      return new Response(JSON.stringify({ schema: 1, signals: ["https://s1.example", "https://s2.example"] }), { status: 200 });
    },
  });
  const err500 = await fetchSignalOrigins({
    registryUrl: "https://player.example/registry.json",
    currentOrigin: "https://player.example",
    fetchImpl: async () => new Response("nope", { status: 500 }),
  });
  check("fetchSignalOrigins uses no-store, returns ordered signals, and appends same-origin fallback",
    seenInit?.cache === "no-store"
      && JSON.stringify(ok) === JSON.stringify(["https://s1.example", "https://s2.example", "https://player.example"])
      && JSON.stringify(err500) === JSON.stringify(["https://player.example"]),
    JSON.stringify({ ok, err500, cache: seenInit?.cache }));
}

{
  const httpsLoc = new URL("https://player.example/vit-typ/");
  const fileLoc = new URL("file:///Users/test/deck/index.html");
  const ok = canSignal("https://signal.example", httpsLoc);
  const fileBlocked = canSignal("https://signal.example", fileLoc);
  const wsTarget = signalWebSocketUrl("https://signal.example", httpsLoc.origin);

  let openedUrl = null;
  class FakeWS {
    constructor(url) {
      openedUrl = url;
      queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ room: "a".repeat(64), token: "t".repeat(22) }) }));
    }
    close() {}
  }
  const opened = await openSignalRoom({
    signalOrigin: "https://signal.example",
    currentOrigin: httpsLoc.origin,
    WebSocketImpl: FakeWS,
  });
  opened?.close();

  let postedUrl = null;
  const keyB64 = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");
  const sent = await postSignalAnswer({
    signalOrigin: "https://signal.example",
    room: "a".repeat(64),
    token: "t".repeat(22),
    keyB64,
    answerText: "vit1:answer:0123456789abcdef:eJzLSM3JyQcAA7MBjg",
    currentOrigin: httpsLoc.origin,
    fetchImpl: async url => { postedUrl = url; return new Response(null, { status: 204 }); },
  });
  check("cross-origin signaling targets signal origin for both WS /open and POST /<room>",
    ok && !fileBlocked && wsTarget === "wss://signal.example/api/signal/open"
      && openedUrl === "wss://signal.example/api/signal/open"
      && sent && postedUrl === `https://signal.example/api/signal/${"a".repeat(64)}`,
    JSON.stringify({ ok, fileBlocked, wsTarget, openedUrl, sent, postedUrl }));
}

/* ── 2. True cross-origin subpath player + failover signaling Worker E2E ─ */
const SVG = color => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640pt" height="360pt"><rect width="640" height="360" fill="${color}"/></svg>`;
const scratch = mkdtempSync(join(tmpdir(), "vit-subpath-test-"));
const webDir = join(scratch, "web");
const ui = await uiOptions();
const runtime = await buildRuntime(ui);
const previous = join(webDir, "runtime", "previous");
mkdirSync(previous, { recursive: true });
writeFileSync(join(previous, "player.js"), "previous");
await buildWeb(webDir, ui, runtime);
check("publishing preserves previous runtime files",
  readFileSync(join(previous, "player.js"), "utf8") === "previous");

// The hosted apps resolve their own paths. Deployment URLs belong in registry.json.
{
  const walk = dir => readdirSync(dir).flatMap(name => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
  const registry = join(webDir, "registry.json");
  const config = readFileSync(new URL("../registry.json", import.meta.url));
  const leaks = walk(webDir).filter(file => {
    if (file === registry) return false;
    return /vit\.app|uwni\.github\.io/.test(readFileSync(file, "utf8"));
  });
  check("the site copies registry.json and keeps vit.app and uwni.github.io out of app code",
    readFileSync(registry).equals(config) && leaks.length === 0, leaks.join(", "));
}

// Allocate a closed port to simulate an unreachable first signaling server (failover test)
const { tls, trust } = loopbackTLS(scratch);
const deadServer = createServer(tls);
await new Promise(r => deadServer.listen(0, "127.0.0.1", r));
const deadOrigin = `https://127.0.0.1:${deadServer.address().port}`;
await new Promise(r => deadServer.close(r));

// Pure static player server mounted at subpath `/vit-typ/` (port A, zero signaling routes!)
let registrySignals = [], registryReads = 0, registryDown = false, privateReads = 0;
const playerServer = createServer(tls, (req, res) => {
  const url = new URL(req.url, "https://127.0.0.1");
  if (!url.pathname.startsWith("/vit-typ/")) { res.writeHead(404); res.end(); return; }
  if (url.pathname.startsWith("/vit-typ/runtime/")) res.setHeader("Access-Control-Allow-Origin", "*");
  const sub = url.pathname.slice("/vit-typ/".length);
  if (sub === "registry.json") {
    registryReads++;
    if (req.headers.cookie?.includes("controller=test")) privateReads++;
    if (registryDown) { res.writeHead(503).end(); return; }
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" });
    res.end(JSON.stringify({ schema: 1, players: [playerSubpathUrl], signals: registrySignals }));
    return;
  }
  const rel = sub === "" ? "index.html" : sub.endsWith("/") ? sub + "index.html" : sub;
  if (rel === "remote/index.html") res.setHeader("Set-Cookie", "controller=test; Path=/; HttpOnly; SameSite=Strict");
  const full = resolve(webDir, rel);
  if (!full.startsWith(webDir) || !existsSync(full)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[extname(full)] ?? "application/octet-stream" });
  res.end(readFileSync(full));
});
await new Promise(r => playerServer.listen(0, "127.0.0.1", r));
const playerOrigin = `https://127.0.0.1:${playerServer.address().port}`;
const playerSubpathUrl = `${playerOrigin}/vit-typ/`;

// The private deck serves no CORS headers. Only a first-party viewer gets its files.
const decksDir = join(scratch, "decks");
const online = renderPlayerHtml("online", runtime)
  .replace("__VIT_CREDENTIALS__", "same-origin")
  .replace("__VIT_PLAYER_URL__", playerSubpathUrl + "registry.json");
for (const [name, remote] of [["on", true], ["off", false]]) {
  const dir = join(decksDir, name);
  mkdirSync(join(dir, "frames"), { recursive: true });
  writeFileSync(join(dir, "index.html"), online);
  writeFileSync(join(dir, "speaker.html"), readFileSync(join(webDir, "speaker.html")));
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(baseManifest(remote)));
  writeFileSync(join(dir, "frames/1.1.svg"), SVG("#112233"));
  writeFileSync(join(dir, "frames/2.1.svg"), SVG("#223344"));
}
const deckServer = createServer(tls, (req, res) => {
  const url = new URL(req.url, "https://127.0.0.1");
  const rel = url.pathname.endsWith("/") ? url.pathname.slice(1) + "index.html" : url.pathname.slice(1);
  const full = resolve(decksDir, rel);
  if (!full.startsWith(decksDir) || !existsSync(full)) { res.writeHead(404); res.end(); return; }
  if (rel.endsWith("index.html")) res.setHeader("Set-Cookie", "deck=test; Path=/; HttpOnly; SameSite=Strict");
  else if (!req.headers.cookie?.includes("deck=test")) { res.writeHead(403).end(); return; }
  res.writeHead(200, { "content-type": MIME[extname(full)] ?? "application/octet-stream" });
  res.end(readFileSync(full));
});
await new Promise(r => deckServer.listen(0, "127.0.0.1", r));
const deckBase = `https://localhost:${deckServer.address().port}/`;

const signalServer = await startSignalServer({ tls, allowedOrigins: playerOrigin + "," + new URL(deckBase).origin });
registrySignals = [deadOrigin, signalServer.origin];

let desktop, phone;
try {
  desktop = await open({ width: 1024, height: 640, port: 9497, args: [trust, "--disable-popup-blocking"] });
  phone = await open({ width: 390, height: 844, port: 9498, args: [trust] });

  const address = deckBase + "on/?src=/off/&credentials=omit#2";
  await desktop.goto(address, ".vit-deck[data-ready]");
  const opened = await desktop.evaluate(`return {
    href: location.href, label: vit.label(), controller: vit.deck.dataset.controller,
    workers: (await navigator.serviceWorker.getRegistrations()).length,
    verified: [...document.querySelectorAll('script[src],link[rel="stylesheet"]')]
      .filter(node => node.integrity.startsWith("sha384-")).length,
  };`);
  check("private deck keeps its URL, ignores app parameters and loads verified player assets without a SW",
    opened.href === address && opened.label === "2" && opened.workers === 0 && opened.verified === 3
      && opened.controller === playerSubpathUrl + "remote/", JSON.stringify(opened));

  await desktop.goto(deckBase + "off/?vit-local=1&src=/on/&credentials=omit#1", ".vit-deck[data-ready]");
  const reads = registryReads;
  registryDown = true;
  await checkMirrors(desktop, check);
  registryDown = false;
  check("speaker previews do not resolve the registry again", reads === 2 && registryReads === reads);
  await desktop.goto(address, ".vit-deck[data-ready]");

  // 2b. True cross-origin E2E with failover: deadOrigin -> signalServer (CORS OPTIONS + WS + POST)
  await desktop.evaluate(`document.querySelector("[data-act=remote]").click()`);
  let vit2Url = "";
  const qrEnd = Date.now() + 10000;
  while (Date.now() < qrEnd) {
    vit2Url = await desktop.evaluate(`return document.querySelector(".vit-pair .sent pre")?.textContent ?? ""`);
    if (vit2Url) break;
    await new Promise(r => setTimeout(r, 60));
  }
  await phone.goto(vit2Url);
  let paired = false;
  const pairEnd = Date.now() + 12000;
  while (Date.now() < pairEnd) {
    paired = await phone.evaluate(`return !document.querySelector("#remote")?.hidden && !!document.querySelector("#position")?.textContent`);
    if (paired) break;
    await new Promise(r => setTimeout(r, 80));
  }
  const sawWs = signalServer.requests.some(r => r === "WS /api/signal/open");
  const sawOpt = signalServer.requests.some(r => r.startsWith("OPTIONS /api/signal/"));
  const sawPost = signalServer.requests.some(r => r.startsWith("POST /api/signal/"));
  check("subpath static player fails over across signals and pairs cross-origin via real CORS OPTIONS + POST",
    vit2Url.startsWith(playerSubpathUrl + "remote/#vit2:") && paired && sawWs && sawOpt && sawPost
      && desktop.errors.length === 0 && phone.errors.length === 0,
    JSON.stringify({ vit2Prefix: vit2Url.slice(0, 60), paired, requests: signalServer.requests, dErr: desktop.errors, pErr: phone.errors }));

  check("the controller session reaches its own registry and stays off the cross-origin POST",
    privateReads === 1 && sawPost && !signalServer.credentialed.length);

  // Both a throttled signaling service and a static host must offer two-way pairing.
  let throttled = 0;
  signalServer.env.SIGNAL_OPEN_LIMIT = { limit: async () => {
    throttled++;
    return { success: false };
  } };
  for (const limited of [true, false]) {
    registrySignals = limited ? [signalServer.origin] : [];
    await desktop.goto(deckBase + "on/", ".vit-deck[data-ready]");
    await desktop.evaluate(`document.querySelector("[data-act=remote]").click()`);
    let vit1Url = "";
    const fbEnd = Date.now() + 10000;
    while (Date.now() < fbEnd) {
      vit1Url = await desktop.evaluate(`return document.querySelector(".vit-pair .sent pre")?.textContent ?? ""`);
      if (vit1Url) break;
      await new Promise(r => setTimeout(r, 60));
    }
    check((limited ? "429 on room creation" : "empty registry on a static host") + " falls back to vit1: QR",
      throttled === 1 && vit1Url.startsWith(playerSubpathUrl + "remote/#vit1:offer:") && desktop.errors.length === 0,
      JSON.stringify({ throttled, vit1Prefix: vit1Url.slice(0, 60), errors: desktop.errors }));
  }

  // 2d. Online player respects manifest.remote: false
  await desktop.goto(deckBase + "off/", ".vit-deck[data-ready]");
  const noRemote = await desktop.evaluate(`return !document.querySelector("[data-act=remote]") && !vit.pair`);
  check("online player hides remote controls when manifest.remote is false", noRemote);

  const folder = join(decksDir, "on");
  // File iframes can have opaque origins, so report readiness from inside.
  const testFile = join(folder, "file.html");
  writeFileSync(testFile, online.replace("</body>", `<script>
    if (parent !== window) document.addEventListener("vit:ready", () => {
      parent.opener.postMessage({ readyMirror: window.name, kind: vitFrames.source.kind }, "*");
    });
  </script></body>`));
  const file = pathToFileURL(testFile).href;
  await desktop.goto(file, ".vit-local input");
  check("file:// keeps the deck URL and opens the folder chooser",
    await desktop.evaluate(`return location.href === ${JSON.stringify(file)} && vitOpen.mode === "file";`));

  registryDown = true;
  await checkFileMirrors(desktop, folder, check);
  registryDown = false;
  await checkAssetTimeouts(desktop, address, check);
  writeFileSync(join(webDir, "runtime", runtime.id, "player.js"), "window.tampered = true");
  await desktop.goto(deckBase + "off/", "body");
  check("an altered runtime cannot execute on the deck origin", await desktop.evaluate(`
    for (let i = 0; i < 100 && !document.body.innerText.includes("unavailable"); i++)
      await new Promise(resolve => setTimeout(resolve, 30));
    return document.body.innerText.includes("unavailable") && !window.tampered && !window.vit;
  `));

  // 2f. ALLOWED_ORIGINS rejects unlisted origins before waking DO and allows configured origin
  const { env: lockedEnv, wakes: lockedWakes } = makeWorkerEnv({ allowedOrigins: "https://uwni.github.io" });
  const room = "a".repeat(64);
  const lReq = (p, init) => worker.fetch(new Request(`https://signal.test/api/signal/${p}`, init), lockedEnv);
  const denied = await Promise.all([
    lReq("open", { headers: { upgrade: "websocket", origin: "https://evil.test" } }),
    lReq(room, { method: "OPTIONS", headers: { origin: "https://evil.test" } }),
    lReq(room, { method: "POST", headers: { origin: "https://evil.test", "x-vit-token": "a".repeat(22) }, body: "{}" }),
    lReq("open", { headers: { upgrade: "websocket" } }),
  ]);
  const wakesAfterDeny = lockedWakes();
  const okOpt = await lReq(room, { method: "OPTIONS", headers: { origin: "https://uwni.github.io" } });
  const okWs = await lReq("open", { headers: { upgrade: "websocket", origin: "https://uwni.github.io" } });
  okWs.webSocket?.close();
  check("ALLOWED_ORIGINS rejects unlisted origins before waking DO and allows configured origin",
    denied.every(r => r.status === 403) && wakesAfterDeny === 0 && okOpt.status === 204 && okWs.status === 101,
    `denied=${denied.map(r => r.status)} wakes=${wakesAfterDeny} ok=${[okOpt.status, okWs.status]}`);
} finally {
  desktop?.close();
  phone?.close();
  await signalServer.close();
  await new Promise(r => playerServer.close(r));
  await new Promise(r => deckServer.close(r));
  rmSync(scratch, { recursive: true, force: true });
}

const failed = checks.filter(c => !c.ok);
for (const c of checks) {
  console.log(`${c.ok ? "ok  " : "FAIL"}  ${c.name}${c.ok ? "" : `\n        ${c.detail}`}`);
}
console.log(`\n${checks.length - failed.length}/${checks.length} player & registry checks hold`);
process.exit(failed.length ? 1 : 0);
