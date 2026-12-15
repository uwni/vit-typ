// Dual-target browser build for vit:
//   1. Standalone (typst/web/): single-file index.html + lazy desktop remote.js + deck.css
//   2. Hosted Web App (dist/web/): online player (/ + /sw.js) + phone remote PWA (/remote/ + /remote/sw.js) + _headers
// Depends solely on Node.js, Vite, and @uwni/tween — zero typst CLI required.
import { build as viteBuild } from "vite";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const root = fileURLToPath(new URL("../", import.meta.url));
export const WEB_OUT = join(root, "dist", "web");
export const STANDALONE_OUT = join(root, "typst", "web");
const read = path => readFileSync(join(root, path), "utf8");
const source = file => read("web/remote/" + file);
const tweenRead = file => readFileSync(fileURLToPath(import.meta.resolve(`@uwni/tween/${file}`)), "utf8");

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

const hash12 = content => createHash("sha256").update(content).digest("hex").slice(0, 12);
const escapeInlineScript = code => code.replace(/<\/script/gi, "<\\/script");

function qrAssets() {
  const reader = deflateSync(readFileSync(join(root, "web/remote/qr/reader.wasm")), { level: 9 });
  const licenses = [
    "ZXing-C++ 3.2.2 (QR reader compiled to WebAssembly)",
    "https://github.com/zxing-cpp/zxing-cpp", source("qr/LICENSE"),
    "qrcode-generator (bundled and minified)",
    read("LICENSE").replace("2026 choei", "2009 Kazuhiko Arase"),
  ].join("\n");
  return { wasmB64: reader.toString("base64"), licenses };
}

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
    "node_modules/tailwind-variants/LICENSE",
    "node_modules/@lucide/svelte/LICENSE",
    "node_modules/cn/LICENSE", "node_modules/shadcn-svelte/LICENSE.md",
    "node_modules/tailwindcss/LICENSE", "node_modules/@fontsource-variable/geist/LICENSE",
  ].map(path => path.replace("node_modules/", "") + "\n" + read(path));
  return {
    define: { __VIT_UI_STYLE__: JSON.stringify(face + style) },
    banner: "/*! shadcn-svelte and UI dependencies\n" + licenses.join("\n") + "\n*/",
  };
}

