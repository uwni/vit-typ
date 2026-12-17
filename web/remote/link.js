import qr from "qrcode-generator";
import { MAX_QR_SIDE, createReader } from "./qr/reader.js";
import { mount } from "svelte";
import Pair from "./Pair.svelte";
import { applyTheme } from "../presenter.js";
import {
  cameraScore, listCameras, openCamera, preferredCamera, readCameraPref, saveCameraPref
} from "./camera.js";
import { isHttpUrl, isOfferFragment, stripUrlHash } from "./protocol.js";
import { createPairingSession } from "./session.js";
import styles from "./pair.css?raw";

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

// The dialog owns one pairing attempt and the optional camera preview.
export function pair(panel, { host, controllerURL, onOpen, onClose }) {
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
  let active, camera;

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
    stopCamera();
    session?.close();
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

  async function start() {
    close();
    ui.notice = "";
    if (!window.RTCPeerConnection || !window.CompressionStream || !window.DecompressionStream) {
      fail(new Error("This browser needs WebRTC and compression support."));
      return;
    }
    try {
      active = createPairingSession({
        host, controllerURL,
        onCode(text, signaling) {
          draw(code, text);
          ui.code = text;
          ui.signaling = signaling;
          ui.phase = "code";
        },
        onConnecting() {
          stopCamera();
          ui.input = ui.code = ui.notice = "";
          ui.signaling = false;
          ui.phase = "connecting";
        },
        onOpen(channel, fast) {
          stopCamera();
          ui.input = ui.code = ui.notice = "";
          ui.signaling = false;
          code.width = 0;
          ui.phase = "connected";
          onOpen(channel, fast);
        },
        onInvalid(error) { ui.notice = error.message || "Invalid code. Please scan again."; },
        onError: fail,
      });
    } catch (error) { fail(error); return; }
    await active.start();
  }

  function accept(text) {
    stopCamera();
    ui.notice = "";
    return active?.accept(text);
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
