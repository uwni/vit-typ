/* Shared test harness for Cloudflare Worker + SignalRoom Durable Object +
   RFC 6455 browser WebSocket bridging used across worker, hosted, and registry tests. */
import { createHash, X509Certificate } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:https";
import worker, { SignalRoom } from "../signal/cloudflare/worker.js";

export const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
};

// Node's Response forbids status 101; patch temporarily for SignalRoom tests.
export function patchResponse101() {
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
  return () => { globalThis.Response = OrigResponse; };
}

export function makeMockSocketPair() {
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

export function makeWorkerEnv({ ttlMs = 60_000, openLimit = 5, postLimit = 10, allowedOrigins, createPair } = {}) {
  const rooms = new Map();
  let nextId = 1, doWakes = 0;
  const limiter = maximum => {
    const counts = new Map();
    return { async limit({ key }) {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return { success: count <= maximum };
    } };
  };
  const ctx = { storage: new Proxy({}, { get() { throw new Error("SignalRoom must not touch storage"); } }) };
  const env = {
    ...(allowedOrigins !== undefined ? { ALLOWED_ORIGINS: allowedOrigins } : {}),
    SIGNAL_OPEN_LIMIT: limiter(openLimit),
    SIGNAL_POST_LIMIT: limiter(postLimit),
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
          rooms.set(key, new SignalRoom(ctx, env, { ttlMs, createPair: createPair ?? makeMockSocketPair }));
        }
        return rooms.get(key);
      },
    },
    ASSETS: { fetch: async () => new Response("asset-ok", { status: 200 }) },
  };
  return { env, rooms, wakes: () => doWakes };
}

function wsFrame(opcode, payload) {
  const bytes = typeof payload === "string" ? Buffer.from(payload, "utf8") : Buffer.from(payload);
  const header = bytes.length < 126
    ? Buffer.from([0x80 | opcode, bytes.length])
    : Buffer.from([0x80 | opcode, 126, (bytes.length >> 8) & 0xff, bytes.length & 0xff]);
  return Buffer.concat([header, bytes]);
}

export function makeTcpSocketAdapter(tcp) {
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

// Trust only this run's ephemeral loopback certificate in the two test profiles.
export function loopbackTLS(dir) {
  const path = join(dir, "key.pem");
  const cert = execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes",
    "-keyout", path, "-subj", "/CN=localhost", "-days", "1"], { stdio: ["ignore", "pipe", "pipe"] });
  const spki = new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" });
  const pin = createHash("sha256").update(spki).digest("base64");
  return { tls: { key: readFileSync(path), cert }, trust: "--ignore-certificate-errors-spki-list=" + pin };
}

export async function startSignalServer({ allowedOrigins, tls }) {
  let pendingAdapter = null;
  const { env, rooms, wakes } = makeWorkerEnv({
    allowedOrigins,
    openLimit: 1000,
    postLimit: 1000,
    createPair: () => [null, pendingAdapter],
  });
  const restore = patchResponse101();
  const requests = [], credentialed = [];
  const server = createServer(tls, async (req, res) => {
    const base = `https://127.0.0.1:${server.address().port}`;
    const url = new URL(req.url, base);
    if (req.headers.cookie) credentialed.push(req.method);
    requests.push(`${req.method} ${url.pathname}`);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const wRes = await worker.fetch(new Request(url.href, {
      method: req.method,
      headers: req.headers,
      body: req.method === "POST" ? body : undefined,
    }), env);
    res.writeHead(wRes.status, Object.fromEntries(wRes.headers));
    res.end(Buffer.from(await wRes.arrayBuffer()));
  });
  server.on("upgrade", async (req, tcp) => {
    const base = `https://127.0.0.1:${server.address().port}`;
    const url = new URL(req.url, base);
    requests.push(`WS ${url.pathname}`);
    const key = req.headers["sec-websocket-key"];
    if (!key) { tcp.destroy(); return; }
    const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    const queued = [];
    let upgraded = false;
    const real = makeTcpSocketAdapter(tcp);
    pendingAdapter = {
      ...real,
      send(text) { if (upgraded) real.send(text); else queued.push(text); },
    };
    const wRes = await worker.fetch(new Request(url.href, { method: "GET", headers: req.headers }), env);
    pendingAdapter = null;
    if (wRes.status !== 101) {
      tcp.write(`HTTP/1.1 ${wRes.status} Rejected\r\nConnection: close\r\n\r\n`);
      tcp.destroy();
      return;
    }
    tcp.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    upgraded = true;
    for (const msg of queued) real.send(msg);
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  return {
    origin: `https://127.0.0.1:${server.address().port}`,
    env,
    rooms,
    wakes,
    requests, credentialed,
    close: () => { restore(); return new Promise(r => server.close(r)); },
  };
}
