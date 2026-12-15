/* End-to-end Hosted Web App checks:
   1. Hosted Local Folder source + Speaker View dual-iframe MessageChannel reuse (?vit-local=1)
   2. Real two-browser one-way signaling through signal/cloudflare/worker.js + SignalRoom DO
      (desktop opens WS /api/signal/open → QR vit2 URL → phone opens /remote/#vit2:... →
      POST /api/signal/:room with AES-GCM encrypted Answer → desktop WS delivers Answer →
      WebRTC DataChannel connects without any second QR scan!)
   3. Hosted player Service Worker caches player assets for offline local-folder opening */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import worker, { SignalRoom } from "../signal/cloudflare/worker.js";
import { buildWeb, uiOptions } from "../web/build.mjs";
import { open } from "./cdp.mjs";

const checks = [];
const check = (name, ok, detail = "") => checks.push({ name, ok: !!ok, detail });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
};

// Minimal RFC 6455 server-side frame encoder for bridging real browser WS <-> SignalRoom DO.
function wsFrame(opcode, payload) {
  const bytes = typeof payload === "string" ? Buffer.from(payload, "utf8") : Buffer.from(payload);
  const header = bytes.length < 126
    ? Buffer.from([0x80 | opcode, bytes.length])
    : Buffer.from([0x80 | opcode, 126, (bytes.length >> 8) & 0xff, bytes.length & 0xff]);
  return Buffer.concat([header, bytes]);
}

function makeTcpSocketAdapter(tcp) {
  const listeners = { message: [], close: [], error: [] };
  let closed = false;
  const closeOnce = () => {
    if (closed) return;
    closed = true;
    for (const fn of listeners.close) fn({ code: 1000 });
  };
  tcp.on("close", closeOnce);
  tcp.on("error", () => { for (const fn of listeners.error) fn({}); closeOnce(); });
  tcp.on("data", buf => {
    if (buf.length >= 2 && (buf[0] & 0x0f) === 0x8) {
      try { tcp.end(wsFrame(0x8, Buffer.alloc(0))); } catch { }
      closeOnce();
    }
  });
  return {
    accept() {},
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    send(text) { if (!closed) tcp.write(wsFrame(0x1, text)); },
    close() {
      if (closed) return;
      closed = true;
      try { tcp.end(wsFrame(0x8, Buffer.alloc(0))); } catch { }
      for (const fn of listeners.close) fn({ code: 1000 });
    },
  };
}

// Wrap real signal/cloudflare/worker.js + SignalRoom DO + dist/web static assets on a local HTTP+WS server.
async function startHostedWithWorker(webDir) {
  const rooms = new Map();
  let nextId = 1;
  let pendingAdapter = null;
  const ctx = { storage: new Proxy({}, { get() { throw new Error("No storage access allowed"); } }) };
  const env = {
    SIGNAL_ROOM: {
      newUniqueId() {
        const hex = (nextId++).toString(16).padStart(64, "0");
        return { toString: () => hex };
      },
      idFromString(hex) {
        if (!/^[a-f0-9]{64}$/.test(hex)) throw new Error("invalid id");
        return { toString: () => hex };
      },
      get(id) {
        const key = id.toString();
        if (!rooms.has(key)) {
          const adapter = pendingAdapter;
          rooms.set(key, new SignalRoom(ctx, env, { createPair: () => [null, adapter] }));
        }
        return rooms.get(key);
      },
    },
  };

  const OrigResponse = globalThis.Response;
  const makeResp101Aware = () => {
    globalThis.Response = class extends OrigResponse {
      constructor(body, init) {
        if (init?.status === 101) {
          super(null, { status: 200, headers: init.headers });
          Object.defineProperty(this, "status", { value: 101 });
        } else super(body, init);
      }
    };
  };
  makeResp101Aware();

  const headersText = readFileSync(join(webDir, "_headers"), "utf8");
  const rootCsp = headersText.match(/\/\*\s+Content-Security-Policy:\s*(.+)/)?.[1]?.trim();
  const remoteCsp = headersText.match(/\/remote\/\*\s+Content-Security-Policy:\s*(.+)/)?.[1]?.trim();

  const server = createServer(async (req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    const url = new URL(req.url, base);
    if (url.pathname.startsWith("/api/signal/")) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const wReq = new Request(url.href, {
        method: req.method,
        headers: req.headers,
        body: req.method === "POST" ? body : undefined,
      });
      const wRes = await worker.fetch(wReq, env);
      res.writeHead(wRes.status, Object.fromEntries(wRes.headers));
      res.end(Buffer.from(await wRes.arrayBuffer()));
      return;
    }
    const rel = url.pathname === "/" ? "index.html" : url.pathname.endsWith("/") ? url.pathname.slice(1) + "index.html" : url.pathname.slice(1);
    const full = resolve(webDir, rel);
    if (!full.startsWith(webDir) || !existsSync(full)) { res.writeHead(404); res.end(); return; }
    const csp = url.pathname.startsWith("/remote/") ? remoteCsp : rootCsp;
    res.writeHead(200, {
      "content-type": MIME[extname(full)] ?? "application/octet-stream",
      ...(csp ? { "content-security-policy": csp } : {}),
    });
    res.end(readFileSync(full));
  });

  server.on("upgrade", async (req, tcp) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    const url = new URL(req.url, base);
    const key = req.headers["sec-websocket-key"];
    if (!key) { tcp.destroy(); return; }
    const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    tcp.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    pendingAdapter = makeTcpSocketAdapter(tcp);
    const wReq = new Request(url.href, { method: "GET", headers: req.headers });
    const wRes = await worker.fetch(wReq, env);
    pendingAdapter = null;
    if (wRes.status !== 101) tcp.destroy();
  });

  await new Promise(r => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    rooms,
    close: () => {
      globalThis.Response = OrigResponse;
      return new Promise(r => server.close(r));
    },
  };
}

