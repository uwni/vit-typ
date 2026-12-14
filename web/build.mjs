// Maintainer step. Ship one classic script for the phone, the desktop
// rehearsal window and the deck's on-demand WebRTC host.
import { build } from "esbuild";
import sveltePlugin from "esbuild-svelte";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = path => readFileSync(join(root, path), "utf8");
const source = file => read("web/remote/" + file);

// Both entry points run standalone, including in a file:// window.
export async function uiOptions() {
  const theme = "web/ui/theme.css";
  const { css } = await postcss([tailwind({ base: root, optimize: true })])
    .process(read(theme), { from: join(root, theme) });
  const font = readFileSync(join(root, "node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2"));
  const face = "@font-face{font-family:Geist;font-style:normal;font-weight:100 900;font-display:swap;" +
    "src:url(data:font/woff2;base64," + font.toString("base64") + ") format('woff2')}";
  const licenses = [
    "web/ui/LICENSE.md", "node_modules/svelte/LICENSE.md", "node_modules/bits-ui/LICENSE",
    "node_modules/svelte-toolbelt/LICENSE", "node_modules/runed/LICENSE", "node_modules/clsx/license",
    "node_modules/tailwind-variants/LICENSE", "node_modules/tailwind-merge/LICENSE.md",
    "node_modules/@lucide/svelte/LICENSE",
    "node_modules/tailwindcss/LICENSE", "node_modules/@fontsource-variable/geist/LICENSE",
  ].map(path => path.replace("node_modules/", "") + "\n" + read(path));
  return {
    conditions: ["svelte", "browser", "production"],
    supported: { "template-literal": false },
    define: { __VIT_UI_STYLE__: JSON.stringify(face + css) },
    plugins: [
      sveltePlugin({ compilerOptions: { css: "injected", dev: false, discloseVersion: false } }),
      // esbuild folds named constants across modules. esm-env's re-exported
      // defaults would keep Svelte's development diagnostics in both apps.
      {
        name: "production-browser",
        setup(build) {
          build.onLoad({ filter: /[/\\]esm-env[/\\]index\.js$/ }, () => ({
            contents: "export const DEV = false, BROWSER = true, NODE = false;",
          }));
        },
      },
    ],
    banner: { js: "/* shadcn-svelte and UI dependencies\n" + licenses.join("\n") + "\n*/" },
    legalComments: "none",
  };
}

export async function buildController(web, ui) {
  // A file:// deck cannot fetch a separate WASM file. Keep the decoder
  // compressed inside the optional controller until a camera scan starts.
  const reader = deflateSync(readFileSync(join(root, "web/remote/qr/reader.wasm")), { level: 9 });
  const { outputFiles } = await build({
    ...ui,
    absWorkingDir: root, entryPoints: ["web/remote/install.js"],
    define: { ...ui.define, __VIT_QR_WASM__: JSON.stringify(reader.toString("base64")) },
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
  // The worker ships with the bundle, but never caches itself.
  const version = createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 12);
  files["sw.js"] = source("sw.js").replace("__VERSION__", version)
    .replace("__PRECACHE__", JSON.stringify(Object.keys(files)));
  const directory = join(web, "controller");
  mkdirSync(directory, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
  writeFileSync(join(web, "controller.json"), JSON.stringify(Object.keys(files)) + "\n");
}
