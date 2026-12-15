// Domain-agnostic Cloudflare Worker for vit one-way WebRTC signaling.
// Static assets (`/` online player and `/remote/` PWA) are served directly by
// Cloudflare Workers Static Assets without invoking this Worker; only
// `/api/signal/*` hits this handler.
import { MAX_BODY_BYTES, NO_STORE, SignalRoom } from "./room.js";
import { SIGNAL_PREFIX, TOKEN_HEADER, isRoomId, isToken } from "../web/remote/protocol.js";

export { SignalRoom };

function isSameOrigin(request, url) {
  const origin = request.headers.get("origin");
  return typeof origin === "string" && origin === url.origin;
}

function clientIp(request) {
  return request.headers.get("cf-connecting-ip")
    || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || "unknown";
}

async function checkLimit(limiter, key) {
  if (!limiter || typeof limiter.limit !== "function") return true;
  try {
    const { success } = await limiter.limit({ key });
    return !!success;
  } catch {
    return false;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(SIGNAL_PREFIX)) {
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Not found", { status: 404 });
    }

    // Strict same-origin validation for both WebSocket creation and Answer POST.
    if (!isSameOrigin(request, url)) {
      return new Response("Origin mismatch", { status: 403, headers: NO_STORE });
    }

    const subpath = url.pathname.slice(SIGNAL_PREFIX.length);

    if (request.method === "GET" && subpath === "open") {
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return new Response("Expected WebSocket upgrade", { status: 426, headers: NO_STORE });
      }
      if (!await checkLimit(env.SIGNAL_OPEN_LIMIT, clientIp(request))) {
        return new Response("Rate limit exceeded", { status: 429, headers: NO_STORE });
      }
      const id = env.SIGNAL_ROOM.newUniqueId();
      const stub = env.SIGNAL_ROOM.get(id);
      return stub.fetch(new Request(new URL(`/open/${id.toString()}`, url), request));
    }

    if (request.method === "POST" && isRoomId(subpath)) {
      const token = request.headers.get(TOKEN_HEADER) ?? "";
      if (!isToken(token)) {
        return new Response("Missing token", { status: 401, headers: NO_STORE });
      }
      const lengthHeader = request.headers.get("content-length");
      if (lengthHeader != null && Number(lengthHeader) > MAX_BODY_BYTES) {
        return new Response("Payload too large", { status: 413, headers: NO_STORE });
      }
      if (!await checkLimit(env.SIGNAL_POST_LIMIT, clientIp(request))) {
        return new Response("Rate limit exceeded", { status: 429, headers: NO_STORE });
      }
      let id;
      try {
        id = env.SIGNAL_ROOM.idFromString(subpath);
      } catch {
        return new Response("Invalid room", { status: 400, headers: NO_STORE });
      }
      const stub = env.SIGNAL_ROOM.get(id);
      return stub.fetch(new Request(new URL("/answer", url), {
        method: "POST",
        headers: {
          "content-type": request.headers.get("content-type") ?? "application/json",
          [TOKEN_HEADER]: token,
          ...(lengthHeader != null ? { "content-length": lengthHeader } : {}),
        },
        body: request.body,
        duplex: "half",
      }));
    }

    return new Response("Not found", { status: 404, headers: NO_STORE });
  },
};
