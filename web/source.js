// Deck data sources: HTTP Source (current directory or Hosted ?src=) and
// Local File Source (file:// folder picker, Hosted drag-and-drop / directory
// picker, or speaker mirror MessageChannel). Both start from manifest.json.
import { normalizeRelPath, requestMirrorFiles } from "./local.js";

const SAFE_REMOTE_URL = /^https:\/\/[^/?#@\s]+(?:\/[^?#\s]*)?$/;

export function parseManifest(raw) {
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!data || typeof data !== "object" || data.schema !== 1 || !Array.isArray(data.pages)) {
    throw new Error("Invalid manifest.json (expected schema 1 with pages).");
  }
  const pages = data.pages.map(page => ({
    title: typeof page?.title === "string" ? page.title : "",
    frames: Array.isArray(page?.frames) ? page.frames.map(frame => {
      const src = normalizeRelPath(frame?.src);
      if (!src) throw new Error(`Invalid frame path in manifest.json: ${frame?.src}`);
      return {
        src,
        transition: typeof frame?.transition === "string" && frame.transition ? frame.transition : null,
        steps: Number.isInteger(frame?.steps) && frame.steps >= 0 ? frame.steps : 0,
      };
    }) : [],
  }));
  const notes = data.notes ? normalizeRelPath(data.notes) : null;
  let remote = false;
  if (data.remote === "offline") remote = "offline";
  else if (typeof data.remote === "string" && SAFE_REMOTE_URL.test(data.remote)) remote = data.remote;
  return {
    schema: 1,
    title: typeof data.title === "string" ? data.title : "vit",
    version: typeof data.version === "string" ? data.version : "",
    build: typeof data.build === "string" ? data.build : "",
    theme: data.theme === "dark" || data.theme === "light" ? data.theme : "auto",
    duration: Number.isFinite(Number(data.duration)) ? Number(data.duration) : 700,
    easing: Array.isArray(data.easing) && data.easing.length === 4 && data.easing.every(Number.isFinite)
      ? data.easing : [0.32, 0.72, 0, 1],
    laser: {
      ink: typeof data.laser?.ink === "string" ? data.laser.ink : "#ff3c3c",
      size: Number.isFinite(Number(data.laser?.size)) ? Number(data.laser.size) : 32,
      trail: Number.isFinite(Number(data.laser?.trail)) ? Number(data.laser.trail) : 400,
    },
    pdf: data.pdf === null || data.pdf === undefined ? null : String(data.pdf),
    remote,
    notes,
    pages,
    marks: data.marks && typeof data.marks === "object" ? data.marks : {},
    regions: data.regions && typeof data.regions === "object" ? data.regions : {},
    pictures: data.pictures && typeof data.pictures === "object" ? data.pictures : {},
    plays: data.plays && typeof data.plays === "object" ? data.plays : {},
    rules: Array.isArray(data.rules) ? data.rules : [],
  };
}

export function requiredPaths(manifest) {
  const paths = new Set(["manifest.json"]);
  for (const page of manifest.pages) {
    for (const frame of page.frames) paths.add(frame.src);
  }
  for (const names of Object.values(manifest.pictures)) {
    for (const name of names ?? []) {
      const path = normalizeRelPath("assets/" + name);
      if (path) paths.add(path);
    }
  }
  if (manifest.notes) paths.add(manifest.notes);
  return paths;
}

export function parseSrcUrl(input) {
  const trimmed = String(input ?? "").trim();
  if (!trimmed) return null;
  let url;
  try {
    url = new URL(trimmed, location.href);
  } catch {
    throw new Error("Enter a valid deck URL.");
  }
  const localHttp = url.protocol === "http:" && (
    url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.origin === location.origin
  );
  if (url.protocol !== "https:" && !localHttp) {
    throw new Error("Deck URL must use https:// (or http://localhost).");
  }
  if (url.username || url.password) throw new Error("Deck URL must not include credentials.");
  url.hash = "";
  url.search = "";
  if (url.pathname.endsWith("/manifest.json")) {
    url.pathname = url.pathname.slice(0, -"manifest.json".length);
  } else if (url.pathname.endsWith("/index.html")) {
    url.pathname = url.pathname.slice(0, -"index.html".length);
  } else if (!url.pathname.endsWith("/")) {
    url.pathname += "/";
  }
  return url;
}

export function resolveHttpBase() {
  if (__VIT_HOSTED__) {
    const src = new URLSearchParams(location.search).get("src");
    return src ? parseSrcUrl(src) : null;
  }
  if (location.protocol === "file:") return null;
  return new URL("./", location.href);
}

export function createHttpSource(baseURL) {
  const base = new URL(baseURL);
  let cachedManifest;
  const fetchText = async (path, needed = false) => {
    const safe = normalizeRelPath(path);
    if (!safe) throw new Error(`Invalid relative path: ${path}`);
    const target = new URL(safe, base);
    const response = await fetch(target.href, { priority: needed ? "high" : "low" });
    if (!response.ok) throw new Error(`${safe}: ${response.status} ${response.statusText}`);
    return response.text();
  };
  return {
    kind: "http",
    baseURL: base,
    manifest() {
      return (cachedManifest ??= fetchText("manifest.json", true).then(parseManifest));
    },
    text: (path, { needed = false } = {}) => fetchText(path, needed),
  };
}

// Validate a Map<path, File> against manifest.json and retain only referenced files
// (plus optional PDF beside manifest.json). Returns { source } or { missing }.
export async function createLocalSource(fileMap) {
  const manifestFile = fileMap.get("manifest.json");
  if (!manifestFile) return { missing: "manifest.json" };
  let manifest;
  try {
    manifest = parseManifest(await manifestFile.text());
  } catch (error) {
    return { error: error.message || "Invalid manifest.json" };
  }
  const needed = requiredPaths(manifest);
  const retained = new Map();
  for (const path of needed) {
    const file = fileMap.get(path);
    if (!file) return { missing: path };
    retained.set(path, file);
  }
  const pdfPath = manifest.pdf === "" ? "index.pdf" : (manifest.pdf ? normalizeRelPath(manifest.pdf) : null);
  if (pdfPath && fileMap.has(pdfPath)) retained.set(pdfPath, fileMap.get(pdfPath));
  return {
    source: {
      kind: "local",
      baseURL: null,
      localFiles: Promise.resolve(retained),
      manifest: () => Promise.resolve(manifest),
      async text(path) {
        const safe = normalizeRelPath(path);
        const file = safe && retained.get(safe);
        if (!file) throw new Error(`Missing local file: ${path}`);
        return file.text();
      },
      blob(path) {
        const safe = normalizeRelPath(path);
        return Promise.resolve((safe && retained.get(safe)) || null);
      },
    },
  };
}

export async function createMirrorSource() {
  const files = await requestMirrorFiles();
  const result = await createLocalSource(files);
  if (!result.source) throw new Error(result.error || `Missing ${result.missing}`);
  return result.source;
}
