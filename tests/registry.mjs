/* Focused tests for player/signaling decoupling:
   - multi-signal registry.json failover + same-origin fallback
   - subpath static player (/vit-typ/) + separate-origin signaling Worker E2E (real CORS OPTIONS + cross-origin WS/POST)
   - thin redirect shell (HTTP & file://), manifest.remote: false, and ALLOWED_ORIGINS */
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import worker from "../signal/cloudflare/worker.js";
import { buildWeb, uiOptions } from "../web/build.mjs";
import { parseManifest } from "../web/source.js";
import {
  MAX_REGISTRY_SIGNALS, MAX_SIGNAL_URL_LENGTH, fetchSignalOrigins, parseSignalOrigins, playerRegistryUrl,
} from "../web/remote/registry.js";
import { canSignal, openSignalRoom, postSignalAnswer, signalWebSocketUrl } from "../web/remote/signal.js";
import { MIME, makeWorkerEnv, startSignalServer } from "./signal-harness.mjs";
import { open } from "./cdp.mjs";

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
  const ok = canSignal("https://signal.example", false, httpsLoc);
  const off = canSignal("https://signal.example", true, httpsLoc);
  const fileBlocked = canSignal("https://signal.example", false, fileLoc);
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
    ok && !off && !fileBlocked && wsTarget === "wss://signal.example/api/signal/open"
      && openedUrl === "wss://signal.example/api/signal/open"
      && sent && postedUrl === `https://signal.example/api/signal/${"a".repeat(64)}`,
    JSON.stringify({ ok, off, fileBlocked, wsTarget, openedUrl, sent, postedUrl }));
}

/* ── 2. True cross-origin subpath player + failover signaling Worker E2E ─ */
const SVG = color => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640pt" height="360pt"><rect width="640" height="360" fill="${color}"/></svg>`;
const scratch = mkdtempSync(join(tmpdir(), "vit-subpath-test-"));
const webDir = join(scratch, "web");
await buildWeb(webDir, await uiOptions());

// Verify dist/web has zero hardcoded domains and includes registry.json
{
  const walk = dir => readdirSync(dir).flatMap(name => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
  const leaks = walk(webDir).filter(file => /vit\.app|uwni\.github\.io/.test(readFileSync(file, "utf8")));
  check("dist/web ships registry.json and contains zero hardcoded domains",
    existsSync(join(webDir, "registry.json")) && leaks.length === 0, leaks.join(", "));
}

// Allocate a closed port to simulate an unreachable first signaling server (failover test)
const deadServer = createServer();
await new Promise(r => deadServer.listen(0, "127.0.0.1", r));
const deadOrigin = `http://127.0.0.1:${deadServer.address().port}`;
await new Promise(r => deadServer.close(r));

// Pure static player server mounted at subpath `/vit-typ/` (port A, zero signaling routes!)
let registrySignals = [];
const playerServer = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (!url.pathname.startsWith("/vit-typ/")) { res.writeHead(404); res.end(); return; }
  const sub = url.pathname.slice("/vit-typ/".length);
  if (sub === "registry.json") {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" });
    res.end(JSON.stringify({ schema: 1, players: [playerSubpathUrl], signals: registrySignals }));
    return;
  }
  const rel = sub === "" ? "index.html" : sub.endsWith("/") ? sub + "index.html" : sub;
  const full = resolve(webDir, rel);
  if (!full.startsWith(webDir) || !existsSync(full)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[extname(full)] ?? "application/octet-stream" });
  res.end(readFileSync(full));
});
await new Promise(r => playerServer.listen(0, "127.0.0.1", r));
const playerOrigin = `http://127.0.0.1:${playerServer.address().port}`;
const playerSubpathUrl = `${playerOrigin}/vit-typ/`;

// Independent signaling Worker on DIFFERENT origin (port B), locked to playerOrigin via ALLOWED_ORIGINS
const signalServer = await startSignalServer({ allowedOrigins: playerOrigin });
registrySignals = [deadOrigin, signalServer.origin];

