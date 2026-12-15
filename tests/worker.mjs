/* Verification for the domain-agnostic Cloudflare Worker + SignalRoom DO,
   AES-GCM signaling crypto, Hosted Web App (?src=, CSP, SVG/notes/CSS
   sanitization), Local Folder + Speaker View iframe sharing, and static-host
   silent fallback to offline QR. */
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import worker, { SignalRoom } from "../signal/cloudflare/worker.js";
import { buildWeb, uiOptions } from "../web/build.mjs";
import { buildRuleCss, buildTokensCss, laserUrl } from "../web/transitions.js";
import { frameForHash } from "../web/source.js";
import { encryptAnswer, decryptAnswer, fromB64Url, parseVit2, buildVit2Url } from "../web/remote/signal.js";
import { open } from "./cdp.mjs";

const checks = [];
const check = (name, ok, detail = "") => checks.push({ name, ok: !!ok, detail });

/* ── 1. Worker + SignalRoom Durable Object unit tests ───────────────── */
function makeMockSocketPair() {
  const mk = () => {
    const listeners = { message: [], close: [], error: [] };
    return {
      accepted: false, closed: false, closeCode: null, closeReason: "", sent: [],
      peer: null,
      accept() { this.accepted = true; },
      addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
      send(data) {
        if (this.closed) throw new Error("socket closed");
        this.sent.push(data);
        if (this.peer && !this.peer.closed) {
          for (const fn of this.peer._listeners.message) fn({ data });
        }
      },
      close(code = 1000, reason = "") {
        if (this.closed) return;
        this.closed = true;
        this.closeCode = code;
        this.closeReason = reason;
        for (const fn of listeners.close) fn({ code, reason });
        if (this.peer && !this.peer.closed) this.peer.close(code, reason);
      },
      _listeners: listeners,
    };
  };
  const client = mk(), server = mk();
  client.peer = server;
  server.peer = client;
  return [client, server];
}

function makeEnv({ ttlMs = 60_000, openLimit = 20, postLimit = 30 } = {}) {
  const rooms = new Map();
  let nextId = 1, doWakes = 0;
  let openCount = 0, postCount = 0;
  const ctx = { storage: new Proxy({}, { get() { throw new Error("SignalRoom must not touch storage"); } }) };
  const env = {
    SIGNAL_OPEN_LIMIT: { limit: async () => ({ success: ++openCount <= openLimit }) },
    SIGNAL_POST_LIMIT: { limit: async () => ({ success: ++postCount <= postLimit }) },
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
          doWakes++;
          rooms.set(key, new SignalRoom(ctx, env, { ttlMs, createPair: makeMockSocketPair }));
        }
        return rooms.get(key);
      },
    },
    ASSETS: { fetch: async () => new Response("asset-ok", { status: 200 }) },
  };
  return { env, rooms, wakes: () => doWakes };
}

// Node's Response forbids status 101; patch SignalRoom response check with a thin wrapper.
const OrigResponse = globalThis.Response;
globalThis.Response = class extends OrigResponse {
  constructor(body, init) {
    if (init?.status === 101) {
      super(null, { status: 200, headers: init.headers });
      Object.defineProperty(this, "status", { value: 101 });
      this.webSocket = init.webSocket;
    } else {
      super(body, init);
    }
  }
};