async function buildScript(directory, entry, file, options = {}) {
  await viteBuild({
    ...viteBase,
    define: options.define,
    build: {
      ...viteBase.build,
      outDir: directory,
      rollupOptions: {
        checks: { bundlerTimings: false },
        preserveEntrySignatures: "strict",
        input: resolve(root, entry),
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

async function buildCss(minify) {
  const scratch = mkdtempSync(join(tmpdir(), "vit-css-"));
  try {
    await viteBuild({
      ...viteBase,
      build: {
        ...viteBase.build,
        outDir: scratch,
        minify: false,
        cssMinify: minify,
        rollupOptions: {
          checks: { bundlerTimings: false },
          preserveEntrySignatures: "strict",
          input: join(root, "web/deck.css"),
          output: { format: "es", assetFileNames: "[name][extname]" },
        },
      },
    });
    return readFileSync(join(scratch, "deck.css"), "utf8");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function buildTweenRuntime() {
  // Concatenate waapi.js + paths.js + tween.js in one lexical scope so tween.js
  // sees `const tweenPaths` cleanly, then minify through Vite.
  const scratch = mkdtempSync(join(tmpdir(), "vit-tween-"));
  try {
    const combined = join(scratch, "tween-bundle.js");
    const rawJs = "(function(){\n"
      + tweenRead("waapi.js") + "\n"
      + tweenRead("paths.js") + "\n"
      + tweenRead("tween.js") + "\n})();\n";
    writeFileSync(combined, rawJs);
    await viteBuild({
      ...viteBase,
      build: {
        ...viteBase.build,
        outDir: scratch,
        rollupOptions: {
          checks: { bundlerTimings: false },
          input: combined,
          output: { format: "iife", charset: "ascii", entryFileNames: "tween.min.js" },
        },
      },
    });
    const css = tweenRead("tween.css")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\s+/g, " ")
      .replace(/\s*([{:;,}])\s*/g, "$1")
      .trim();
    return { js: readFileSync(join(scratch, "tween.min.js"), "utf8"), css };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function buildRemoteBundle(outDir, entry, file, ui, qr, defines) {
  await buildScript(outDir, entry, file, {
    name: "vitRemote",
    define: { ...ui.define, ...defines, __VIT_QR_WASM__: JSON.stringify(qr.wasmB64) },
    banner: `/*!\n${qr.licenses}\n*/\n${ui.banner}`,
  });
  return hash12(readFileSync(join(outDir, file), "utf8"));
}

async function buildPlayerScripts(outDir, { flags, remoteVersion, ui, tween }) {
  const scratch = mkdtempSync(join(tmpdir(), "vit-player-"));
  try {
    await buildScript(scratch, "web/boot.js", "player.js", {
      define: { ...flags, __VIT_REMOTE_VERSION__: JSON.stringify(remoteVersion) },
    });
    const playerJs = tween.js + "\n" + readFileSync(join(scratch, "player.js"), "utf8");
    await buildScript(outDir, "web/chrome.js", "chrome.js", {
      define: { ...ui.define, ...flags },
      banner: ui.banner,
    });
    return { playerJs, chromeJs: readFileSync(join(outDir, "chrome.js"), "utf8") };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const renderPlayerHtml = (head, body) => read("web/player.html")
  .replace("<!--__HEAD__-->", () => head)
  .replace("<!--__BODY__-->", () => body);

function writeServiceWorker(outDir, { cachePrefix, ignorePrefixes, files }) {
  const version = hash12(JSON.stringify(files.map(f => readFileSync(join(outDir, f), "utf8"))));
  const sw = read("web/sw.js")
    .replace("__CACHE_PREFIX__", () => cachePrefix)
    .replace("__VERSION__", () => version)
    .replace("__PRECACHE__", () => JSON.stringify(files))
    .replace("__IGNORE_PREFIXES__", () => JSON.stringify(ignorePrefixes));
  writeFileSync(join(outDir, "sw.js"), sw);
}

// Target 1: Prebuilt static assets packaged inside Typst (typst/web/).
// Writes:
//   web/index.html     static passthrough standalone single-file player
//   web/redirect.html  thin redirect shell for online player decks
//   web/remote.js      static passthrough lazy desktop pairing bundle
//   web/deck.css       unminified CSS read by typst/transitions.typ for --vit-* knobs
export async function buildStandalone(webDir, ui) {
  mkdirSync(webDir, { recursive: true });
  const qr = qrAssets();
  const [deckRefCss, deckMinCss, tween] = await Promise.all([
    buildCss(false),
    buildCss(true),
    buildTweenRuntime(),
  ]);
  writeFileSync(join(webDir, "deck.css"), deckRefCss);
  writeFileSync(join(webDir, "redirect.html"), read("web/redirect.html"));

  const flags = {
    __VIT_HOSTED__: "false",
    __VIT_PWA__: "false",
    __VIT_SIGNAL__: "false",
  };
  const remoteVersion = await buildRemoteBundle(webDir, "web/remote/host-entry.js", "remote.js", ui, qr, flags);

  const scratch = mkdtempSync(join(tmpdir(), "vit-standalone-"));
  try {
    const { playerJs, chromeJs } = await buildPlayerScripts(scratch, { flags, remoteVersion, ui, tween });
    const style = `<style id="vit-style">${tween.css}\n${deckMinCss}</style>`;
    const scripts = `<script id="vit-player">${escapeInlineScript(playerJs)}</script>\n<script id="vit-chrome">${escapeInlineScript(chromeJs)}</script>`;
    writeFileSync(join(webDir, "index.html"), renderPlayerHtml(style, scripts));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const HOSTED_HEADERS = `/*
  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https: wss: http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*; object-src 'none'; base-uri 'none'; frame-ancestors 'self'
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer

/remote/*
  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; object-src 'none'; base-uri 'none'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer

/sw.js
  Cache-Control: no-cache

/remote/sw.js
  Cache-Control: no-cache
`;

// Target 2: Hosted Web App (dist/web/) for Cloudflare Workers Static Assets
// or any static file server — zero hardcoded domains, zero inline scripts.
export async function buildWeb(outDir, ui) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(join(outDir, "remote"), { recursive: true });
  const qr = qrAssets();
  const [deckMinCss, tween] = await Promise.all([
    buildCss(true),
    buildTweenRuntime(),
  ]);

  const playerFlags = {
    __VIT_HOSTED__: "true",
    __VIT_PWA__: "true",
    __VIT_SIGNAL__: "true",
  };
  const remoteVersion = await buildRemoteBundle(outDir, "web/remote/host-entry.js", "remote.js", ui, qr, playerFlags);
  const { playerJs } = await buildPlayerScripts(outDir, { flags: playerFlags, remoteVersion, ui, tween });
  writeFileSync(join(outDir, "player.js"), playerJs);
  writeFileSync(join(outDir, "player.css"), tween.css + "\n" + deckMinCss);
  writeFileSync(join(outDir, "registry.json"), read("registry.json"));

  writeFileSync(join(outDir, "index.html"), renderPlayerHtml(
    '<link rel="stylesheet" href="player.css">',
    '<script id="vit-player" src="player.js" defer></script>\n<script id="vit-chrome" src="chrome.js" defer></script>',
  ));
  // Real same-origin shell for the Speaker View popup so Safari satisfies `frame-ancestors 'self'`.
  writeFileSync(join(outDir, "speaker.html"), '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Speaker view</title></head><body></body></html>');

  writeServiceWorker(outDir, {
    cachePrefix: "vit-player/",
    ignorePrefixes: ["api/", "remote/", "registry.json"],
    files: ["index.html", "speaker.html", "player.css", "player.js", "chrome.js", "remote.js"],
  });
  writeFileSync(join(outDir, "_headers"), HOSTED_HEADERS);

  // Phone Remote PWA under /remote/ (independent SW & manifest scope).
  const remoteDir = join(outDir, "remote");
  const phoneFlags = {
    __VIT_HOSTED__: "false",
    __VIT_PWA__: "true",
    __VIT_SIGNAL__: "true",
  };
  await buildRemoteBundle(remoteDir, "web/remote/install.js", "app.js", ui, qr, phoneFlags);
  for (const name of ["index.html", "manifest.webmanifest", "icon.svg"]) {
    writeFileSync(join(remoteDir, name), source(name));
  }
  writeServiceWorker(remoteDir, {
    cachePrefix: "vit-remote/",
    ignorePrefixes: ["api/", "registry.json"],
    files: ["app.js", "index.html", "manifest.webmanifest", "icon.svg"],
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ui = await uiOptions();
  const targetIdx = process.argv.indexOf("--target");
  const target = targetIdx >= 0 ? process.argv[targetIdx + 1] : "web";
  if (target === "web" || target === "all") {
    await buildWeb(WEB_OUT, ui);
    console.log("built dist/web");
  }
  if (target === "standalone" || target === "all") {
    await buildStandalone(STANDALONE_OUT, ui);
    console.log("built typst/web");
  }
}
