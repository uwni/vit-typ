// Thin Cloudflare Workers + Durable Objects adapter for ../core.js.
// Keeps all Cloudflare-specific bindings (Durable Objects, WebSocketPair,
// status-101 Response, rate limits, Static Assets, cf-connecting-ip) isolated here.
// SignalRoom is purely in-memory and never touches ctx.storage.
import {
  MAX_BODY_BYTES, NO_STORE, createRoom, handleSignalRequest, parseAllowedOrigins, readBoundedText, textResponse,
} from "../core.js";
import { TOKEN_HEADER } from "../../web/remote/protocol.js";

async function checkLimit(limiter, key) {
  if (!limiter || typeof limiter.limit !== "function") return true;
  try { return !!(await limiter.limit({ key })).success; } catch { return false; }
}

export class SignalRoom {
  constructor(_ctx, _env, options = {}) {
    this.room = createRoom({ ttlMs: options.ttlMs });
    this.createPair = options.createPair ?? (() => Object.values(new WebSocketPair()));
  }

  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname.startsWith("/open/")) {
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return textResponse(426, "Expected WebSocket upgrade");
      }
      if (this.room.isInitialized()) return textResponse(409, "Room already initialized");
      const [client, server] = this.createPair();
      server.accept();
      const result = this.room.open(pathname.slice("/open/".length), server);
      if (!result.ok) {
        try { server.close(1008, result.message); } catch { }
        return textResponse(result.status, result.message);
      }
      server.addEventListener("close", () => this.room.close());
      server.addEventListener("error", () => this.room.close());
      return new Response(null, { status: 101, webSocket: client, headers: NO_STORE });
    }
    if (request.method === "POST" && pathname === "/answer") {
      const token = request.headers.get(TOKEN_HEADER) ?? "";
      const result = await this.room.submit(token, () => readBoundedText(request, MAX_BODY_BYTES));
      return textResponse(result.status, result.message ?? null);
    }
    return textResponse(404, "Not found");
  }
}

export default {
  fetch(request, env) {
    return handleSignalRequest(request, {
      clientIp: req => req.headers.get("cf-connecting-ip")
        || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
        || "unknown",
      allowedOrigins: parseAllowedOrigins(env.ALLOWED_ORIGINS),
      allowOpen: key => checkLimit(env.SIGNAL_OPEN_LIMIT, key),
      allowPost: key => checkLimit(env.SIGNAL_POST_LIMIT, key),
      fallback: req => env.ASSETS ? env.ASSETS.fetch(req) : new Response("Not found", { status: 404 }),
      openRoom(req, url) {
        const id = env.SIGNAL_ROOM.newUniqueId();
        return env.SIGNAL_ROOM.get(id).fetch(new Request(new URL(`/open/${id}`, url), req));
      },
      postAnswer({ roomId, token, lengthHeader, request: req, url }) {
        let id;
        try { id = env.SIGNAL_ROOM.idFromString(roomId); } catch {
          return textResponse(400, "Invalid room");
        }
        return env.SIGNAL_ROOM.get(id).fetch(new Request(new URL("/answer", url), {
          method: "POST",
          headers: {
            "content-type": req.headers.get("content-type") ?? "application/json",
            [TOKEN_HEADER]: token,
            ...(lengthHeader != null ? { "content-length": lengthHeader } : {}),
          },
          body: req.body,
          duplex: "half",
        }));
      },
    });
  },
};
