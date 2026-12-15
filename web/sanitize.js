// Defense-in-depth sanitizer for SVG frames, passthrough assets, and notes.
// Parses markup inside an inert <template> (no scripts run, no resources fetch,
// no event handlers fire) and removes executable/active elements and attributes
// before nodes enter the live document.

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
const BAD_SCHEME = /^(?:javascript|vbscript|data):/i;
const BAD_STYLE_CSS = /@import|expression\s*\(|url\s*\(\s*['"]?(?:https?:|\/\/|javascript:|data:)/i;

function isSafeUrl(raw, tag, attr) {
  const value = raw.replace(/[\u0000-\u0020]+/g, "");
  if (!value) return true;
  if (tag === "image" && (attr === "href" || attr === "xlink:href") && SAFE_DATA_IMAGE.test(value)) {
    return true;
  }
  return !BAD_SCHEME.test(value);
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

export function sanitizeNotesHtml(html) {
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const child of [...template.content.children]) cleanElement(child, false);
  return template.innerHTML;
}

export function parseNotesDocument(html) {
  const notes = new Map();
  const template = document.createElement("template");
  // Extract <body> inner HTML if full HTML document was fetched.
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html);
  template.innerHTML = body ? body[1] : html;
  for (const aside of template.content.querySelectorAll("aside[data-page]")) {
    const page = Number(aside.dataset.page);
    if (!Number.isInteger(page) || page < 0) continue;
    for (const child of [...aside.children]) cleanElement(child, false);
    notes.set(page, aside.innerHTML);
  }
  return notes;
}
