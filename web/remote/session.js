import { buildPairingUrl, fromB64Url, isSessionId, stripUrlHash } from "./protocol.js";
import { fetchSignalOrigins, playerRegistryUrl } from "./registry.js";
import { buildVit2Url, canSignal, openSignalRoom, parseVit2, postSignalAnswer } from "./signal.js";

// Both directions carry the complete local description, including ICE
// candidates. Deflate keeps the QR code legible on a small phone screen.
async function encode(description, id) {
  const input = new Blob([description.sdp]).stream();
  const bytes = await new Response(input.pipeThrough(new CompressionStream("deflate"))).arrayBuffer();
  return ["vit1", description.type, id, btoa(String.fromCharCode(...new Uint8Array(bytes)))].join(":");
}

async function decode(text, type, expectedId) {
  text = text.trim();
  // An installed controller reads the same QR as the system camera, but
  // only consumes its fragment. Never navigate to a scanned or pasted URL.
  if (type === "offer") text = stripUrlHash(text) ?? "";
  const [version, kind, id, data, extra] = text.split(":");
  if (version !== "vit1" || kind !== type || !isSessionId(id) || !data || data.length > 4096 || extra != null)
    throw new Error("Use the " + type + " code from vit remote.");
  if (expectedId && id !== expectedId) throw new Error("This reply belongs to an older session. Scan the new code.");
  const bytes = fromB64Url(data);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  const reader = stream.getReader();
  let sdp = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    sdp += new TextDecoder().decode(value);
    if (sdp.length > 32768) {
      await reader.cancel();
      throw new Error("The pairing code is too long.");
    }
  }
  if (!/^m=application /m.test(sdp) || /^m=(?!application )/m.test(sdp)
      || !/^a=candidate:/m.test(sdp) || /^a=candidate:(?!.* typ host\b)/m.test(sdp))
    throw new Error("Expected a direct, data-only connection.");
  return { id, description: { type, sdp } };
}

function invitation(address, text) {
  if (!address) return text;
  // Fall back to the compact code if the whole URL would overflow a QR.
  return buildPairingUrl(address, text, location.origin) ?? text;
}

async function localCode(pc, description, id, signal) {
  if (signal.aborted) return;
  await pc.setLocalDescription(description);
  if (signal.aborted) return;
  if (pc.iceGatheringState !== "complete") {
    await new Promise(resolve => {
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", finish);
        pc.removeEventListener("icegatheringstatechange", check);
        resolve();
      };
      const timer = setTimeout(finish, 5000);
      const check = () => { if (pc.iceGatheringState === "complete") finish(); };
      signal.addEventListener("abort", finish);
      pc.addEventListener("icegatheringstatechange", check);
    });
    if (signal.aborted) return;
  }
  if (!/^a=candidate:.* typ host\b/m.test(pc.localDescription?.sdp ?? ""))
    throw new Error("No local address. Check Wi-Fi and browser permissions, then retry.");
  return encode(pc.localDescription, id);
}

// A session owns one peer. Its negotiation ends at channel open or close,
// cancelling every pending discovery, ICE wait, room and answer request.
export function createPairingSession({
  host, controllerURL, onCode, onConnecting, onOpen, onInvalid, onError,
}) {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const negotiation = new AbortController();
  const { signal } = negotiation;
  let id, room, timeout, busy = false, connected = false, closed = false;

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timeout);
    negotiation.abort();
    pc.close();
  }

  function fail(error) {
    if (closed) return;
    close();
    onError(error);
  }

  async function trySignaling(request) {
    if (signal.aborted || !controllerURL) return null;
    // The phone may have arrived via a URL containing the offer fragment.
    const registryUrl = playerRegistryUrl(controllerURL, true);
    if (!canSignal(registryUrl)) return null;
    const origins = await fetchSignalOrigins({
      registryUrl, currentOrigin: new URL(registryUrl).origin, signal,
    });
    for (const signalOrigin of origins) {
      if (signal.aborted) break;
      if (!canSignal(signalOrigin)) continue;
      const result = await request(signalOrigin);
      if (result) return result;
    }
    return null;
  }

  async function offer() {
    id = crypto.getRandomValues(new Uint8Array(8)).reduce((s, n) => s + n.toString(16).padStart(2, "0"), "");
    const description = await pc.createOffer();
    if (signal.aborted) return;
    // The socket observes cancellation from construction, even if gathering
    // fails before the server has returned its room ID.
    const [text, opened] = await Promise.all([
      localCode(pc, description, id, signal),
      trySignaling(signalOrigin => openSignalRoom({ signalOrigin, signal, onAnswer: accept, timeoutMs: 1200 })),
    ]);
    if (signal.aborted) return;
    room = opened?.closed ? null : opened;
    const url = room && buildVit2Url(controllerURL, room, text);
    if (!url) room?.close();
    onCode(url || invitation(controllerURL, text), !!url);
  }

  async function reply(target) {
    const text = await localCode(pc, await pc.createAnswer(), id, signal);
    const sent = target && await trySignaling(signalOrigin => postSignalAnswer({
      signalOrigin, signal, room: target.room, token: target.token, keyB64: target.keyB64,
      answerText: text, timeoutMs: 2500,
    }));
    if (!signal.aborted && !sent) onCode(text, false);
  }

  async function accept(text) {
    if (busy || signal.aborted) return;
    busy = true;
    try {
      const target = !host && parseVit2(text);
      const remote = await decode(target?.offer ?? text, host ? "answer" : "offer", id);
      if (signal.aborted) return;
      await pc.setRemoteDescription(remote.description);
      if (signal.aborted) return;
      id = remote.id;
      room?.close();
      room = null;
      onConnecting();
      if (!host) await reply(target);
      if (signal.aborted) return;
      timeout = setTimeout(() => fail(new Error("Connection timed out. Guest Wi-Fi may block direct connections.")), host ? 20000 : 120000);
    } catch (error) {
      if (signal.aborted) return;
      if (pc.remoteDescription) fail(error);
      else {
        busy = false;
        onInvalid(error);
      }
    }
  }

  async function start() {
    try {
      const channel = pc.createDataChannel("vit", { negotiated: true, id: 0 });
      const fast = pc.createDataChannel("vit-fast", { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
      channel.binaryType = fast.binaryType = "arraybuffer";
      const lost = () => fail(new Error("Connection closed. Check that local devices can reach each other."));
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed") lost();
      };
      channel.onclose = lost;
      channel.onerror = lost;
      channel.onopen = () => {
        if (signal.aborted) return;
        clearTimeout(timeout);
        negotiation.abort();
        connected = true;
        onOpen(channel, fast);
      };
      if (host) await offer();
    } catch (error) { if (!signal.aborted) fail(error); }
  }

  return { start, accept, close, get connected() { return connected; } };
}
