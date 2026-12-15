// Unified player bootstrap for Standalone (typst c) and Hosted Web deployments.
// Resolves the deck Source (HTTP / ?src= / file:// / Hosted drag-and-drop /
// speaker mirror), loads manifest.json (+ optional notes.html), synthesizes the
// deck DOM and safe View Transition stylesheet, then starts frames, hoist,
// remote entry hook, and runtime.
import { buildRulesCss, buildTokensCss, DEFAULTS, TRAIL_FRAME_MS } from "./transitions.js";
import { parseNotesDocument } from "./sanitize.js";
import { filesFromInput } from "./local.js";
import {
  createHttpSource, createLocalSource, createMirrorSource, flattenSteps, parseSrcUrl, resolveHttpBase
} from "./source.js";
import { initFrames } from "./frames.js";
import { initHoist } from "./hoist.js";
import { initRuntime } from "./runtime.js";
import { initRemoteEntry } from "./remote/entry.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const svgEl = (tag, attrs = {}) => {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};
const el = (tag, attrs = {}, text) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v != null) node.setAttribute(k, v);
  }
  if (text != null) node.textContent = text;
  return node;
};

let baseCssCache = null;
function applyStylesheet(manifest, notesCss = "") {
  let style = document.getElementById("vit-style");
  if (!style) {
    style = document.head.appendChild(document.createElement("style"));
    style.id = "vit-style";
  }
  if (baseCssCache === null) baseCssCache = style.textContent;
  style.textContent = buildTokensCss(manifest) + baseCssCache + buildRulesCss(manifest.rules) + notesCss;
}

function resolveControllerUrl(manifest) {
  if (manifest.remote === false) return false;
  if (manifest.remote === "offline") return "offline";
  if (__VIT_HOSTED__) return new URL("/remote/", location.origin).href;
  return manifest.remote;
}

function hydrateDeckDom(manifest, mirror) {
  document.title = manifest.title || "vit";
  const allSteps = flattenSteps(manifest);
  const controller = resolveControllerUrl(manifest);
  const deckAttrs = {
    class: "vit-deck",
    "data-steps": allSteps.join(" "),
    "data-duration": String(manifest.duration),
    "data-easing": manifest.easing.join(" "),
    "data-theme": manifest.theme,
    "data-version": manifest.version,
    "data-build": manifest.build,
  };
  if (typeof controller === "string" && controller !== "offline") {
    deckAttrs["data-controller"] = controller;
  }
  if (manifest.pdf !== null) deckAttrs["data-pdf"] = manifest.pdf;

  const deck = el("div", deckAttrs);
  for (const page of manifest.pages) {
    const group = el("div", { class: "vit-group" });
    for (const frame of page.frames) {
      const section = el("section", {
        class: "vit-slide",
        ...(frame.transition ? { "data-transition": frame.transition } : {}),
      });
      section.append(el("div", { class: "vit-page", "data-src": frame.src }));
      group.append(section);
    }
    deck.append(group);
  }
  deck.append(el("div", { class: "vit-reach" }));

  const pane = el("div", { class: "vit-pane" });
  pane.append(svgEl("svg", { class: "vit-plate", "aria-hidden": "true" }), deck);

  const nodes = [pane];
  if (!mirror) {
    const rail = el("div", { class: "vit-rail" });
    manifest.pages.forEach((page, index) => {
      const thumb = el("div", { class: "vit-thumb" });
      const cap = el("div", { class: "vit-cap" });
      cap.append(el("b", {}, String(index + 1)), el("span", {}, page.title));
      thumb.append(cap, svgEl("svg", { class: "vit-stand", "aria-hidden": "true" }));
      const positions = page.frames.reduce((sum, frame) => sum + (frame.steps || 0) + 1, 0);
      if (positions >= 2) {
        const dots = el("div", { class: "vit-dots" });
        for (let p = 0; p < positions; p++) dots.append(el("i", { title: `Step ${p + 1}` }));
        thumb.append(dots);
      }
      rail.append(thumb);
    });
    const trail = svgEl("svg", { class: "vit-trail", "aria-hidden": "true" });
    const segments = Math.max(64, Math.ceil((manifest.laser?.trail ?? DEFAULTS.laser.trail) / TRAIL_FRAME_MS));
    for (let i = 0; i < segments; i++) trail.append(svgEl("path"));
    nodes.push(
      rail,
      el("div", { class: "vit-grip", "data-grip": "rail", role: "separator", "aria-orientation": "vertical" }),
      el("div", { class: "vit-grip", "data-grip": "notes", role: "separator", "aria-orientation": "horizontal" }),
      el("div", { class: "vit-notes" }),
      trail,
      svgEl("svg", { class: "vit-strokes", "aria-hidden": "true" }),
      el("div", { class: "vit-laser" }),
    );
  }
  document.body.prepend(...nodes);
}

