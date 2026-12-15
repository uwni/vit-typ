// Camera discovery, virtual/continuity camera deprioritization, and user
// preference persistence for desktop and phone QR scanning.

const CAMERA_KEY = "vit-remote-camera";
const VIRTUAL_CAMERA = /\b(obs|virtual|snap|manycam|camtwist|mmhmm|epoccam|iriun|droidcam|ndi|screen|dummy)\b/i;
const CONTINUITY_CAMERA = /\b(iphone|ipad|continuity|desk view)\b/i;
const BUILTIN_CAMERA = /\b(facetime|built-in|integrated|macbook|imac|studio display)\b/i;

export function readCameraPref() {
  try { return localStorage.getItem(CAMERA_KEY) || ""; } catch { return ""; }
}

export function saveCameraPref(id) {
  try {
    if (id) localStorage.setItem(CAMERA_KEY, id);
    else localStorage.removeItem(CAMERA_KEY);
  } catch { }
}

export function cameraScore(label) {
  if (!label) return 0;
  if (VIRTUAL_CAMERA.test(label)) return -100;
  if (CONTINUITY_CAMERA.test(label)) return -20;
  if (BUILTIN_CAMERA.test(label)) return 20;
  return 10;
}

export function preferredCamera(cameras, savedId, avoidVirtual) {
  if (savedId && cameras.some(item => item.deviceId === savedId)) return savedId;
  if (!avoidVirtual) return "";
  let best = null, bestScore = -Infinity;
  for (const item of cameras) {
    const score = cameraScore(item.label);
    if (score > bestScore) { best = item; bestScore = score; }
  }
  return bestScore > 0 ? best.deviceId : "";
}

export async function listCameras() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  try {
    return (await navigator.mediaDevices.enumerateDevices())
      .filter(device => device.kind === "videoinput" && device.deviceId);
  } catch { return []; }
}

export async function openCamera(deviceId, host) {
  const base = { width: { ideal: 1280 } };
  if (deviceId) {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...base, deviceId: { exact: deviceId } } });
    } catch { }
  }
  return navigator.mediaDevices.getUserMedia({
    audio: false, video: { ...base, facingMode: { ideal: host ? "user" : "environment" } },
  });
}
