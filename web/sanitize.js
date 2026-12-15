// Defense-in-depth sanitizer for SVG frames, passthrough assets, and notes.
// Parses markup inside an inert <template> (no scripts run, no resources fetch,
// no event handlers fire) and removes executable/active elements and attributes
// before nodes enter the live document.

import { UNSAFE_CSS_VALUE } from "./transitions.js";

const BLOCKED_SVG = new Set([
  "script", "foreignobject", "iframe", "object", "embed", "applet",
  "meta", "link", "base", "form", "input", "button", "textarea", "select",
]);

const BLOCKED_HTML = new Set([
  "script", "iframe", "object", "embed", "applet", "style", "link",
  "meta", "base", "form", "input", "button", "textarea", "select",
  "template", "noscript",
]);

const ANIMATION_TAGS = new Set(["animate", "set", "animatetransform", "animatemotion"]);
const URL_ATTRS = new Set(["href", "xlink:href", "src", "action", "formaction"]);
const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i;
const BAD_STYLE_CSS = /@import|expression\s*\(|url\s*\(\s*['"]?(?:https?:|\/\/|javascript:|data:)/i;
const UNSAFE_NOTE_SELECTOR = /[{}@&\\<]|::?view-transition|:scope\b|:host(?:-context)?\b|\/\*|\*\//i;
const BLOCKED_SCHEMES = new Set(["javascript:", "vbscript:", "data:"]);
const BLOCKED_NOTE_PROPS = new Set(["behavior", "-moz-binding", "content"]);
const BLOCKED_NOTE_POSITIONS = new Set(["fixed", "sticky"]);
const MAX_NOTES_CSS_BYTES = 64 * 1024;

function isSafeUrl(raw, tag, attr) {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (tag === "image" && (attr === "href" || attr === "xlink:href") && SAFE_DATA_IMAGE.test(trimmed)) {
    return true;
  }
  try {
    return !BLOCKED_SCHEMES.has(new URL(raw, "https://vit.invalid").protocol);
  } catch {
    return false;
  }
}

function cleanElement(element, svgMode) {
  const tag = element.localName.toLowerCase();
  const blocked = svgMode ? BLOCKED_SVG : BLOCKED_HTML;
  if (blocked.has(tag)) { element.remove(); return; }
  if (svgMode && tag === "style") {
    const css = element.textContent ?? "";
    if (BAD_STYLE_CSS.test(css)) { element.remove(); return; }
  }
  if (svgMode && ANIMATION_TAGS.has(tag)) {
    const attrName = (element.getAttribute("attributeName") ?? "").trim().toLowerCase();
    if (!attrName || attrName === "href" || attrName === "xlink:href" || attrName.startsWith("on")) {
      element.remove();
      return;
    }
  }
  for (const attr of [...element.attributes]) {
    const name = attr.name.toLowerCase();
    if (name.startsWith("on") || name === "srcdoc") {
      element.removeAttribute(attr.name);
      continue;
    }
    if (URL_ATTRS.has(name) && !isSafeUrl(attr.value, tag, name)) {
      element.removeAttribute(attr.name);
      continue;
    }
    if (name === "style" && BAD_STYLE_CSS.test(attr.value)) {
      element.removeAttribute(attr.name);
    }
  }
  const childSvg = svgMode || tag === "svg";
  for (const child of [...element.children]) cleanElement(child, childSvg);
}

export function parseSanitizedSvg(text) {
  const template = document.createElement("template");
  template.innerHTML = text;
  for (const child of [...template.content.children]) cleanElement(child, true);
  return template.content;
}

function collectNoteRules(rules, out) {
  for (const rule of rules) {
    if (rule instanceof CSSStyleRule) {
      const selector = rule.selectorText.trim();
      if (!selector || UNSAFE_NOTE_SELECTOR.test(selector)) continue;
      const decls = [];
      for (const prop of rule.style) {
        const name = prop.toLowerCase();
        if (name.startsWith("--") || name.startsWith("view-transition-") || BLOCKED_NOTE_PROPS.has(name)) continue;
        const value = rule.style.getPropertyValue(prop).trim();
        if (!value || UNSAFE_CSS_VALUE.test(value)) continue;
        if (name === "position" && BLOCKED_NOTE_POSITIONS.has(value.toLowerCase())) continue;
        const important = rule.style.getPropertyPriority(prop) === "important" ? "!important" : "";
        decls.push(`${name}:${value}${important}`);
      }
      if (decls.length) out.push(`${selector}{${decls.join(";")}}`);
    } else if (rule instanceof CSSMediaRule || rule instanceof CSSSupportsRule) {
      const cond = rule.conditionText?.trim();
      if (!cond || UNSAFE_CSS_VALUE.test(cond)) continue;
      const inner = [];
      collectNoteRules(rule.cssRules, inner);
      if (inner.length) {
        out.push(`@${rule instanceof CSSMediaRule ? "media" : "supports"} ${cond}{${inner.join("")}}`);
      }
    }
  }
}

// Dynamically parse Typst-emitted <head><style> rules via an inert CSSStyleSheet
// so MathML and future Typst HTML styles follow whatever compiler built the deck,
// stripped of external fetches/escapes and strictly scoped under :where(.vit-notes).
function sanitizeNotesCss(raw) {
  const source = String(raw ?? "").trim();
  if (!source || source.length > MAX_NOTES_CSS_BYTES || typeof CSSStyleSheet !== "function") return "";
  const sheet = new CSSStyleSheet();
  try {
    sheet.replaceSync(source);
  } catch {
    return "";
  }
  const out = [];
  collectNoteRules(sheet.cssRules, out);
  return out.length ? `\n:where(.vit-notes){${out.join("")}}\n` : "";
}

export function parseNotesDocument(html) {
  const notes = new Map();
  const doc = new DOMParser().parseFromString(String(html ?? ""), "text/html");
  const rawCss = [...doc.head.querySelectorAll("style")].map(el => el.textContent ?? "").join("\n");
  const css = sanitizeNotesCss(rawCss);
  for (const aside of doc.body.querySelectorAll("aside[data-page]")) {
    const page = Number(aside.dataset.page);
    if (!Number.isInteger(page) || page < 0) continue;
    for (const child of [...aside.children]) cleanElement(child, false);
    notes.set(page, aside.innerHTML);
  }
  return { notes, css };
}