try {
  // 1a. Strict same-origin check on both WS open and POST
  {
    const { env, wakes } = makeEnv();
    const crossWs = await worker.fetch(new Request("https://vit.test/api/signal/open", {
      headers: { upgrade: "websocket", origin: "https://evil.test" },
    }), env);
    const nullWs = await worker.fetch(new Request("https://vit.test/api/signal/open", {
      headers: { upgrade: "websocket", origin: "null" },
    }), env);
    const missingOrigin = await worker.fetch(new Request("https://vit.test/api/signal/open", {
      headers: { upgrade: "websocket" },
    }), env);
    const crossPost = await worker.fetch(new Request("https://vit.test/api/signal/" + "a".repeat(64), {
      method: "POST",
      headers: { origin: "https://evil.test", "x-vit-token": "a".repeat(22) },
      body: "{}",
    }), env);
    check("Worker rejects cross-origin, null-origin, and missing-origin on WS & POST without waking DO",
      crossWs.status === 403 && nullWs.status === 403 && missingOrigin.status === 403
        && crossPost.status === 403 && wakes() === 0,
      `statuses=${[crossWs.status, nullWs.status, missingOrigin.status, crossPost.status]} wakes=${wakes()}`);
  }

  // 1b. Malformed room ID never wakes a DO
  {
    const { env, wakes } = makeEnv();
    const badRoom = await worker.fetch(new Request("https://vit.test/api/signal/not-a-valid-room", {
      method: "POST",
      headers: { origin: "https://vit.test", "x-vit-token": "a".repeat(22) },
      body: "{}",
    }), env);
    check("malformed room ID is rejected before touching Durable Objects",
      badRoom.status === 404 && wakes() === 0, `status=${badRoom.status} wakes=${wakes()}`);
  }

  // 1c. Full AES-GCM-128 E2EE round-trip + single-write lock + zero storage I/O
  {
    const { env } = makeEnv();
    const openRes = await worker.fetch(new Request("https://any-domain.example/api/signal/open", {
      headers: { upgrade: "websocket", origin: "https://any-domain.example" },
    }), env);
    const ready = JSON.parse(openRes.webSocket.peer.sent[0]);
    const keyBytes = crypto.getRandomValues(new Uint8Array(16));
    const keyB64 = Buffer.from(keyBytes).toString("base64url");
    const sampleOffer = "vit1:offer:0123456789abcdef:eJzLSM3JyQcAA7MBjg";
    const vit2Url = buildVit2Url("https://any-domain.example/remote/", { ...ready, keyB64 }, sampleOffer);
    const parsed = parseVit2(vit2Url);

    // Pairing URL origin & strict 64-hex room ID checks
    let badProto = false, badPort = false;
    try { buildVit2Url("ftp://localhost/remote/", { ...ready, keyB64 }, sampleOffer, "http://localhost:8080"); } catch { badProto = true; }
    try { buildVit2Url("http://localhost:9999/remote/", { ...ready, keyB64 }, sampleOffer, "http://localhost:8080"); } catch { badPort = true; }
    const sameLocal = buildVit2Url("http://localhost:8080/remote/", { ...ready, keyB64 }, sampleOffer, "http://localhost:8080");
    const shortRoom = parseVit2(`vit2:${"a".repeat(16)}:${ready.token}:${keyB64}:${sampleOffer}`);
    check("pairing URL rejects bad scheme/cross-port localhost and short room IDs",
      badProto && badPort && !!sameLocal && shortRoom === null,
      `badProto=${badProto} badPort=${badPort} sameLocal=${!!sameLocal} shortRoom=${shortRoom}`);

    // Zero duration preserved, white laser ink preserves center stop, #page.pos resolves frame
    const zeroCss = buildTokensCss({ duration: 0, laser: { size: 17, trail: 0 } });
    const whiteDot = laserUrl("#ffffff", 32);
    const hashManifest = { pages: [{ frames: [{ steps: 1 }, { steps: 0 }] }, { frames: [{ steps: 0 }, { steps: 1 }] }] };
    check("duration 0, rounded laser-hot, white laser URL, and #page.pos hash hold",
      zeroCss.includes("--vit-duration:0ms;") && zeroCss.includes("--vit-laser-hot:9;")
      && zeroCss.includes("--vit-laser-trail:0ms;") && whiteDot.includes("%23ffffff")
      && frameForHash(hashManifest, "#2.2") === 3 && frameForHash(hashManifest, "#1.2") === 0,
      zeroCss.slice(0, 120));

    const sampleAnswer = "vit1:answer:0123456789abcdef:eJzLSM3JyQcAA7MBjg";
    const encrypted = await encryptAnswer(parsed.keyB64, parsed.room, sampleAnswer);

    // Wrong token rejected
    const badTok = await worker.fetch(new Request(`https://any-domain.example/api/signal/${ready.room}`, {
      method: "POST",
      headers: { origin: "https://any-domain.example", "x-vit-token": "B".repeat(22), "content-type": "application/json" },
      body: JSON.stringify(encrypted),
    }), env);

    // Oversized body (>8 KiB) rejected
    const bigBody = await worker.fetch(new Request(`https://any-domain.example/api/signal/${ready.room}`, {
      method: "POST",
      headers: { origin: "https://any-domain.example", "x-vit-token": ready.token, "content-type": "application/json" },
      body: JSON.stringify({ iv: encrypted.iv, ct: "A".repeat(9000) }),
    }), env);

    // Valid encrypted Answer delivered to desktop WS and room closes immediately
    const okPost = await worker.fetch(new Request(`https://any-domain.example/api/signal/${ready.room}`, {
      method: "POST",
      headers: { origin: "https://any-domain.example", "x-vit-token": ready.token, "content-type": "application/json" },
      body: JSON.stringify(encrypted),
    }), env);
    const delivered = JSON.parse(openRes.webSocket.peer.sent[1]);
    const decrypted = await decryptAnswer(fromB64Url(keyB64), ready.room, delivered);

    // Second POST hits single-write/closed lock
    const replay = await worker.fetch(new Request(`https://any-domain.example/api/signal/${ready.room}`, {
      method: "POST",
      headers: { origin: "https://any-domain.example", "x-vit-token": ready.token, "content-type": "application/json" },
      body: JSON.stringify(encrypted),
    }), env);

    // Tampered room AAD fails AES-GCM verification
    let aadFailed = false;
    try { await decryptAnswer(fromB64Url(keyB64), "f".repeat(64), delivered); } catch { aadFailed = true; }

    check("AES-GCM E2EE round-trip works domain-agnostically with token auth, size cap, AAD, and single-write lock",
      openRes.status === 101 && parsed?.offer === sampleOffer && badTok.status === 403
        && bigBody.status === 413 && okPost.status === 204 && decrypted === sampleAnswer
        && openRes.webSocket.closed && (replay.status === 409 || replay.status === 410) && aadFailed,
      JSON.stringify({ open: openRes.status, badTok: badTok.status, big: bigBody.status, ok: okPost.status, replay: replay.status, aadFailed }));
  }

  // 1d. Room TTL expiration & edge IP rate limit
  {
    const { env } = makeEnv({ ttlMs: 40, openLimit: 1 });
    const res1 = await worker.fetch(new Request("https://vit.test/api/signal/open", {
      headers: { upgrade: "websocket", origin: "https://vit.test", "cf-connecting-ip": "203.0.113.9" },
    }), env);
    const limited = await worker.fetch(new Request("https://vit.test/api/signal/open", {
      headers: { upgrade: "websocket", origin: "https://vit.test", "cf-connecting-ip": "203.0.113.9" },
    }), env);
    const ready = JSON.parse(res1.webSocket.peer.sent[0]);
    await new Promise(r => setTimeout(r, 80));
    const afterTtl = await worker.fetch(new Request(`https://vit.test/api/signal/${ready.room}`, {
      method: "POST",
      headers: { origin: "https://vit.test", "x-vit-token": ready.token, "content-type": "application/json" },
      body: JSON.stringify({ iv: "A".repeat(16), ct: "B".repeat(32) }),
    }), env);
    check("edge IP rate limiting returns 429 and expired rooms close with 410",
      res1.status === 101 && limited.status === 429 && res1.webSocket.closed && afterTtl.status === 410,
      `open=${res1.status} limited=${limited.status} closed=${res1.webSocket.closed} afterTtl=${afterTtl.status}`);
  }

  // 1e. Structured CSS generator rejects injection attempts
  {
    const badCss = buildRuleCss(null, {
      duration: "300ms; } body { background: url(https://evil.test/steal) }",
      background: "url(https://evil.test/x)",
      zoom: "2",
    });
    const tokens = buildTokensCss({ duration: 500, easing: [0, 0, 1, 1], laser: { ink: "red; } body{", size: 24, trail: 100 } });
    check("structured transition CSS rejects malicious values while keeping safe knobs",
      !badCss.includes("evil.test") && !badCss.includes("url(") && badCss.includes("--vit-zoom: 2;")
        && !tokens.includes("red;") && tokens.includes("--vit-laser-ink:#ff3c3c;"),
      badCss + " | " + tokens);
  }
} finally {
  globalThis.Response = OrigResponse;
}

