// Standalone decks, online decks and the hosted player app share this entry.
// Resolve the deck source, prepare the initial view and start the session.
// Only the hosted app accepts ?src= and registers the player service worker.
import { buildRulesCss, buildTokensCss } from "./transitions.js";
import { parseNotesDocument } from "./sanitize.js";
import { requestPreview } from "./preview.js";
import { filesFromInput } from "./local.js";
import {
  createLocalSource, createMirrorSource, positionForHash, parseSrcUrl, resolveHttpSource
} from "./source.js";
import { createFrames } from "./frames.js";
import { watch } from "./watch.js";
import { createRuntime } from "./runtime.js";
import { createModel } from "./runtime/model.js";
import { nameMarks } from "./runtime/marks.js";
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

const player = document.currentScript ?? document.getElementById("vit-player");
const app = player.hasAttribute("data-app");
const controllerURL = player.dataset.controller ? new URL(player.dataset.controller, location.href).href : null;

// The pane, deck and rail are session event targets. Only their contents
// and the attributes owned by the manifest change between builds.
function createShell(mirror) {
  const style = document.getElementById("vit-style") ?? document.head.appendChild(el("style", { id: "vit-style" }));
  const baseCss = style.textContent;
  const pane = el("div", { class: "vit-pane" });
  const deck = el("div", { class: "vit-deck" });
  const plate = svgEl("svg", { class: "vit-plate", "aria-hidden": "true" });
  const rail = mirror ? null : el("div", { class: "vit-rail" });
  pane.append(plate, deck);
  const nodes = [pane];
  if (rail) {
    nodes.push(
      rail,
      el("div", { class: "vit-grip", "data-grip": "rail", role: "separator", "aria-orientation": "vertical" }),
      el("div", { class: "vit-grip", "data-grip": "notes", role: "separator", "aria-orientation": "horizontal" }),
      el("div", { class: "vit-notes" }),
      svgEl("svg", { class: "vit-trail", "aria-hidden": "true" }),
      svgEl("svg", { class: "vit-strokes", "aria-hidden": "true" }),
      el("div", { class: "vit-laser" }),
    );
  }
  document.body.prepend(...nodes);

  function install({ manifest, steps, groups, css, frames }) {
    document.title = manifest.title || "vit";
    window.vitManifest = manifest;
    window.vitMarks = manifest.marks;
    window.vitRegions = manifest.regions;
    window.vitPictures = manifest.pictures;
    window.vitFrames = frames;
    style.textContent = buildTokensCss(manifest) + baseCss + buildRulesCss(manifest.rules) + css;

    const attributes = {
      steps: steps.join(" "), duration: manifest.duration, easing: manifest.easing.join(" "),
      theme: manifest.theme, version: manifest.version, build: manifest.build,
      controller: manifest.remote ? controllerURL : null, pdf: manifest.pdf,
    };
    for (const [key, value] of Object.entries(attributes)) {
      if (value == null) delete deck.dataset[key];
      else deck.dataset[key] = value;
    }
    deck.replaceChildren(...groups.map(group => group.element), el("div", { class: "vit-reach" }));
    rail?.replaceChildren(...groups.map(group => group.thumbnail));
    plate.replaceChildren();
    delete plate.dataset.shows;
  }
  return { mirror, deck, plate, rail, install };
}

function buildContent(model, mirror) {
  const slides = [], pages = [];
  for (const group of model.groups) {
    const page = model.manifest.pages[group.index];
    group.element = el("div", { class: "vit-group" });
    for (const frame of page.frames) {
      const slide = el("section", { class: "vit-slide", "data-transition": frame.transition });
      const drawing = el("div", { class: "vit-page", "data-src": frame.src });
      slide.append(drawing);
      group.element.append(slide);
      slides.push(slide);
      pages.push(drawing);
    }
    if (mirror) continue;
    const cap = el("div", { class: "vit-cap" });
    cap.append(el("b", {}, String(group.index + 1)), el("span", {}, page.title));
    group.thumbnail = el("div", { class: "vit-thumb" });
    group.stand = svgEl("svg", { class: "vit-stand", "aria-hidden": "true" });
    group.thumbnail.append(cap, group.stand);
    if (group.positions.length > 1) {
      const dots = group.strip = el("div", { class: "vit-dots" });
      group.dots = group.positions.map((_, i) => el("i", { title: `Step ${i + 1}` }));
      dots.append(...group.dots);
      group.thumbnail.append(dots);
    }
  }
  return { slides, pages };
}

