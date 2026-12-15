// Pure in-memory one-way signaling room (SQLite-backed Durable Object on
// Cloudflare Free Tier — zero storage writes, zero disk I/O).
// Enforces 60s TTL, single-write lock, constant-time token check, and an
// 8 KiB hard cap on encrypted Answer payloads.

export const ROOM_TTL_MS = 60_000;
export const MAX_BODY_BYTES = 8192;

const B64URL = /^[A-Za-z0-9_-]+$/;
const NO_STORE = { "cache-control": "no-store" };

const toB64Url = bytes =>
  btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const ab = enc.encode(a), bb = enc.encode(b);
  if (ab.byteLength !== bb.byteLength) return false;
  if (typeof crypto?.subtle?.timingSafeEqual === "function") {
    return crypto.subtle.timingSafeEqual(ab, bb);
  }
  let diff = 0;
  for (let i = 0; i < ab.byteLength; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

async function readBoundedText(request, limit) {
  const lengthHeader = request.headers.get("content-length");
  if (lengthHeader != null) {
    const declared = Number(lengthHeader);
    if (!Number.isFinite(declared) || declared < 0 || declared > limit) return null;
  }
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => { });
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(out);
}

export class SignalRoom {
  constructor(ctx, env, options = {}) {
    this.ctx = ctx;
    this.env = env;
    this.ttlMs = options.ttlMs ?? ROOM_TTL_MS;
    this.createPair = options.createPair ?? (() => Object.values(new WebSocketPair()));
    this.hostSocket = null;
    this.token = null;
    this.written = false;
    this.expiresAt = 0;
    this.timer = null;
  }

  teardown(code = 1000, reason = "closed") {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const socket = this.hostSocket;
    this.hostSocket = null;
    if (socket) {
      try { socket.close(code, reason); } catch { }
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname.startsWith("/open/")) {
      return this.handleOpen(request, url.pathname.slice("/open/".length));
    }
    if (request.method === "POST" && url.pathname === "/answer") {
      return this.handleAnswer(request);
    }
    return new Response("Not found", { status: 404, headers: NO_STORE });
  }

  handleOpen(request, roomId) {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426, headers: NO_STORE });
    }
    if (this.expiresAt > 0) {
      return new Response("Room already initialized", { status: 409, headers: NO_STORE });
    }
    const [client, server] = this.createPair();
    server.accept();
    this.hostSocket = server;
    this.token = toB64Url(crypto.getRandomValues(new Uint8Array(16)));
    this.expiresAt = Date.now() + this.ttlMs;
    this.timer = setTimeout(() => this.teardown(1000, "expired"), this.ttlMs);
    server.addEventListener("close", () => this.teardown());
    server.addEventListener("error", () => this.teardown());
    server.send(JSON.stringify({ room: roomId, token: this.token }));
    return new Response(null, { status: 101, webSocket: client, headers: NO_STORE });
  }

  async handleAnswer(request) {
    if (!this.hostSocket || Date.now() > this.expiresAt) {
      this.teardown(1000, "expired");
      return new Response("Room expired", { status: 410, headers: NO_STORE });
    }
    if (this.written) {
      return new Response("Answer already submitted", { status: 409, headers: NO_STORE });
    }
    const token = request.headers.get("x-vit-token") ?? "";
    if (!constantTimeEqual(token, this.token)) {
      return new Response("Forbidden", { status: 403, headers: NO_STORE });
    }
    const raw = await readBoundedText(request, MAX_BODY_BYTES);
    if (raw === null) {
      return new Response("Payload too large", { status: 413, headers: NO_STORE });
    }
    let payload;
    try { payload = JSON.parse(raw); } catch {
      return new Response("Invalid JSON", { status: 400, headers: NO_STORE });
    }
    if (typeof payload?.iv !== "string" || typeof payload?.ct !== "string"
        || payload.iv.length !== 16 || payload.ct.length < 16 || payload.ct.length > 8000
        || !B64URL.test(payload.iv) || !B64URL.test(payload.ct)) {
      return new Response("Invalid encrypted payload", { status: 400, headers: NO_STORE });
    }
    this.written = true;
    const delivered = JSON.stringify({ iv: payload.iv, ct: payload.ct });
    try {
      this.hostSocket.send(delivered);
    } catch {
      this.teardown();
      return new Response("Host disconnected", { status: 410, headers: NO_STORE });
    }
    this.teardown(1000, "delivered");
    return new Response(null, { status: 204, headers: NO_STORE });
  }
}