/* ── 2. Hosted Web App E2E: ?src= XSS defense + CSP + static fallback ─ */
const scratch = mkdtempSync(join(tmpdir(), "vit-hosted-test-"));
const webOut = join(scratch, "web");
const evilDeck = join(scratch, "evil");
await buildWeb(webOut, await uiOptions());

// Serve dist/web applying the real CSP header from dist/web/_headers
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json", ".webmanifest": "application/manifest+json" };
const cspLine = readFileSync(join(webOut, "_headers"), "utf8").match(/Content-Security-Policy:\s*(.+)/)?.[1]?.trim();
const hostedServer = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const rel = url.pathname === "/" ? "index.html" : url.pathname.endsWith("/") ? url.pathname.slice(1) + "index.html" : url.pathname.slice(1);
  const full = resolve(webOut, rel);
  if (!full.startsWith(webOut) || !existsSync(full)) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  res.writeHead(200, {
    "content-type": MIME[extname(full)] ?? "application/octet-stream",
    ...(cspLine ? { "content-security-policy": cspLine } : {}),
  });
  res.end(readFileSync(full));
});
await new Promise(r => hostedServer.listen(0, "127.0.0.1", r));
const hostedUrl = `http://127.0.0.1:${hostedServer.address().port}/`;

// Build a hostile external deck (served on a DIFFERENT origin port with CORS *)
const evilFrames = join(evilDeck, "frames");
rmSync(evilDeck, { recursive: true, force: true });
await import("node:fs").then(fs => fs.mkdirSync(evilFrames, { recursive: true }));
writeFileSync(join(evilDeck, "manifest.json"), JSON.stringify({
  schema: 1, title: "Hostile <script>window.__xss=1</script>", version: "0.1.0", build: "2026-12-15",
  theme: "dark", duration: 100, easing: [0, 0, 1, 1], laser: { ink: "#ff3c3c", size: 32, trail: 400 },
  pdf: null, remote: "https://vit.app/remote/", notes: "notes.html",
  pages: [{ title: "Slide 1", frames: [{ src: "frames/1.1.svg", transition: "enter-fade leave-fade", steps: 0 }] }],
  marks: {}, regions: {}, pictures: {}, plays: {},
  rules: [{ role: null, settings: { background: "url(https://evil.test/leak)", duration: "200ms" } }],
}));
writeFileSync(join(evilFrames, "1.1.svg"),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640pt" height="360pt">` +
  `<script>window.__svgScript=1</script>` +
  `<foreignObject><iframe src="javascript:parent.__fo=1"></iframe></foreignObject>` +
  `<a href="javascript:window.__jsHref=1"><rect width="640" height="360" fill="#123456" onload="window.__onload=1" onclick="window.__onclick=1"/></a>` +
  `</svg>`);
