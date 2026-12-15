// Desktop host-only pairing entry (compiled to classic IIFE `remote.js`).
// Contains Pair UI, WebRTC host, signaling client, QR generator, and ZXing
// WASM fallback scanner — excludes phone controller UI and sensor modules.
export { pairing } from "./host.js";
