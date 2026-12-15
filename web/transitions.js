// Structured transition settings and deck tokens → safe View Transition CSS.
// Mirrors typst/transitions.typ's tag/bundle model while rejecting any untrusted
// CSS syntax (comments, braces, semicolons, @-rules, external url() loads).

const PAGES = ["root", "vit-page"];
const ISOLATED_KNOBS = new Set(["duration", "easing", "zoom", "push", "fit", "anchor"]);
const SAFE_KNOB = /^[a-z0-9-]+$/;
const SAFE_VALUE = /^[A-Za-z0-9 .,%()+*/:#-]+$/;
export const UNSAFE_CSS_VALUE = /\/\*|\*\/|[;{}@\\<>\r\n]|(?:url|image-set|cross-fade|element|expression|src|import)\s*\(/i;
const CONTEXTUAL_VALUE = /(^|[^a-z-])(inherit|initial|unset|revert|revert-layer)([^a-z-]|$)|(var|env|attr)\s*\(/i;
export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
export const TRAIL_FRAME_MS = 16;
export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;
export const DEFAULTS = {
  duration: 700,
  easing: [0.32, 0.72, 0, 1],
  laser: { ink: "#ff3c3c", size: 32, trail: 400 },
};

export const finiteNumber = (value, fallback) => {
  const n = value === null || value === undefined || value === "" ? NaN : Number(value);
  return Number.isFinite(n) ? n : fallback;
};

export const validEasing = value =>
  Array.isArray(value) && value.length === 4 && value.every(Number.isFinite) ? value : DEFAULTS.easing;

export const clampLaserSize = size =>
  Math.min(128, Math.max(8, Math.round(finiteNumber(size, DEFAULTS.laser.size))));

export const laserHot = size => Math.round(size / 2);

export function laserUrl(ink, size) {
  const color = HEX_COLOR.test(ink) ? ink.slice(1).toLowerCase() : DEFAULTS.laser.ink.slice(1);
  const px = clampLaserSize(size);
  const svg =
    "%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32' width='" + px + "' height='" + px +
    "'%3E%3Cdefs%3E%3CradialGradient id='g'%3E%3Cstop offset='0%25' stop-color='%23ffffff'/%3E" +
    "%3Cstop offset='16%25' stop-color='%23ffffff'/%3E%3Cstop offset='34%25' stop-color='%23" + color +
    "'/%3E%3Cstop offset='56%25' stop-color='%23" + color +
    "' stop-opacity='0.45'/%3E%3Cstop offset='100%25' stop-color='%23" + color +
    "' stop-opacity='0'/%3E%3C/radialGradient%3E%3C/defs%3E%3Ccircle cx='16' cy='16' r='16' fill='url(%23g)'/%3E%3C/svg%3E";
  return `url("data:image/svg+xml,${svg}")`;
}

export function buildTokensCss(manifest) {
  const duration = Math.max(0, Math.round(finiteNumber(manifest.duration, DEFAULTS.duration)));
  const easing = validEasing(manifest.easing);
  const ink = HEX_COLOR.test(manifest.laser?.ink) ? manifest.laser.ink : DEFAULTS.laser.ink;
  const size = clampLaserSize(manifest.laser?.size);
  const trail = Math.max(0, Math.round(finiteNumber(manifest.laser?.trail, DEFAULTS.laser.trail)));
  const tokens = {
    duration: `${duration}ms`,
    easing: `cubic-bezier(${easing.join(", ")})`,
    "laser-ink": ink,
    "laser-size": `${size}px`,
    "laser-hot": String(laserHot(size)),
    laser: laserUrl(ink, size),
    "laser-trail": `${trail}ms`,
  };
  return ":root{" + Object.entries(tokens).map(([k, v]) => `--vit-${k}:${v};`).join("") + "}\n";
}

export function ruleTag(role, settings) {
  const pairs = Object.entries(settings).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const raw = "set-" + (role ? `${role}-` : "") + pairs.map(([k, v]) => `${k}-${v}`).join("-");
  return raw.replace(/[^A-Za-z0-9-]+/g, "-").replace(/-+$/, "");
}

function cleanSettings(settings) {
  if (!settings || typeof settings !== "object") return [];
  const entries = [];
  for (const [name, raw] of Object.entries(settings)) {
    const value = String(raw ?? "").trim();
    if (!SAFE_KNOB.test(name) || !value || UNSAFE_CSS_VALUE.test(value)) continue;
    entries.push([name, value]);
  }
  return entries;
}

export function buildRuleCss(role, settings) {
  if (role != null && role !== "enter" && role !== "leave") return "";
  const entries = cleanSettings(settings);
  if (!entries.length) return "";
  const clean = Object.fromEntries(entries);
  const tag = ruleTag(role, clean);
  const isolated = role == null && entries.every(([name, value]) =>
    ISOLATED_KNOBS.has(name) && SAFE_VALUE.test(value) && !CONTEXTUAL_VALUE.test(value)
  );
  let selectors;
  if (role == null) {
    selectors = [
      `html:active-view-transition-type(${tag})${isolated ? "::view-transition" : ""}`,
      `::view-transition-group(.${tag})`,
      `::view-transition-old(.${tag})`,
      `::view-transition-new(.${tag})`,
    ];
  } else {
    const [forward, back] = role === "enter" ? ["new", "old"] : ["old", "new"];
    const prefix = (direction, side, extra) =>
      `html:active-view-transition-type(${direction})${extra}::view-transition-${side}(`;
    const pages = PAGES.flatMap(name => [
      `${prefix("fwd", forward, `:active-view-transition-type(${tag})`)}${name})`,
      `${prefix("back", back, `:active-view-transition-type(${tag})`)}${name})`,
    ]);
    const marks = [
      `${prefix("fwd", forward, "")}.${tag})`,
      `${prefix("back", back, "")}.${tag})`,
    ];
    selectors = [...pages, ...marks];
  }
  return selectors.join(",\n") + " {\n" +
    entries.map(([name, value]) => `  --vit-${name}: ${value};\n`).join("") +
    "}\n";
}

export function buildRulesCss(rules) {
  if (!Array.isArray(rules)) return "";
  return rules.map(bundle => buildRuleCss(bundle?.role ?? null, bundle?.settings)).join("");
}