writeFileSync(join(evilDeck, "notes.html"),
  `<!doctype html><head><style>` +
  `@import url("https://evil.test/a.css");` +
  `body{background:url("https://evil.test/b.png");color:rgb(255,0,0)!important}` +
  `:root{--vit-duration:99999ms}` +
  `.vit-bar{display:none!important}` +
  `p{position:fixed;background-image:\\75 rl(https://evil.test/c.png)}` +
  `&{height:9999px}` +
  `mfrac{padding-inline:0;margin-inline:0.1em}` +
  `mtd{math-style:compact;math-depth:auto-add}` +
  `</style></head><body><aside data-page="0"><p>Safe note</p><style>body{opacity:0}</style><script>window.__noteScript=1</script><img src="x" onerror="window.__noteImg=1"><a href="javascript:window.__noteJs=1">bad</a></aside></body>`);

const deckServer = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const full = resolve(evilDeck, url.pathname.slice(1));
  if (!full.startsWith(evilDeck) || !existsSync(full)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, {
    "content-type": MIME[extname(full)] ?? "application/octet-stream",
    "access-control-allow-origin": "*",
  });
  res.end(readFileSync(full));
});
await new Promise(r => deckServer.listen(0, "127.0.0.1", r));
const evilBase = `http://127.0.0.1:${deckServer.address().port}/`;

