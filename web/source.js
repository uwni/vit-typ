// Deck data sources: HTTP Source (current directory or Hosted ?src=) and
// Local File Source (file:// folder picker, Hosted drag-and-drop / directory
// picker, or speaker mirror MessageChannel). Both start from manifest.json.
import { normalizeRelPath } from "./local.js";
import { isLocalHttp } from "./remote/protocol.js";
import { DEFAULTS, finiteNumber, validEasing } from "./transitions.js";

export const DEFAULT_PDF = "index.pdf";
export const assetPath = name => "assets/" + name;
export const resolvePdfPath = raw => (raw === "" ? DEFAULT_PDF : (raw ? normalizeRelPath(raw) : null));

// Parse "#page" or "#page.pos" into 0-based { page, position } (null when absent/invalid).
export function parseHash(hash) {
  const match = /^#(\d+)(?:\.(\d+))?$/.exec(hash ?? "");
  if (!match) return null;
  return {
    page: Math.max(parseInt(match[1], 10) - 1, 0),
    position: match[2] ? Math.max(parseInt(match[2], 10) - 1, 0) : 0,
  };
}

// Resolve the opening frame index straight from manifest.json before runtime init.
export function positionForHash(manifest, hash) {
  const parsed = parseHash(hash);
  if (!parsed || !manifest.pages.length) return { frame: 0, at: 0 };
  const targetPage = Math.min(parsed.page, manifest.pages.length - 1);
  let base = 0;
  for (let i = 0; i < targetPage; i++) base += manifest.pages[i].frames.length;
  const frames = manifest.pages[targetPage].frames;
  let offset = parsed.position;
  for (let i = 0; i < frames.length; i++) {
    const span = (frames[i].steps || 0) + 1;
    if (offset < span || i === frames.length - 1) return { frame: base + i, at: Math.min(offset, span - 1) };
    offset -= span;
  }
  return { frame: base, at: 0 };
}

export const frameForHash = (manifest, hash) => positionForHash(manifest, hash).frame;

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
  if (!pages.length || pages.some(page => !page.frames.length)) {
    throw new Error("The deck has an empty page or no slides.");
  }
  const notes = data.notes ? normalizeRelPath(data.notes) : null;
  const remote = data.remote === true;
  return {
    schema: 1,
    title: typeof data.title === "string" ? data.title : "vit",
    version: typeof data.version === "string" ? data.version : "",
    build: typeof data.build === "string" ? data.build : "",
    theme: data.theme === "dark" || data.theme === "light" ? data.theme : "auto",
    duration: finiteNumber(data.duration, DEFAULTS.duration),
    easing: validEasing(data.easing),
    laser: {
      ink: typeof data.laser?.ink === "string" ? data.laser.ink : DEFAULTS.laser.ink,
      size: finiteNumber(data.laser?.size, DEFAULTS.laser.size),
      trail: finiteNumber(data.laser?.trail, DEFAULTS.laser.trail),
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
      const path = normalizeRelPath(assetPath(name));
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
  const localHttp = isLocalHttp(url) || (url.protocol === "http:" && url.origin === location.origin);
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

export function resolveHttpSource(app, credentials) {
  if (app) {
    const params = new URLSearchParams(location.search);
    const base = parseSrcUrl(params.get("src"));
    return base && createHttpSource(base, { credentials: params.get("credentials") ?? "same-origin" });
  }
  if (location.protocol === "file:") return null;
  return createHttpSource(new URL("./", location.href), { credentials });
}

export function createHttpSource(baseURL, { cache, credentials } = {}) {
  const base = new URL(baseURL);
  const controller = new AbortController();
  const { signal } = controller;
  let cachedManifest;
  const fetchText = async (path, { needed = false, retry = false, timeout = 0 } = {}) => {
    const safe = normalizeRelPath(path);
    if (!safe) throw new Error(`Invalid relative path: ${path}`);
    const target = new URL(safe, base);
    const requestSignal = timeout && AbortSignal.any && AbortSignal.timeout
      ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : signal;
    if (target.origin !== base.origin || !target.pathname.startsWith(base.pathname))
      throw new Error(`Invalid deck path: ${path}`);
    const response = await fetch(target.href, {
      credentials, priority: needed ? "high" : "low", cache: retry ? "no-store" : cache, signal: requestSignal,
    });
    if (!response.ok) throw new Error(`${safe}: ${response.status} ${response.statusText}`);
    return response.text();
  };
  return {
    kind: "http",
    baseURL: base,
    credentials,
    signal,
    cancel: () => controller.abort(),
    manifest() {
      return (cachedManifest ??= fetchText("manifest.json", { needed: true }).then(parseManifest));
    },
    text: fetchText,
  };
}

// Validate a Map<path, File> against manifest.json and retain only referenced files
// (plus optional PDF beside manifest.json). Returns { source }, { missing }, or { error }.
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
  const pdfPath = resolvePdfPath(manifest.pdf);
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

export async function createMirrorSource({ base, credentials, files }) {
  if (base) return createHttpSource(parseSrcUrl(base), { credentials });
  const result = await createLocalSource(files);
  if (!result.source) throw new Error(result.error || `Missing ${result.missing}`);
  return result.source;
}