// Create two decks with thin redirect index.html (port C)
const decksDir = join(scratch, "decks");
const redirectHtml = readFileSync("web/redirect.html", "utf8")
  .replace("__VIT_CREDENTIALS__", "same-origin")
  .replace("__VIT_PLAYER_URL__", playerSubpathUrl + "registry.json");
for (const [name, remote] of [["on", true], ["off", false]]) {
  const dir = join(decksDir, name);
  mkdirSync(join(dir, "frames"), { recursive: true });
  writeFileSync(join(dir, "index.html"), redirectHtml);
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(baseManifest(remote)));
  writeFileSync(join(dir, "frames/1.1.svg"), SVG("#112233"));
  writeFileSync(join(dir, "frames/2.1.svg"), SVG("#223344"));
}
const deckServer = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const rel = url.pathname.endsWith("/") ? url.pathname.slice(1) + "index.html" : url.pathname.slice(1);
  const full = resolve(decksDir, rel);
  if (!full.startsWith(decksDir) || !existsSync(full)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[extname(full)] ?? "application/octet-stream", "access-control-allow-origin": "*" });
  res.end(readFileSync(full));
});
await new Promise(r => deckServer.listen(0, "127.0.0.1", r));
const deckBase = `http://127.0.0.1:${deckServer.address().port}/`;

let desktop, phone;
try {
  desktop = await open({ width: 1024, height: 640, port: 9487 });
  phone = await open({ width: 390, height: 844, port: 9488 });

  // 2a. Thin redirect over HTTP preserves #hash and opens deck in subpath online player
  await desktop.goto(deckBase + "on/#2", ".vit-deck[data-ready]");
  const redirected = await desktop.evaluate(`return {
    href: location.href,
    label: vit.label(),
    controller: vit.deck.dataset.controller,
  };`);
  check("thin redirect index.html redirects HTTP deck with #hash to subpath online player",
    redirected.href.startsWith(playerSubpathUrl + "?src=") && redirected.label === "2"
      && redirected.controller === playerSubpathUrl + "remote/",
    JSON.stringify(redirected));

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

  // 2c. Empty registry.json on pure static host -> tries same-origin (404) and falls back cleanly to vit1: QR
  registrySignals = [];
  await desktop.goto(`${playerSubpathUrl}?src=${encodeURIComponent(deckBase + "on/")}`, ".vit-deck[data-ready]");
  await desktop.evaluate(`document.querySelector("[data-act=remote]").click()`);
  let vit1Url = "";
  const fbEnd = Date.now() + 10000;
  while (Date.now() < fbEnd) {
    vit1Url = await desktop.evaluate(`return document.querySelector(".vit-pair .sent pre")?.textContent ?? ""`);
    if (vit1Url) break;
    await new Promise(r => setTimeout(r, 60));
  }
  check("empty registry.json on pure static host degrades silently to vit1: QR",
    vit1Url.startsWith(playerSubpathUrl + "remote/#vit1:offer:") && desktop.errors.length === 0,
    JSON.stringify({ vit1Prefix: vit1Url.slice(0, 60), errors: desktop.errors }));

  // 2d. Online player respects manifest.remote: false
  await desktop.goto(deckBase + "off/", ".vit-deck[data-ready]");
  const noRemote = await desktop.evaluate(`return !document.querySelector("[data-act=remote]") && !vit.pair`);
  check("online player hides remote controls when manifest.remote is false", noRemote);

  // 2e. Thin redirect over file:// redirects to online player home (no ?src=)
  await desktop.goto(pathToFileURL(join(decksDir, "on/index.html")).href, ".vit-local input");
  const fileRedirect = await desktop.evaluate(`return { href: location.href, hasDrop: !!document.querySelector('[aria-label="Drop deck folder"]') }`);
  check("thin redirect index.html over file:// redirects to online player home without ?src=",
    fileRedirect.href === playerSubpathUrl && fileRedirect.hasDrop,
    JSON.stringify(fileRedirect));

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
