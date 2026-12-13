/* An opt-in export of a compiled vit bundle. The controller is the only
   directory to install on a phone. The deck and its notes stay outside it. */
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = path => readFileSync(join(root, path), "utf8");
const source = file => read("remote/" + file);

// Keep the QR libraries' notices in both standalone files.
const licenses = [
  "jsQR (bundled and minified)", read("node_modules/jsqr/LICENSE"),
  "qrcode-generator (bundled and minified)",
  read("LICENSE").replace("2026 choei", "2009 Kazuhiko Arase"),
].join("\n");

async function script(name) {
  const { outputFiles } = await build({
    absWorkingDir: root, entryPoints: ["remote/" + name + ".js"],
    loader: { ".html": "text", ".css": "text" },
    bundle: true, minify: true, write: false, format: "iife", target: "es2022",
  });
  return `<script>/*\n${licenses}\n*/\n${outputFiles[0].text}</script>`;
}

function embed(bundle) {
  const html = readFileSync(join(bundle, "index.html"), "utf8");
  const paths = new Set([...html.matchAll(/data-src="(frames\/[\d.]+\.svg)"/g)].map(match => match[1]));
  const pictures = html.match(/<script>const vitPictures = (.*?);<\/script>/);
  const loader = '<script id="vit-frames">';
  if (!paths.size || !pictures || !html.includes(loader))
    throw new Error("Recompile the deck with the vit package built from this branch.");
  for (const name of Object.values(JSON.parse(pictures[1])).flat()) {
    if (!/^[\w.-]+\.svg$/.test(name)) throw new Error("Invalid picture name");
    paths.add("assets/" + name);
  }
  const files = Object.fromEntries([...paths].map(path => [path, readFileSync(join(bundle, path), "utf8")]));
  const data = JSON.stringify(files).replaceAll("<", "\\u003c");

  return html.replace(loader, () => `<script id="vit-archive" type="application/json">${data}</script>${loader}`);
}

export async function pack(bundle = resolve(root, "examples/tutorial"), out = resolve(root, "dist/remote")) {
  const controller = join(out, "controller");
  mkdirSync(controller, { recursive: true });
  const host = await script("host");
  const deck = embed(bundle).replace("</body>", () => host + "</body>");
  writeFileSync(join(out, "deck.html"), deck);

  const client = await script("install");
  const index = source("index.html").replace("</body>", () => client + "</body>");
  const manifest = source("manifest.webmanifest"), icon = source("icon.svg");
  const version = createHash("sha256").update(index + manifest + icon).digest("hex").slice(0, 12);
  for (const [name, text] of Object.entries({
    "index.html": index, "manifest.webmanifest": manifest, "icon.svg": icon,
    "sw.js": source("sw.js").replace("__VERSION__", version),
  })) writeFileSync(join(controller, name), text);
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = await pack(process.argv[2] && resolve(process.argv[2]));
  console.log("Mac     ", join(out, "deck.html"));
  console.log("Remote  ", join(out, "controller/index.html"));
}