async function launchWithSource(source, mirror) {
  const manifest = await source.manifest();
  let notesMap = new Map(), notesCss = "";
  if (manifest.notes && !mirror) {
    try {
      ({ notes: notesMap, css: notesCss } = parseNotesDocument(await source.text(manifest.notes, { needed: true })));
    } catch (error) {
      console.error(`[vit] speaker notes did not load (${error.message})`);
    }
  }
  window.vitManifest = manifest;
  window.vitMarks = manifest.marks;
  window.vitRegions = manifest.regions;
  window.vitPictures = manifest.pictures;
  applyStylesheet(manifest, notesCss);
  hydrateDeckDom(manifest, mirror);
  initFrames(manifest, source);
  initHoist(manifest);
  const remoteConfig = !mirror && manifest.remote !== false
    ? { controllerURL: resolveControllerUrl(manifest), offline: manifest.remote === "offline" }
    : null;
  initRuntime(manifest, notesMap, vit => {
    if (remoteConfig) initRemoteEntry(vit, remoteConfig);
  });
}

function registerPwa() {
  if (!__VIT_PWA__ || location.protocol === "file:" || !navigator.serviceWorker) return;
  navigator.serviceWorker.register("./sw.js").catch(() => { });
}

function requestUserSource(initialError = "") {
  const controller = {
    mode: __VIT_HOSTED__ ? "hosted" : "file",
    error: initialError,
    async openFiles(input) {
      const fileMap = input instanceof Map ? input : filesFromInput(input);
      const result = await createLocalSource(fileMap);
      if (result.missing) return `Missing ${result.missing}. Choose the folder containing manifest.json.`;
      if (result.error) return result.error;
      window.vitOpen = null;
      await launchWithSource(result.source, false);
      return "";
    },
    openUrl(rawUrl) {
      if (!__VIT_HOSTED__) return "Remote URLs are only available in the hosted player.";
      try {
        const parsed = parseSrcUrl(rawUrl);
        if (!parsed) return "Enter a deck URL.";
        const next = new URL(location.href);
        next.searchParams.set("src", parsed.href);
        next.hash = "";
        location.assign(next.href);
        return "";
      } catch (error) {
        return error.message || "Enter a valid deck URL.";
      }
    },
  };
  window.vitOpen = controller;
  document.dispatchEvent(new CustomEvent("vit:need-source", { detail: controller }));
}

async function boot() {
  const mirror = window.name.startsWith("vit-mirror");
  if (!mirror) registerPwa();

  const mirrorLocal = mirror && parent !== window && (
    location.protocol === "file:" || new URLSearchParams(location.search).has("vit-local")
  );
  if (mirrorLocal) {
    try {
      await launchWithSource(await createMirrorSource(), true);
    } catch (error) {
      console.error("[vit] mirror source failed:", error);
    }
    return;
  }

  let base = null;
  try {
    base = resolveHttpBase();
  } catch (error) {
    if (!mirror) requestUserSource(error.message);
    return;
  }

  if (base) {
    try {
      await launchWithSource(createHttpSource(base), mirror);
    } catch (error) {
      console.error("[vit] failed to load deck:", error);
      if (!mirror && __VIT_HOSTED__) {
        requestUserSource(`Could not load deck from ${base.href}: ${error.message}`);
      }
    }
    return;
  }

  if (!mirror) requestUserSource();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => { boot(); }, { once: true });
} else {
  boot();
}
