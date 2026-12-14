// Maintainer step. Ship one classic script for the phone, the desktop
// rehearsal window and the deck's on-demand WebRTC host.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = path => readFileSync(join(root, path), "utf8");
const source = file => read("remote/" + file);

export async function buildController(directory) {
  // A file:// deck cannot fetch a separate WASM file. Keep the decoder
  // compressed inside the optional controller until a camera scan starts.
  const reader = deflateSync(readFileSync(join(root, "remote/qr/reader.wasm")), { level: 9 });
  const { outputFiles } = await build({
    absWorkingDir: root, entryPoints: ["remote/install.js"],
    define: { __VIT_QR_WASM__: JSON.stringify(reader.toString("base64")) },
    loader: { ".html": "text", ".css": "text" },
    bundle: true, minify: true, write: false, format: "iife", globalName: "vitRemote", target: "es2022",
  });
  const licenses = [
    "ZXing-C++ 3.2.2 (QR reader compiled to WebAssembly)",
    "https://github.com/zxing-cpp/zxing-cpp", source("qr/LICENSE"),
    "qrcode-generator (bundled and minified)",
    read("LICENSE").replace("2026 choei", "2009 Kazuhiko Arase"),
  ].join("\n");
  const files = {
    "app.js": `/*\n${licenses}\n*/\n${outputFiles[0].text}`,
    "index.html": source("index.html").replace("</body>",
      '<script src="app.js"></script><script>vitRemote.install()</script>\n</body>'),
    "manifest.webmanifest": source("manifest.webmanifest"),
    "icon.svg": source("icon.svg"),
  };
  const version = createHash("sha256").update(Object.values(files).join("")).digest("hex").slice(0, 12);
  files["sw.js"] = source("sw.js").replace("__VERSION__", version);
  mkdirSync(directory, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
}