let page;
try {
  page = await open({ width: 1024, height: 640, port: 9481 });
  // 2a. Hosted empty state renders drag-and-drop & URL form cleanly under strict CSP
  await page.goto(hostedUrl, ".vit-local input");
  const emptyState = await page.evaluate(`return {
    hasDrop: !!document.querySelector('[aria-label="Drop deck folder"]'),
    hasUrl: !!document.querySelector('input[type=url]'),
  };`);
  check("Hosted empty state renders folder dropzone and URL input under strict CSP",
    emptyState.hasDrop && emptyState.hasUrl && page.errors.length === 0,
    JSON.stringify({ ...emptyState, errors: page.errors }));

  // 2b. Load hostile cross-origin deck via ?src= and verify sanitizer + CSP + static-host QR fallback
  await page.goto(`${hostedUrl}?src=${encodeURIComponent(evilBase)}`, ".vit-deck[data-ready]");
  const audit = await page.evaluate(`
    const pageEl = document.querySelector(".vit-page");
    const noteHtml = window.vit.note(0);
    const styleText = document.getElementById("vit-style")?.textContent ?? "";
    const link = pageEl.querySelector("a");
    return {
      xss: !!(window.__xss || window.__svgScript || window.__fo || window.__onload || window.__noteScript || window.__noteImg),
      hasSvgScript: !!pageEl.querySelector("script, foreignObject, iframe"),
      hasOnAttr: [...pageEl.querySelectorAll("*")].some(el => [...el.attributes].some(a => a.name.toLowerCase().startsWith("on"))),
      hasJsHref: !!link?.getAttribute("href"),
      noteHasSafe: noteHtml.includes("Safe note"),
      noteHasEvil: /<script|<style|onerror|javascript:/i.test(noteHtml),
      styleHasEvil: /evil\.test|@import|--vit-duration:99999ms|position:fixed|opacity:0|height:9999px/.test(styleText),
      styleHasMath: styleText.includes(":where(.vit-notes){") && styleText.includes("mfrac{") && styleText.includes("math-style:compact"),
      bodyUntouched: getComputedStyle(document.body).color !== "rgb(255, 0, 0)",
      controllerOrigin: new URL(vit.deck.dataset.controller).origin === location.origin,
    };
  `);
  check("Hosted ?src= blocks SVG/notes/CSS injection and binds controller to same origin",
    !audit.xss && !audit.hasSvgScript && !audit.hasOnAttr && !audit.hasJsHref
      && audit.noteHasSafe && !audit.noteHasEvil && !audit.styleHasEvil
      && audit.styleHasMath && audit.bodyUntouched && audit.controllerOrigin,
    JSON.stringify(audit));

  // 2c. On pure static host (no Worker -> /api/signal/open returns 404), pressing R silently falls back to offline vit1 QR
  await page.evaluate(`document.querySelector("[data-act=remote]").click()`);
  const fallbackEnd = Date.now() + 10000;
  let qrCode = "";
  while (Date.now() < fallbackEnd) {
    qrCode = await page.evaluate(`return document.querySelector(".vit-pair .sent pre")?.textContent ?? ""`);
    if (qrCode) break;
    await new Promise(r => setTimeout(r, 80));
  }
  check("pure static deployment silently degrades one-way signaling to offline vit1 QR",
    qrCode.startsWith(hostedUrl + "remote/#vit1:offer:") && page.errors.length === 0,
    `qr=${qrCode.slice(0, 60)} errors=${page.errors.join("; ")}`);
} finally {
  page?.close();
  hostedServer.close();
  deckServer.close();
  rmSync(scratch, { recursive: true, force: true });
}

const failed = checks.filter(c => !c.ok);
for (const c of checks) {
  console.log(`${c.ok ? "ok  " : "FAIL"}  ${c.name}${c.ok ? "" : `\n        ${c.detail}`}`);
}
console.log(`\n${checks.length - failed.length}/${checks.length} worker & hosted checks hold`);
process.exit(failed.length ? 1 : 0);
