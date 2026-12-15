// One-way WebRTC signaling client + AES-GCM-128 Answer encryption.
// Connects only when the controller origin strictly matches location.origin
// (enforced identically by the Cloudflare Worker). Any failure, timeout,
// rate limit (429/503), or static-only deployment silently falls back to
// offline two-way QR pairing.

const enc = new TextEncoder();
const dec = new TextDecoder();

export const toB64Url = bytes =>
  btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

export const fromB64Url = text => {
  const pad = text.length % 4 ? "=".repeat(4 - (text.length % 4)) : "";
  return Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/") + pad), c => c.charCodeAt(0));
};

export function canSignal(controllerURL, offline = false) {
  if (!__VIT_SIGNAL__ || offline || !controllerURL) return false;
  if (location.protocol !== "https:" && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
    return false;
  }
  try {
    return new URL(controllerURL).origin === location.origin;
  } catch {
    return false;
  }
}

export function buildVit2Url(controllerURL, { room, token, keyB64 }, offerText) {
  const url = new URL(controllerURL);
  if ((url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1")
      || url.username || url.password || url.search || url.hash) {
    throw new Error("Check the HTTPS controller address.");
  }
  const safeOffer = offerText.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  url.hash = `vit2:${room}:${token}:${keyB64}:${safeOffer}`;
  return url.href.length <= 2331 ? url.href : null;
}

export function parseVit2(raw) {
  let text = String(raw ?? "").trim();
  if (/^https?:\/\//.test(text)) {
    try { text = new URL(text).hash.slice(1); } catch { return null; }
  }
  if (!text.startsWith("vit2:")) return null;
  const parts = text.split(":");
  // vit2 : room : token : key : vit1 : offer : id : data
  if (parts.length !== 8 || parts[4] !== "vit1" || parts[5] !== "offer") return null;
  const [, room, token, keyB64] = parts;
  if (!/^[a-f0-9]{16,64}$/.test(room) || !/^[A-Za-z0-9_-]{16,64}$/.test(token) || !/^[A-Za-z0-9_-]{22}$/.test(keyB64)) {
    return null;
  }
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

export async function openSignalRoom({ timeoutMs = 1500, onAnswer } = {}) {
  if (typeof WebSocket !== "function" || !crypto?.subtle) return null;
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${proto}//${location.host}/api/signal/open`;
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
      ws = new WebSocket(wsUrl);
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
        if (typeof msg?.room === "string" && typeof msg?.token === "string"
            && /^[a-f0-9]{16,64}$/.test(msg.room) && /^[A-Za-z0-9_-]{16,64}$/.test(msg.token)) {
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

export async function postSignalAnswer({ room, token, keyB64, answerText, timeoutMs = 4000 }) {
  if (!crypto?.subtle || location.protocol === "file:") return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const encrypted = await encryptAnswer(keyB64, room, answerText);
    const response = await fetch(`/api/signal/${room}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-vit-token": token },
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