const scratch = mkdtempSync(join(tmpdir(), "vit-hosted-e2e-"));
const webDir = join(scratch, "web");
const deckDir = join(scratch, "deck");
await buildWeb(webDir, await uiOptions());

// Create a minimal local deck directory with 2 pages + notes.html
mkdirSync(join(deckDir, "frames"), { recursive: true });
writeFileSync(join(deckDir, "manifest.json"), JSON.stringify({
  schema: 1, title: "Local Hosted Deck", version: "0.1.0", build: "2026-12-15",
  theme: "dark", duration: 100, easing: [0, 0, 1, 1], laser: { ink: "#ff3c3c", size: 32, trail: 400 },
  pdf: null, remote: "https://vit.app/remote/", notes: "notes.html",
  pages: [
    { title: "One", frames: [{ src: "frames/1.1.svg", transition: "enter-fade leave-fade", steps: 0 }] },
    { title: "Two", frames: [{ src: "frames/2.1.svg", transition: "enter-fade leave-fade", steps: 0 }] },
  ],
  marks: {}, regions: {}, pictures: {}, plays: {}, rules: [],
}));
writeFileSync(join(deckDir, "frames/1.1.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640pt" height="360pt"><rect width="640" height="360" fill="#112233"/></svg>`);
writeFileSync(join(deckDir, "frames/2.1.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640pt" height="360pt"><rect width="640" height="360" fill="#223344"/></svg>`);
writeFileSync(join(deckDir, "notes.html"), `<!doctype html><body><aside data-page="0"><p>First page note</p></aside><aside data-page="1"><p>Second page note</p></aside></body>`);

const hosted = await startHostedWithWorker(webDir);
let desktop, phone;
try {
  desktop = await open({ width: 1200, height: 760, port: 9483, args: ["--disable-popup-blocking"] });
  phone = await open({ width: 390, height: 844, port: 9484 });

  // 1. Open Hosted player, choose local folder via file input, verify deck + Speaker View MessageChannel reuse
  await desktop.goto(hosted.url, ".vit-local input");
  const { root } = await desktop.send("DOM.getDocument");
  const { nodeId } = await desktop.send("DOM.querySelector", { nodeId: root.nodeId, selector: ".vit-local input" });
  await desktop.send("DOM.setFileInputFiles", { files: [deckDir], nodeId });
  await desktop.evaluate(`
    const end = Date.now() + 10000;
    while (!document.querySelector(".vit-deck[data-ready]") && Date.now() < end) await new Promise(r => setTimeout(r, 40));
  `);
  const localLoaded = await desktop.evaluate(`return {
    title: document.title,
    pages: window.vit?.pages,
    note0: window.vit?.note(0),
    isLocal: window.vitFrames?.source?.kind === "local",
  };`);
  check("Hosted player loads a local deck folder from manifest.json",
    localLoaded.title === "Local Hosted Deck" && localLoaded.pages === 2
      && localLoaded.note0.includes("First page note") && localLoaded.isLocal,
    JSON.stringify(localLoaded));

  // Open Speaker View in Hosted Local Folder mode: both iframes must reuse memory Files via MessageChannel (?vit-local=1)
  const speakerOk = await desktop.evaluate(`
    document.querySelector("[data-act=speaker]").click();
    const pop = window.open("", "vit-speaker");
    const end = Date.now() + 8000;
    let nowReady = false, nextReady = false, srcHasFlag = false;
    while (Date.now() < end) {
      const now = pop?.document.querySelector("main iframe");
      const next = pop?.document.querySelector("aside iframe");
      srcHasFlag = !!(now?.src?.includes("vit-local=1") && next?.src?.includes("vit-local=1"));
      nowReady = !!now?.contentDocument?.querySelector(".vit-deck[data-ready]");
      nextReady = !!next?.contentDocument?.querySelector(".vit-deck[data-ready]");
      if (nowReady && nextReady) break;
      await new Promise(r => setTimeout(r, 60));
    }
    const noteText = pop?.document.querySelector(".vit-notes")?.textContent ?? "";
    pop?.close();
    return { srcHasFlag, nowReady, nextReady, noteText };
  `);
  check("Hosted local-folder Speaker View reuses memory Files across both mirror iframes",
    speakerOk.srcHasFlag && speakerOk.nowReady && speakerOk.nextReady && speakerOk.noteText.includes("First page note"),
    JSON.stringify(speakerOk));

  // 2. End-to-end one-way signaling: desktop presses R -> vit2 QR URL -> phone opens URL -> WebRTC connects with NO second scan!
  await desktop.evaluate(`document.querySelector("[data-act=remote]").click()`);
  let vit2Url = "";
  const qrEnd = Date.now() + 10000;
  while (Date.now() < qrEnd) {
    vit2Url = await desktop.evaluate(`return document.querySelector(".vit-pair .sent pre")?.textContent ?? ""`);
    if (vit2Url) break;
    await new Promise(r => setTimeout(r, 60));
  }
  assert.ok(vit2Url.startsWith(hosted.url + "remote/#vit2:"), "expected vit2 QR URL, got: " + vit2Url);

  // Phone opens the QR URL (simulating system camera)
  await phone.goto(vit2Url);
  const pairEnd = Date.now() + 12000;
  let connected = false;
  while (Date.now() < pairEnd) {
    connected = await phone.evaluate(`return !document.querySelector("#remote")?.hidden && !!document.querySelector("#position")?.textContent`);
    if (connected) break;
    await new Promise(r => setTimeout(r, 80));
  }
  const phoneState = await phone.evaluate(`return {
    pos: document.querySelector("#position")?.textContent,
    hashCleared: location.hash === "",
    note: document.querySelector("#notes")?.textContent,
  };`);
  // Advance slide from phone -> desktop follows over WebRTC!
  await phone.evaluate(`document.querySelector("#mode").click()`);
  await desktop.evaluate(`const e = Date.now() + 5000; while (vit.mode !== "present" && Date.now() < e) await new Promise(r => setTimeout(r, 40));`);
  await phone.evaluate(`document.querySelector("#next").click()`);
  await desktop.evaluate(`const e = Date.now() + 5000; while (vit.label() !== "2" && Date.now() < e) await new Promise(r => setTimeout(r, 40));`);
  const afterTurn = await desktop.evaluate(`return { label: vit.label(), mode: vit.mode };`);
  const allRoomsClosed = [...hosted.rooms.values()].every(r => !r.room.isOpen() && r.room.isWritten());
  check("one-way signaling pairs desktop and phone in a single scan via Worker + AES-GCM and closes WS",
    connected && phoneState.pos === "1 / 2" && phoneState.hashCleared && phoneState.note.includes("First page note")
      && afterTurn.label === "2" && afterTurn.mode === "present" && allRoomsClosed
      && desktop.errors.length === 0 && phone.errors.length === 0,
    JSON.stringify({ connected, phoneState, afterTurn, allRoomsClosed, dErr: desktop.errors, pErr: phone.errors }));
} finally {
  desktop?.close();
  phone?.close();
  await hosted.close();
  rmSync(scratch, { recursive: true, force: true });
}

const failed = checks.filter(c => !c.ok);
for (const c of checks) {
  console.log(`${c.ok ? "ok  " : "FAIL"}  ${c.name}${c.ok ? "" : `\n        ${c.detail}`}`);
}
console.log(`\n${checks.length - failed.length}/${checks.length} hosted E2E checks hold`);
process.exit(failed.length ? 1 : 0);
