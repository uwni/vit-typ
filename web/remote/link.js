import qr from "qrcode-generator";
import { MAX_QR_SIDE, createReader } from "./qr/reader.js";
import { mount } from "svelte";
import Pair from "./Pair.svelte";
import { applyTheme } from "../presenter.js";
import {
  cameraScore, listCameras, openCamera, preferredCamera, readCameraPref, saveCameraPref
} from "./camera.js";
import {
  buildPairingUrl, fromB64Url, isHttpUrl, isOfferFragment, isSessionId, stripUrlHash,
} from "./protocol.js";
import {
  buildVit2Url, canSignal, openSignalRoom, parseVit2, postSignalAnswer, signalEnabled
} from "./signal.js";
import styles from "./pair.css?raw";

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

function draw(canvas, text) {
  const code = qr(0, "M");
  if (isHttpUrl(text)) code.addData(text);
  else {
    // A reply or offline offer fits a smaller QR in binary mode.
    const split = text.lastIndexOf(":") + 1;
    code.addData(text.slice(0, split) + atob(text.slice(split)));
  }
  code.make();
  const n = code.getModuleCount(), scale = 8;
  canvas.width = canvas.height = scale * (n + 8);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "black";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (code.isDark(y, x)) ctx.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);
  }
}

async function localCode(pc, description, id) {
  await pc.setLocalDescription(description);
  if (pc.iceGatheringState !== "complete") {
    await new Promise(resolve => {
      const finish = () => {
        clearTimeout(timer);
        pc.removeEventListener("icegatheringstatechange", check);
        resolve();
      };
      const timer = setTimeout(finish, 5000);
      const check = () => { if (pc.iceGatheringState === "complete") finish(); };
      pc.addEventListener("icegatheringstatechange", check);
    });
  }
  if (!/^a=candidate:.* typ host\b/m.test(pc.localDescription?.sdp ?? ""))
    throw new Error("No local address. Check Wi-Fi and browser permissions, then retry.");
  return encode(pc.localDescription, id);
}