async function loadNotes(source, path, onError) {
  let html;
  if (path) {
    try {
      html = await source.text(path, { needed: true });
      return { html, ...parseNotesDocument(html) };
    } catch (error) {
      if (!onError) throw error;
      if (!source.signal?.aborted) onError(error);
    }
  }
  return { html, notes: new Map(), css: "" };
}

// Only the manifest is needed to select the target. Its drawing, pictures
// and the notes can load together before the single synchronous mount.
async function prepare(source, model, mirror, frame, onNotesError) {
  const { manifest } = model;
  const { slides, pages } = buildContent(model, mirror);
  const frames = createFrames(manifest, source, pages, index => nameMarks(slides[index], manifest.marks));
  const [{ html, notes, css }] = await Promise.all([
    loadNotes(source, !mirror && manifest.notes, onNotesError),
    frames.stage(frame),
  ]);
  return { revision: { ...model, slides, frames, notes, css }, html };
}

async function launchWithSource(source, mirror) {
  const model = createModel(await source.manifest());
  const position = () => positionForHash(model.manifest, location.hash);
  // Initial playback can proceed without notes. A watch update must be complete.
  const { revision, html } = await prepare(source, model, mirror, position().frame, error => {
    console.error(`[vit] speaker notes did not load (${error.message})`);
  });
  if (document.readyState !== "complete") await new Promise(resolve => addEventListener("load", resolve, { once: true }));

  // A new hash can arrive while the drawing or notes are in flight.
  let landing = position();
  while (!revision.frames.arrived(landing.frame)) {
    await revision.frames.stage(landing.frame);
    landing = position();
  }
  const runtime = createRuntime(createShell(mirror));
  runtime.mount(revision, landing);
  const vit = window.vit = runtime.vit;
  if (!mirror && revision.manifest.remote) initRemoteEntry(vit, player);
  if (!app && source.kind === "http") watch(runtime, source, mirror, html, prepare);
  document.dispatchEvent(new CustomEvent("vit:ready", { detail: vit }));
}

function registerPwa() {
  if (!app || location.protocol === "file:" || !navigator.serviceWorker) return;
  navigator.serviceWorker.register("./sw.js").catch(() => { });
}

function requestUserSource(initialError = "") {
  const controller = {
    mode: app ? "hosted" : "file",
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
      if (!app) return "Remote URLs are only available in the hosted player.";
      try {
        const parsed = parseSrcUrl(rawUrl);
        if (!parsed) return "Enter a deck URL.";
        const next = new URL(location.href);
        next.searchParams.set("src", parsed.href);
        next.searchParams.delete("credentials");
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

  let source;
  try {
    const preview = player.vitPreview ?? await requestPreview();
    delete player.vitPreview;
    source = preview ? await createMirrorSource(preview) : resolveHttpSource(app, document.body.dataset.credentials);
  } catch (error) {
    if (mirror) document.body.append(el("p", { role: "alert" }, error.message));
    else requestUserSource(error.message);
    return;
  }

  if (source) {
    try {
      await launchWithSource(source, mirror);
    } catch (error) {
      source.cancel?.();
      console.error("[vit] failed to load deck:", error);
      if (!mirror) {
        const message = `Could not load deck from ${source.baseURL.href}: ${error.message}`;
        if (app) requestUserSource(message);
        else document.body.append(el("p", { role: "alert" }, message));
      }
    }
    return;
  }

  if (!mirror) requestUserSource();
}

// A timed-out online script can still execute after the loader removed it.
if (player.isConnected) {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
  else boot();
}
