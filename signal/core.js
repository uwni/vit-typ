// Platform-agnostic, in-memory one-way WebRTC signaling core.
// Uses only standard Fetch/Web Crypto/Web Streams APIs and ../web/remote/protocol.js.
// Supports cross-origin players (e.g. static GitHub Pages player + independent
// signaling Worker) with CORS + cached OPTIONS preflight, optional origin
// allowlist (`allowedOrigins` to protect free-tier quota on official instances),
// per-IP rate limits, 60 s room TTL, random room ID + constant-time token
// verification, single-write lock, 8 KiB cap, and AES-GCM E2EE.
import {
  B64URL, SIGNAL_PREFIX, TOKEN_HEADER, isRoomId, isSecureOrigin, isToken, toB64Url,
} from "../web/remote/protocol.js";

export const ROOM_TTL_MS = 60_000;
export const MAX_BODY_BYTES = 8192;
export const NO_STORE = { "cache-control": "no-store" };

const enc = new TextEncoder();

export const textResponse = (status, body = null, extraHeaders = null) =>
  new Response(body, { status, headers: extraHeaders ? { ...NO_STORE, ...extraHeaders } : NO_STORE });

export function parseAllowedOrigins(raw) {
  if (raw == null) return null;
  if (typeof raw !== "string") return new Set();
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "*") return null;
  const origins = new Set();
  for (const part of trimmed.split(/[\s,]+/)) {
    if (!part) continue;
    try {
      const parsed = new URL(part);
      if (isSecureOrigin(parsed)) origins.add(parsed.origin);
    } catch { }
  }
  // Fail closed when ALLOWED_ORIGINS is configured but contains no valid origins.
  return origins;
}

function resolveAllowedOrigin(request, url, allowedOrigins = null) {
  const origin = request.headers.get("origin");
  if (typeof origin !== "string" || !origin) return null;
  if (allowedOrigins !== null) {
    return origin === url.origin || allowedOrigins.has(origin) ? origin : null;
  }
  if (origin === url.origin) return origin;
  try {
    const parsed = new URL(origin);
    return isSecureOrigin(parsed) ? parsed.origin : null;
  } catch {
    return null;
  }
}

function corsHeaders(origin, preflight = false) {
  if (!origin) return null;
  const headers = {
    "access-control-allow-origin": origin,
    vary: "origin",
  };
  if (preflight) {
    headers["access-control-allow-methods"] = "POST, OPTIONS";
    headers["access-control-allow-headers"] = `content-type, ${TOKEN_HEADER}`;
    headers["access-control-max-age"] = "86400";
  }
  return headers;
}

function withCors(response, origin) {
  const cors = corsHeaders(origin);
  if (!cors) return response;
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(cors)) headers.set(k, v);
  return new Response(response.body, { status: response.status, headers });
}

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ab = enc.encode(a), bb = enc.encode(b);
  if (ab.byteLength !== bb.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < ab.byteLength; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

export async function readBoundedText(request, limit = MAX_BODY_BYTES) {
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

// Single short-lived signaling room state machine.
// `hostSocket` only needs `send(text)` and `close(code, reason)`.
export function createRoom({ ttlMs = ROOM_TTL_MS } = {}) {
  let socket = null;
  let token = null;
  let written = false;
  let expiresAt = 0;
  let timer = null;

  const isInitialized = () => expiresAt > 0;

  function close(code = 1000, reason = "closed") {
    if (timer) { clearTimeout(timer); timer = null; }
    const current = socket;
    socket = null;
    if (current) {
      try { current.close(code, reason); } catch { }
    }
  }

  function open(roomId, hostSocket) {
    if (isInitialized()) return { ok: false, status: 409, message: "Room already initialized" };
    socket = hostSocket;
    token = toB64Url(crypto.getRandomValues(new Uint8Array(16)));
    expiresAt = Date.now() + ttlMs;
    timer = setTimeout(() => close(1000, "expired"), ttlMs);
    socket.send(JSON.stringify({ room: roomId, token }));
    return { ok: true, token };
  }

  async function submit(givenToken, readBody) {
    if (!socket || Date.now() > expiresAt) {
      close(1000, "expired");
      return { status: 410, message: "Room expired" };
    }
    if (written) return { status: 409, message: "Answer already submitted" };
    if (!constantTimeEqual(givenToken, token)) return { status: 403, message: "Forbidden" };
    const raw = typeof readBody === "function" ? await readBody() : readBody;
    if (raw === null) return { status: 413, message: "Payload too large" };
    let payload;
    try { payload = JSON.parse(raw); } catch {
      return { status: 400, message: "Invalid JSON" };
    }
    if (typeof payload?.iv !== "string" || typeof payload?.ct !== "string"
        || payload.iv.length !== 16 || payload.ct.length < 16 || payload.ct.length > 8000
        || !B64URL.test(payload.iv) || !B64URL.test(payload.ct)) {
      return { status: 400, message: "Invalid encrypted payload" };
    }
    written = true;
    try {
      socket.send(JSON.stringify({ iv: payload.iv, ct: payload.ct }));
    } catch {
      close();
      return { status: 410, message: "Host disconnected" };
    }
    close(1000, "delivered");
    return { status: 204 };
  }

  return { isInitialized, isOpen: () => !!socket, isWritten: () => written, open, submit, close };
}

// Route `/api/signal/open` and `/api/signal/<room>` with shared security checks.
// Platform adapters only supply transport/routing hooks (`openRoom`, `postAnswer`)
// plus optional rate limiting and static-asset fallback.
export async function handleSignalRequest(request, {
  clientIp = req => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown",
  allowedOrigins = null,
  allowOpen = async () => true,
  allowPost = async () => true,
  openRoom,
  postAnswer,
  fallback = () => new Response("Not found", { status: 404 }),
}) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith(SIGNAL_PREFIX)) return fallback(request);

  const subpath = url.pathname.slice(SIGNAL_PREFIX.length);
  const allowedOrigin = resolveAllowedOrigin(request, url, allowedOrigins);

  if (request.method === "GET" && subpath === "open") {
    if (!allowedOrigin) return textResponse(403, "Origin not allowed");
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return textResponse(426, "Expected WebSocket upgrade");
    }
    if (!await allowOpen(clientIp(request))) return textResponse(429, "Rate limit exceeded");
    return openRoom(request, url);
  }

  if (request.method === "OPTIONS" && isRoomId(subpath)) {
    if (!allowedOrigin) return textResponse(403, "Origin not allowed");
    return textResponse(204, null, corsHeaders(allowedOrigin, true));
  }

  if (request.method === "POST" && isRoomId(subpath)) {
    if (!allowedOrigin) return textResponse(403, "Origin not allowed");
    const cors = corsHeaders(allowedOrigin);
    const token = request.headers.get(TOKEN_HEADER) ?? "";
    if (!isToken(token)) return textResponse(401, "Missing token", cors);
    const lengthHeader = request.headers.get("content-length");
    if (lengthHeader != null && Number(lengthHeader) > MAX_BODY_BYTES) {
      return textResponse(413, "Payload too large", cors);
    }
    if (!await allowPost(clientIp(request))) return textResponse(429, "Rate limit exceeded", cors);
    const res = await postAnswer({ roomId: subpath, token, lengthHeader, request, url });
    return withCors(res, allowedOrigin);
  }

  return textResponse(404, "Not found");
}