// A single session owns the camera, signaling socket, peer, and channels.
export function pair(panel, { host, controllerURL, offline = false, resolveSignals = null, onOpen, onClose }) {
  const document = panel.ownerDocument;
  applyTheme(document);
  panel.classList.add("vit-pair");
  document.head.appendChild(document.createElement("style")).textContent = styles;
  const { ui } = mount(Pair, {
    target: panel,
    props: {
      host, scan: () => scan(), selectCamera: id => switchCamera(id), start, accept,
      dismiss: () => panel.close(),
      disconnect: () => { close(); panel.close(); },
    },
  });
  const code = panel.querySelector(".code"), video = panel.querySelector("video");
  let active, camera, timeout;

  function stopCamera() {
    camera = null;
    video.srcObject?.getTracks().forEach(track => track.stop());
    video.srcObject = null;
    ui.camera = null;
    ui.cameras = [];
    ui.cameraId = "";
  }

  function close() {
    const session = active;
    active = null;
    clearTimeout(timeout);
    stopCamera();
    session?.signal?.close();
    session?.pc.close();
    ui.code = ui.input = "";
    ui.signaling = false;
    code.width = 0;
    ui.manual = false;
    ui.phase = "start";
    if (session?.connected) onClose();
  }

  function fail(error) {
    close();
    ui.phase = "failed";
    ui.notice = error.message || "Could not read the code. Try pairing again.";
  }

  async function showHostCode(session, description) {
    const offerPromise = localCode(session.pc, description, session.id);
    const signalPromise = (async () => {
      if (offline || !controllerURL || !resolveSignals) return null;
      const origins = await resolveSignals();
      for (const signalOrigin of origins) {
        if (session !== active) return null;
        if (!canSignal(signalOrigin, offline)) continue;
        const opened = await openSignalRoom({
          signalOrigin,
          timeoutMs: 1200,
          onAnswer: answerText => { if (active === session) accept(answerText); },
        });
        if (opened) return opened;
      }
      return null;
    })();
    const [text, signal] = await Promise.all([offerPromise, signalPromise]);
    if (session !== active) { signal?.close(); return; }
    session.signal = signal;
    let value = null;
    if (signal) {
      value = buildVit2Url(controllerURL, signal, text);
      if (!value) { signal.close(); session.signal = null; }
    }
    if (!value) value = invitation(controllerURL, text);
    ui.signaling = !!session.signal;
    draw(code, value);
    ui.code = value;
    ui.phase = "code";
  }

  async function replyAsController(session, description) {
    const text = await localCode(session.pc, description, session.id);
    if (session !== active) return;
    if (session.signalTarget && signalEnabled() && resolveSignals) {
      const origins = await resolveSignals();
      for (const signalOrigin of origins) {
        if (session !== active || session.connected) return;
        const sent = await postSignalAnswer({ signalOrigin, ...session.signalTarget, answerText: text, timeoutMs: 2500 });
        if (session !== active || session.connected) return;
        if (sent) {
          ui.phase = "connecting";
          return;
        }
      }
    }
    draw(code, text);
    ui.code = text;
    ui.phase = "code";
  }

  async function start() {
    close();
    ui.notice = "";
    if (!window.RTCPeerConnection || !window.CompressionStream || !window.DecompressionStream) {
      fail(new Error("This browser needs WebRTC and compression support."));
      return;
    }
    let session;
    try {
      const pc = new RTCPeerConnection({ iceServers: [] });
      session = active = { pc };
      const channel = pc.createDataChannel("vit", { negotiated: true, id: 0 });
      const fast = pc.createDataChannel("vit-fast", { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
      channel.binaryType = fast.binaryType = "arraybuffer";
      const lost = () => {
        if (active === session) fail(new Error("Connection closed. Check that local devices can reach each other."));
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed") lost();
      };
      channel.onclose = lost;
      channel.onerror = lost;
      channel.onopen = () => {
        if (active !== session) return;
        clearTimeout(timeout);
        stopCamera();
        session.signal?.close();
        session.signal = null;
        session.connected = true;
        ui.input = ui.code = ui.notice = "";
        ui.signaling = false;
        code.width = 0;
        ui.phase = "connected";
        onOpen(channel, fast);
      };
      if (host) {
        session.id = crypto.getRandomValues(new Uint8Array(8)).reduce((s, n) => s + n.toString(16).padStart(2, "0"), "");
        await showHostCode(session, await pc.createOffer());
      }
    } catch (error) { if (!session || active === session) fail(error); }
  }

  async function accept(text) {
    const session = active;
    if (!session || session.busy || session.connected) return;
    session.busy = true;
    stopCamera();
    ui.notice = "";
    try {
      let offerOrAnswer = text;
      if (!host) {
        const vit2 = parseVit2(text);
        if (vit2) {
          session.signalTarget = { room: vit2.room, token: vit2.token, keyB64: vit2.keyB64 };
          offerOrAnswer = vit2.offer;
        } else {
          session.signalTarget = null;
        }
      }
      const { id, description } = await decode(offerOrAnswer, host ? "answer" : "offer", session.id);
      if (active !== session) return;
      session.id = id;
      if (host) {
        session.signal?.close();
        session.signal = null;
        ui.signaling = false;
      }
      await session.pc.setRemoteDescription(description);
      if (active !== session || session.connected) return;
      ui.input = ui.code = "";
      ui.phase = "connecting";
      if (!host) await replyAsController(session, await session.pc.createAnswer());
      if (active !== session || session.connected) return;
      timeout = setTimeout(() => fail(new Error("Connection timed out. Guest Wi-Fi may block direct connections.")), host ? 20000 : 120000);
    } catch (error) {
      if (session !== active) return;
      if (session.pc.remoteDescription) fail(error);
      else {
        ui.notice = error.message || "Invalid code. Please scan again.";
        session.busy = false;
      }
    }
  }

  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
  function switchCamera(deviceId) {
    saveCameraPref(deviceId);
    stopCamera();
    scan(deviceId);
  }
  async function scan(selectedId = "") {
    if (camera) { stopCamera(); return; }
    const request = camera = {};
    let problem = "Allow camera access or paste a code below.";
    ui.notice = "";
    ui.camera = "starting";
    let readQR;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera unavailable");
      const savedId = readCameraPref();
      const before = selectedId ? [] : await listCameras();
      if (camera !== request) return;
      const initialId = selectedId || preferredCamera(before, savedId, host);
      let stream = await openCamera(initialId, host);
      if (camera !== request) { stream.getTracks().forEach(track => track.stop()); return; }
      const cameras = await listCameras();
      if (camera !== request) { stream.getTracks().forEach(track => track.stop()); return; }
      let track = stream.getVideoTracks()[0];
      let activeId = track?.getSettings?.().deviceId || initialId;
      const activeLabel = track?.label || cameras.find(device => device.deviceId === activeId)?.label || "";
      const hasSaved = !!savedId && cameras.some(device => device.deviceId === savedId);
      if (host && !selectedId && !hasSaved && cameras.length > 1 && cameraScore(activeLabel) < 0) {
        const betterId = preferredCamera(cameras, "", true);
        if (betterId && betterId !== activeId) {
          try {
            const better = await openCamera(betterId, host);
            if (camera !== request) {
              stream.getTracks().forEach(t => t.stop());
              better.getTracks().forEach(t => t.stop());
              return;
            }
            stream.getTracks().forEach(t => t.stop());
            stream = better;
            track = stream.getVideoTracks()[0];
            activeId = track?.getSettings?.().deviceId || betterId;
          } catch { }
        }
      }
      ui.cameras = cameras.map((device, index) => ({
        id: device.deviceId,
        label: device.label || "Camera " + (index + 1),
      }));
      ui.cameraId = cameras.some(device => device.deviceId === activeId) ? activeId : (ui.cameras[0]?.id ?? "");
      ui.camera = "live";
      video.srcObject = stream;
      await video.play();
      if (camera !== request) return;
      problem = "QR scanner unavailable. Paste a code below.";
      readQR = await createReader();
      if (camera !== request) return;
    } catch {
      if (camera !== request) return;
      stopCamera();
      ui.notice = problem;
      ui.manual = true;
      return;
    }
    let attempt = 0;
    while (camera === request) {
      const side = Math.min(video.videoWidth, video.videoHeight);
      if (side && video.readyState >= 2) {
        const n = Math.round(Math.min(side, MAX_QR_SIDE) * [1, .85, .7][attempt++ % 3]);
        let result = null;
        try {
          canvas.width = canvas.height = n;
          ctx.drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side, 0, 0, n, n);
          const frame = ctx.getImageData(0, 0, n, n);
          try {
            result = readQR(frame);
          } catch (error) {
            console.warn("[vit remote] QR frame skipped", error);
            readQR = await createReader();
            if (camera !== request) return;
          }
        } catch (error) {
          console.warn("[vit remote] Camera frame skipped", error);
        }
        if (result) {
          const raw = String.fromCharCode(...result);
          if (!host && isHttpUrl(raw) && isOfferFragment(stripUrlHash(raw))) { accept(raw); return; }
          const prefix = /^vit1:(offer|answer):[a-f\d]{16}:/.exec(raw)?.[0];
          if (prefix) { accept(prefix + btoa(raw.slice(prefix.length))); return; }
        }
      }
      await new Promise(resolve => setTimeout(resolve, 130));
    }
  }
  document.defaultView.addEventListener("pagehide", close);
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopCamera(); });
  return { start, close, accept };
}
