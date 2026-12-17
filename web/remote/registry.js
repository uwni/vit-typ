// Signaling server discovery from the controller service's `registry.json`.
// Format: `{ "schema": 1, "signals": ["https://<signal-host>", ...] }`
// Returns valid signaling origins in priority order, always appending the
// controller origin as a final fallback (so self-hosted Workers
// work out of the box). Missing, empty, or unreachable registry degrades cleanly.
import { signalRequest } from "./request.js";
import { isSecureOrigin, parseSignalUrl } from "./protocol.js";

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
  return parseSignalUrl(entry, currentOrigin)?.origin;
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
  registryUrl = playerRegistryUrl(), signal,
  timeoutMs = REGISTRY_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  currentOrigin = globalThis.location?.origin,
} = {}) {
  const data = parseSignalUrl(registryUrl, currentOrigin)
    ? await signalRequest(registryUrl, { fetchImpl, signal, timeoutMs, cache: "no-store" },
      response => response.ok ? response.json() : null)
    : null;
  if (signal?.aborted) return [];
  const list = parseSignalOrigins(data, currentOrigin);
  try {
    if (currentOrigin && isSecureOrigin(new URL(currentOrigin)) && !list.includes(currentOrigin)) {
      list.push(currentOrigin);
    }
  } catch { }
  return list;
}
