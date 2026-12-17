// Shared signaling and pairing protocol constants and base64url helpers.
// Kept free of DOM globals and Vite define flags so browser code, Cloudflare
// Workers, and Node.js tests import the exact same contract.

const HEX = /^[a-f0-9]+$/;
export const B64URL = /^[A-Za-z0-9_-]+$/;

export const SIGNAL_PREFIX = "/api/signal/";
export const TOKEN_HEADER = "x-vit-token";
export const MAX_QR_URL_LENGTH = 2331;
export const VIT1_OFFER_PREFIX = "vit1:offer:";
export const VIT2_PREFIX = "vit2:";

export const isRoomId = s => typeof s === "string" && s.length === 64 && HEX.test(s);
export const isSessionId = s => typeof s === "string" && s.length === 16 && HEX.test(s);
export const isToken = s => typeof s === "string" && s.length >= 16 && s.length <= 64 && B64URL.test(s);
export const isKeyB64 = s => typeof s === "string" && s.length === 22 && B64URL.test(s);

export const toB64UrlText = text =>
  text.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

export const toB64Url = bytes =>
  toB64UrlText(btoa(String.fromCharCode(...bytes)));

export const fromB64Url = text => {
  const pad = text.length % 4 ? "=".repeat(4 - (text.length % 4)) : "";
  return Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/") + pad), c => c.charCodeAt(0));
};

export const isHttpUrl = text =>
  typeof text === "string" && (text.startsWith("https://") || text.startsWith("http://"));

export const isLocalHttp = url =>
  url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");

export const isSecureOrigin = url =>
  url.protocol === "https:" || isLocalHttp(url);

export const isOfferFragment = text =>
  typeof text === "string" && (text.startsWith(VIT1_OFFER_PREFIX) || text.startsWith(VIT2_PREFIX));

export function stripUrlHash(text) {
  const trimmed = String(text ?? "").trim();
  if (!isHttpUrl(trimmed)) return trimmed;
  try {
    return new URL(trimmed).hash.slice(1);
  } catch {
    return null;
  }
}

function parseServiceUrl(address, currentOrigin, allowLocalPorts) {
  if (typeof address !== "string") return null;
  try {
    const url = new URL(address);
    const local = isLocalHttp(url) && currentOrigin &&
      (url.origin === currentOrigin || (allowLocalPorts && isLocalHttp(new URL(currentOrigin))));
    if ((url.protocol !== "https:" && !local) || url.username || url.password || url.search || url.hash) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

// Development signal servers may use another loopback port. The URL encoded
// in a pairing QR must be HTTPS or the controller's own local origin.
export const parseSignalUrl = (address, origin) => parseServiceUrl(address, origin, true);
export const parseControllerUrl = (address, origin) => parseServiceUrl(address, origin, false);

export function buildPairingUrl(address, fragment, currentOrigin) {
  const url = parseControllerUrl(address, currentOrigin);
  if (!url) throw new Error("Check the HTTPS controller address.");
  url.hash = toB64UrlText(fragment);
  return url.href.length <= MAX_QR_URL_LENGTH ? url.href : null;
}
