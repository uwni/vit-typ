// One-way WebRTC signaling client + AES-GCM-128 Answer encryption.
// Both the online player and its phone controller PWA discover the optional
// signaling server origin from their own same-origin `registry.json`.
// Any failure, missing registry, timeout, rate limit (429/503), or static-only
// deployment silently falls back to offline two-way QR pairing.

import {
  SIGNAL_PREFIX, TOKEN_HEADER, VIT2_PREFIX, buildPairingUrl, fromB64Url,
  isKeyB64, isLocalHttp, isRoomId, isSecureOrigin, isToken, parseControllerUrl, stripUrlHash, toB64Url,
} from "./protocol.js";

const enc = new TextEncoder();
const dec = new TextDecoder();

export const signalEnabled = () => typeof __VIT_SIGNAL__ === "undefined" || !!__VIT_SIGNAL__;

function parseSignalTarget(signalOrigin, currentOrigin) {
  const direct = parseControllerUrl(signalOrigin, currentOrigin);
  if (direct) return direct;
  try {
    const url = new URL(signalOrigin);
    const cur = currentOrigin ? new URL(currentOrigin) : null;
    if (cur && isLocalHttp(cur) && isLocalHttp(url) && !url.username && !url.password && !url.search && !url.hash) {
      return url;
    }
  } catch { }
  return null;
}

export function canSignal(signalOrigin, offline = false, currentLocation = globalThis.location) {
  if (!signalEnabled() || offline || !signalOrigin || !currentLocation || !isSecureOrigin(currentLocation)) {
    return false;
  }
  return !!parseSignalTarget(signalOrigin, currentLocation.origin);
}

export function signalWebSocketUrl(signalOrigin, currentOrigin = globalThis.location?.origin) {
  const target = parseSignalTarget(signalOrigin, currentOrigin);
  if (!target) return null;
  const proto = target.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${target.host}${SIGNAL_PREFIX}open`;
}

export function buildVit2Url(controllerURL, { room, token, keyB64 }, offerText, currentOrigin = globalThis.location?.origin) {
  return buildPairingUrl(controllerURL, `${VIT2_PREFIX}${room}:${token}:${keyB64}:${offerText}`, currentOrigin);
}

export function parseVit2(raw) {
  const text = stripUrlHash(raw);
  if (!text || !text.startsWith(VIT2_PREFIX)) return null;
  const parts = text.split(":");
  // vit2 : room : token : key : vit1 : offer : id : data
  if (parts.length !== 8 || parts[4] !== "vit1" || parts[5] !== "offer") return null;
  const [, room, token, keyB64] = parts;
  if (!isRoomId(room) || !isToken(token) || !isKeyB64(keyB64)) return null;
  return { room, token, keyB64, offer: parts.slice(4).join(":") };
}

async function importAesKey(rawBytes, usage) {
  return crypto.subtle.importKey("raw", rawBytes, { name: "AES-GCM" }, false, [usage]);
}

export async function encryptAnswer(keyB64, room, answerText) {
  const rawKey = fromB64Url(keyB64);
  if (rawKey.byteLength !== 16) throw new Error("Invalid signaling key.");
  const key = await importAesKey(rawKey, "encrypt");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(room) },
    key,
    enc.encode(answerText),
  );
  return { iv: toB64Url(iv), ct: toB64Url(new Uint8Array(ct)) };
}

export async function decryptAnswer(rawKey, room, payload) {
  if (!payload || typeof payload.iv !== "string" || typeof payload.ct !== "string") {
    throw new Error("Malformed signaling payload.");
  }
  const iv = fromB64Url(payload.iv);
  const ct = fromB64Url(payload.ct);
  if (iv.byteLength !== 12 || !ct.byteLength) throw new Error("Invalid signaling ciphertext.");
  const key = await importAesKey(rawKey, "decrypt");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(room) },
    key,
    ct,
  );
  return dec.decode(plain);
}

export async function openSignalRoom({
  signalOrigin, timeoutMs = 1500, onAnswer, WebSocketImpl = globalThis.WebSocket,
  currentOrigin = globalThis.location?.origin,
} = {}) {
  if (typeof WebSocketImpl !== "function" || !crypto?.subtle) return null;
  const wsUrl = signalWebSocketUrl(signalOrigin, currentOrigin);
  if (!wsUrl) return null;
  const rawKey = crypto.getRandomValues(new Uint8Array(16));
  const keyB64 = toB64Url(rawKey);

  return new Promise(resolve => {
    let settled = false, closed = false, room = "", ws;
    const finish = value => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const close = () => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      try { if (ws && ws.readyState < 2) ws.close(1000, "done"); } catch { }
    };
    const timer = setTimeout(() => { close(); finish(null); }, timeoutMs);
    try {
      ws = new WebSocketImpl(wsUrl);
    } catch {
      close();
      finish(null);
      return;
    }
    ws.onerror = () => { close(); finish(null); };
    ws.onclose = () => { closed = true; finish(null); };
    ws.onmessage = async event => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (!settled) {
        if (isRoomId(msg?.room) && isToken(msg?.token)) {
          room = msg.room;
          finish({ room, token: msg.token, keyB64, close });
        } else {
          close();
          finish(null);
        }
        return;
      }
      if (closed || !room) return;
      try {
        const answerText = await decryptAnswer(rawKey, room, msg);
        close();
        onAnswer?.(answerText);
      } catch {
        // Ignore undecryptable noise; room closes on first valid delivery or TTL.
      }
    };
  });
}

export async function postSignalAnswer({
  signalOrigin, room, token, keyB64, answerText, timeoutMs = 4000,
  fetchImpl = globalThis.fetch, currentOrigin = globalThis.location?.origin,
}) {
  if (!crypto?.subtle || globalThis.location?.protocol === "file:" || typeof fetchImpl !== "function") return false;
  const target = parseSignalTarget(signalOrigin, currentOrigin);
  if (!target) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const encrypted = await encryptAnswer(keyB64, room, answerText);
    const response = await fetchImpl(`${target.origin}${SIGNAL_PREFIX}${room}`, {
      method: "POST",
      headers: { "content-type": "application/json", [TOKEN_HEADER]: token },
      body: JSON.stringify(encrypted),
      signal: controller.signal,
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
