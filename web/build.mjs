// Maintainer step. Ship one classic script for the phone and the deck's
// on-demand WebRTC host.
import { build as viteBuild } from "vite";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = path => readFileSync(join(root, path), "utf8");
const source = file => read("web/remote/" + file);

const fontTypes = { ".woff2": "font/woff2", ".woff": "font/woff" };
const inlineUrls = (css, from) => css.replace(/url\((['"]?)([^'")]+)\1\)/g, (match, _, href) => {
  if (/^(?:data:|https?:|#)/.test(href)) return match;
  const file = resolve(dirname(from), href);
  const type = fontTypes[extname(file).toLowerCase()];
  if (!type) return match;
  try {
    return `url("data:${type};base64,${readFileSync(file).toString("base64")}")`;
  } catch {
    return match;
  }
});

const viteBase = {
  root,
  configFile: join(root, "vite.config.ts"),
  publicDir: false,
  mode: "production",
  logLevel: "warn",
  build: {
    emptyOutDir: false,
    copyPublicDir: false,
    minify: true,
    cssMinify: true,
    chunkSizeWarningLimit: 1000,
    sourcemap: false,
    reportCompressedSize: false,
    target: "es2022",
  },
};

// Both entry points run standalone, including in a file:// window.
export async function uiOptions() {
  const theme = "web/ui/theme.css";
  const { css } = await postcss([tailwind({ base: root, optimize: true })])
    .process(read(theme), { from: join(root, theme) });
  const style = inlineUrls(css, join(root, theme));
  const font = readFileSync(join(root, "node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2"));
  const face = "@font-face{font-family:Geist;font-style:normal;font-weight:100 900;font-display:swap;" +
    "src:url(data:font/woff2;base64," + font.toString("base64") + ") format('woff2')}";
  const licenses = [
    "web/ui/LICENSE.md", "node_modules/svelte/LICENSE.md", "node_modules/bits-ui/LICENSE",
    "node_modules/svelte-toolbelt/LICENSE", "node_modules/runed/LICENSE", "node_modules/clsx/license",
    "node_modules/tailwind-variants/LICENSE", "node_modules/tailwind-merge/LICENSE.md",
    "node_modules/@lucide/svelte/LICENSE",
    "node_modules/cn/LICENSE", "node_modules/shadcn-svelte/LICENSE.md", "node_modules/tw-animate-css/LICENSE",
    "node_modules/tailwindcss/LICENSE", "node_modules/@fontsource-variable/geist/LICENSE",
  ].map(path => path.replace("node_modules/", "") + "\n" + read(path));
  return {
    define: { __VIT_UI_STYLE__: JSON.stringify(face + style) },
    banner: "/*! shadcn-svelte and UI dependencies\n" + licenses.join("\n") + "\n*/",
  };
}

export async function buildScript(directory, entry, file, options = {}) {
  await viteBuild({
    ...viteBase,
    define: options.define,
    build: {
      ...viteBase.build,
      outDir: directory,
      rollupOptions: {
        checks: { bundlerTimings: false },
        preserveEntrySignatures: "strict",
        input: join(root, entry),
        output: {
          format: "iife",
          name: options.name,
          charset: "ascii",
          entryFileNames: file,
          banner: options.banner,
          comments: { legal: true },
        },
      },
    },
  });
}

export async function buildStylesheet(directory) {
  await viteBuild({
    ...viteBase,
    build: {
      ...viteBase.build,
      outDir: directory,
      minify: false,
      rollupOptions: {
        checks: { bundlerTimings: false },
        preserveEntrySignatures: "strict",
        input: join(root, "web/deck.css"),
        output: {
          format: "es",
          assetFileNames: "web/[name][extname]",
        },
      },
    },
  });
}

export async function buildController(web, ui) {
  // A file:// deck cannot fetch a separate WASM file. Keep the decoder
  // compressed inside the optional controller until a camera scan starts.
  const reader = deflateSync(readFileSync(join(root, "web/remote/qr/reader.wasm")), { level: 9 });
  const licenses = [
    "ZXing-C++ 3.2.2 (QR reader compiled to WebAssembly)",
    "https://github.com/zxing-cpp/zxing-cpp", source("qr/LICENSE"),
    "qrcode-generator (bundled and minified)",
    read("LICENSE").replace("2026 choei", "2009 Kazuhiko Arase"),
  ].join("\n");
  await viteBuild({
    ...viteBase,
    define: { ...ui.define, __VIT_QR_WASM__: JSON.stringify(reader.toString("base64")) },
    build: {
      ...viteBase.build,
      outDir: web,
      rollupOptions: {
        checks: { bundlerTimings: false },
        preserveEntrySignatures: "strict",
        input: join(root, "web/remote/install.js"),
        output: {
          format: "iife",
          name: "vitRemote",
          charset: "ascii",
          entryFileNames: "controller/app.js",
          banner: `/*!\n${licenses}\n*/\n${ui.banner}`,
          comments: { legal: true },
        },
      },
    },
  });
  const files = {
    "app.js": readFileSync(join(web, "controller/app.js"), "utf8"),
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
  return version;
}
