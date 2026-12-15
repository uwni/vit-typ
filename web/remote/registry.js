// Signaling server discovery from the player's own same-origin `registry.json`.
// Format: `{ "schema": 1, "signals": ["https://<signal-host>", ...] }`
// Returns valid signaling origins in priority order, always appending the
// player's own origin as a final same-origin fallback (so self-hosted Workers
// work out of the box). Missing, empty, or unreachable registry degrades cleanly.
import { isLocalHttp, isSecureOrigin, parseControllerUrl } from "./protocol.js";

export const MAX_REGISTRY_SIGNALS = 32;
export const MAX_SIGNAL_URL_LENGTH = 512;
const REGISTRY_TIMEOUT_MS = 1200;

export function playerRegistryUrl(from = globalThis.location?.href, isRemotePage = false) {
  if (!from) return null;
  try {
    const dir = new URL("./", from);
    return new URL(isRemotePage ? "../registry.json" : "registry.json", dir).href;
  } catch {
    return null;
  }
}

function parseSignalEntry(entry, currentOrigin) {
  if (typeof entry !== "string" || entry.length > MAX_SIGNAL_URL_LENGTH) return null;
  const direct = parseControllerUrl(entry, currentOrigin);
  if (direct) return direct.origin;
  // Allow cross-port localhost/127.0.0.1 HTTP only when the player itself is on localhost.
  try {
    const url = new URL(entry);
    const cur = currentOrigin ? new URL(currentOrigin) : null;
    if (cur && isLocalHttp(cur) && isLocalHttp(url) && !url.username && !url.password && !url.search && !url.hash) {
      return url.origin;
    }
  } catch { }
  return null;
}

export function parseSignalOrigins(data, currentOrigin = globalThis.location?.origin) {
  if (!data || typeof data !== "object" || data.schema !== 1 || !Array.isArray(data.signals)) {
    return [];
  }
  if (data.signals.length > MAX_REGISTRY_SIGNALS) return [];
  const list = [];
  for (const entry of data.signals) {
    const origin = parseSignalEntry(entry, currentOrigin);
    if (origin && !list.includes(origin)) list.push(origin);
  }
  return list;
}

export async function fetchSignalOrigins({
  registryUrl = playerRegistryUrl(),
  timeoutMs = REGISTRY_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  currentOrigin = globalThis.location?.origin,
} = {}) {
  let list = [];
  if (typeof fetchImpl === "function" && parseControllerUrl(registryUrl, currentOrigin)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(registryUrl, { cache: "no-store", signal: controller.signal });
      if (response.ok) list = parseSignalOrigins(await response.json(), currentOrigin);
    } catch { }
    finally { clearTimeout(timer); }
  }
  try {
    if (currentOrigin && isSecureOrigin(new URL(currentOrigin)) && !list.includes(currentOrigin)) {
      list.push(currentOrigin);
    }
  } catch { }
  return list;
}
