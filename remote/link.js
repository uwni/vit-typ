import qr from "qrcode-generator";
import { createReader } from "./qr/reader.js";
import markup from "./pair.html";
import styles from "./pair.css";

// Both directions carry the complete local description, including ICE
// candidates. Deflate keeps the QR code legible on a small phone screen.
async function encode(description, id) {
  const input = new Blob([description.sdp]).stream();
  const bytes = await new Response(input.pipeThrough(new CompressionStream("deflate"))).arrayBuffer();
  return ["vit1", description.type, id, btoa(String.fromCharCode(...new Uint8Array(bytes)))].join(":");
}

async function decode(text, type, expectedId) {
  const [version, kind, id, data] = text.trim().split(":");
  if (version !== "vit1" || kind !== type || !/^[a-f\d]{16}$/.test(id) || !data || data.length > 4096)
    throw new Error("Use the " + type + " code from vit remote.");
  if (expectedId && id !== expectedId) throw new Error("This reply belongs to an older session. Scan the new code.");
  const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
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

function draw(canvas, text) {
  const code = qr(0, "M");
  // Use binary mode for the compressed bytes. Base64 is only for copying.
  const split = text.lastIndexOf(":") + 1;
  code.addData(text.slice(0, split) + atob(text.slice(split)));
  code.make();
  const n = code.getModuleCount(), scale = 8;
  canvas.width = canvas.height = scale * (n + 8);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#080b11";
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

// A single session owns the camera, peer and channel. A late permission
// response or SDP operation must never resume a cancelled pairing.
export function pair(panel, { host, onOpen, onClose, onCode }) {
  const document = panel.ownerDocument;
  panel.classList.add("vit-pair");
  panel.innerHTML = '<style>' + styles + '</style>' + markup;
  const find = selector => panel.querySelector(selector);
  const title = find("h1"), hint = find(".hint"), notice = find(".notice");
  const code = find(".code"), input = find(".received textarea"), output = find(".sent textarea");
  const video = find("video"), scan = find(".scan"), retry = find(".retry");
  const action = host ? "Scan reply" : "Scan Mac code";
  let active, camera, timeout;

  function stopCamera() {
    camera = null;
    video.srcObject?.getTracks().forEach(track => track.stop());
    video.srcObject = null;
    video.hidden = true;
    scan.textContent = action;
  }

  function close() {
    const session = active;
    active = null;
    clearTimeout(timeout);
    stopCamera();
    session?.pc.close();
    output.value = input.value = "";
    code.width = 0;
    code.hidden = true;
    find("details").open = false;
    if (session?.connected) onClose();
  }

  function fail(error) {
    close();
    title.textContent = "Pair again";
    hint.textContent = "Keep both devices on the same network with the remote open.";
    notice.textContent = error.message || "Could not read the code. Try pairing again.";
    retry.hidden = false;
    scan.hidden = find("details").hidden = find(".devices").hidden = find(".reset").hidden = true;
  }

  async function showCode(session, description) {
    const text = await localCode(session.pc, description, session.id);
    if (session !== active) return;
    draw(code, text);
    output.value = text;
    code.hidden = find(".sent").hidden = find("details").hidden = false;
    scan.hidden = find(".received").hidden = !host;
    find(".devices").hidden = true;
    find(".reset").hidden = host;
    title.textContent = host ? "Pair a remote" : "Show this to your Mac";
    hint.textContent = host
      ? "Open vit remote on your phone or tablet. Scan this code there, then scan its reply here."
      : "Choose Scan reply on the Mac and hold this code in front of its camera.";
    onCode?.(text);
  }

  async function start() {
    close();
    retry.hidden = find(".sent").hidden = find(".reset").hidden = true;
    find(".devices").hidden = find("details").hidden = scan.hidden = host;
    find(".received").hidden = false;
    find(".copy").textContent = "Copy code";
    notice.textContent = "";
    title.textContent = host ? "Creating a code…" : "Pair with your Mac";
    hint.textContent = host ? "" : "Join the same Wi-Fi. Press R in the deck, then scan the code on the Mac.";
    if (!window.RTCPeerConnection || !window.CompressionStream || !window.DecompressionStream) {
      fail(new Error("This browser needs WebRTC and compression support."));
      return;
    }
    let session;
    try {
      const pc = new RTCPeerConnection({ iceServers: [] });
      session = active = { pc };
      const channel = pc.createDataChannel("vit", { negotiated: true, id: 0 });
      channel.binaryType = "arraybuffer";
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
        session.connected = true;
        input.value = output.value = "";
        code.width = 0;
        code.hidden = find("details").hidden = scan.hidden = find(".reset").hidden = true;
        title.textContent = "Remote connected";
        hint.textContent = "This device can change slides and see the current and next slide, and your notes.";
        onOpen(channel);
      };
      if (host) {
        session.id = crypto.getRandomValues(new Uint8Array(8)).reduce((s, n) => s + n.toString(16).padStart(2, "0"), "");
        await showCode(session, await pc.createOffer());
      }
    } catch (error) { if (!session || active === session) fail(error); }
  }

  async function accept(text) {
    const session = active;
    if (!session || session.busy) return;
    session.busy = true;
    stopCamera();
    notice.textContent = "";
    try {
      const { id, description } = await decode(text, host ? "answer" : "offer", session.id);
      if (active !== session) return;
      session.id = id;
      await session.pc.setRemoteDescription(description);
      if (active !== session || session.connected) return;
      input.value = "";
      scan.hidden = find("details").hidden = code.hidden = true;
      title.textContent = host ? "Connecting…" : "Preparing your reply…";
      hint.textContent = "";
      if (!host) await showCode(session, await session.pc.createAnswer());
      if (active !== session || session.connected) return;
      timeout = setTimeout(() => fail(new Error("Connection timed out. Guest Wi-Fi may block direct connections.")), host ? 20000 : 120000);
    } catch (error) {
      if (session !== active) return;
      if (session.pc.remoteDescription) fail(error);
      else {
        notice.textContent = error.message || "Invalid code. Please scan again.";
        session.busy = false;
      }
    }
  }

  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
  scan.onclick = async () => {
    if (camera) { stopCamera(); return; }
    const request = camera = {};
    let problem = "Allow camera access or paste a code below.";
    notice.textContent = "";
    scan.textContent = "Cancel scan";
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera unavailable");
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { facingMode: { ideal: host ? "user" : "environment" }, width: { ideal: 1280 } },
      });
      if (camera !== request) { stream.getTracks().forEach(track => track.stop()); return; }
      video.hidden = false;
      video.srcObject = stream;
      await video.play();
      if (camera !== request) return;
      problem = "QR scanner unavailable. Paste a code below.";
      const readQR = await createReader();
      let attempt = 0;
      while (camera === request) {
        const side = Math.min(video.videoWidth, video.videoHeight);
        if (side && video.readyState >= 2) {
          // Sampling the same grid at a different scale can recover a code
          // whose module edges fell on pixel boundaries on the first pass.
          const n = Math.round(Math.min(side, 960) * [1, .85, .7][attempt++ % 3]);
          canvas.width = canvas.height = n;
          ctx.drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side, 0, 0, n, n);
          const result = readQR(ctx.getImageData(0, 0, n, n));
          if (result) {
            const raw = String.fromCharCode(...result);
            const prefix = /^vit1:(offer|answer):[a-f\d]{16}:/.exec(raw)?.[0];
            if (prefix) { accept(prefix + btoa(raw.slice(prefix.length))); return; }
          }
        }
        await new Promise(resolve => setTimeout(resolve, 130));
      }
    } catch {
      if (camera !== request) return;
      stopCamera();
      notice.textContent = problem;
      find("details").open = true;
    }
  };
  find(".apply").onclick = () => accept(input.value);
  find(".copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText(output.value);
      find(".copy").textContent = "Copied";
    } catch { output.select(); notice.textContent = "Copy the selected text."; }
  };
  retry.onclick = find(".reset").onclick = start;
  document.defaultView.addEventListener("pagehide", close);
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopCamera(); });
  return { start, close, accept, get code() { return output.value; } };
}
