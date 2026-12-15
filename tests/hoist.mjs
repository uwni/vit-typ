/* SVG clipping survives lifting a region out of the page. This checks the
   browser's pixels against the untouched SVG, independently of the Typst
   compiler and its packages: node tests/hoist.mjs. Each case is one frame:
   its regions are rows of the table hoist.js reads (`vitRegions`), and its
   drawing is announced the way frames.js announces one (`vit:frame`). */
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { open } from "./cdp.mjs";
import { serve } from "./serve.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const cases = [
  {
    name: "unclipped transforms keep one wrapper",
    ink: `<g transform="translate(8 4)"><g transform="scale(.8 1)"><g transform="translate(3 5)">
      <g data-typst-label="vit:a"><rect width="80" height="70" fill="#ff4136"/></g>
    </g></g></g>`,
    regions: ["a"], wrappers: [1],
  },
  {
    // The SVG structure exported for box(clip: true)[mark("a", ...)].
    name: "a Typst box clip stays on its marked ink",
    defs: `<clipPath id="c"><path d="M 0 0h 30v 30h -30Z "/></clipPath>`,
    ink: `<g><g clip-path="url(#c)"><g data-typst-label="vit:a"><g>
      <path fill="#ff4136" fill-rule="nonzero" d="M 0 0v 80h 80v -80Z "/>
    </g></g></g></g>`,
    regions: ["a"], wrappers: [2],
  },
  {
    name: "a transformed clip keeps its own coordinate system",
    defs: `<clipPath id="c"><rect x="5" y="6" width="45" height="52"/></clipPath>`,
    ink: `<g transform="translate(12 9)"><g transform="scale(.8 1.1)" clip-path="url(#c)">
      <g transform="translate(4 2)"><g data-typst-label="vit:a" transform="translate(3 5)">
        <rect width="80" height="80" fill="#ff4136"/>
      </g></g></g></g>`,
    regions: ["a"], wrappers: [2], boxes: [[12, 9, 70, 80]],
  },
  {
    name: "several ancestor clips intersect through their transforms",
    defs: `<clipPath id="outer"><rect x="2" y="3" width="65" height="70"/></clipPath>
      <clipPath id="inner"><circle cx="35" cy="30" r="28"/></clipPath>`,
    ink: `<g transform="translate(9 8)" clip-path="url(#outer)"><g transform="scale(.9 1)">
      <g transform="translate(8 5) rotate(12 30 30)" clip-path="url(#inner)">
        <g transform="translate(-4 1)"><g data-typst-label="vit:a">
          <rect width="80" height="80" fill="#ff4136"/>
        </g></g></g></g></g>`,
    regions: ["a"], wrappers: [3],
  },
  {
    name: "nested marks retain clips when their shells become siblings",
    defs: `<clipPath id="outer"><rect width="75" height="70"/></clipPath>
      <clipPath id="inner"><rect x="25" width="25" height="50"/></clipPath>`,
    ink: `<g transform="translate(8 7)" clip-path="url(#outer)">
      <g data-typst-label="vit:a" transform="translate(4 3)">
        <rect width="15" height="15" fill="#7aa2ff"/>
        <g transform="translate(3 4)" clip-path="url(#inner)">
          <g data-typst-label="vit:b"><rect x="20" width="65" height="65" fill="#ff4136"/></g>
        </g>
      </g></g>`,
    regions: ["a", "b"], wrappers: [2, 3],
  },
  {
    name: "a mark nested in an animated region keeps its clips",
    defs: `<clipPath id="outer"><rect width="72" height="66"/></clipPath>
      <clipPath id="inner"><rect x="25" width="25" height="48"/></clipPath>`,
    ink: `<g transform="translate(10 10)" clip-path="url(#outer)">
      <g data-typst-label="waapi-anim" transform="translate(10 10)">
        <rect width="15" height="15" fill="#7aa2ff"/>
        <g transform="translate(20 10)" clip-path="url(#inner)">
          <g data-typst-label="vit:a"><rect width="40" height="40" fill="#ff4136"/></g>
        </g>
      </g></g>`,
    regions: ["waapi-anim", "a"], wrappers: [2, 3], nested: true,
    // Exact percentage sizes keep this clipping check independent of the
    // browser's 1/64 px rounding of the existing nested-shell placement.
    boxes: [[20, 20, 80, 80], [40, 30, 40, 40]],
  },
];

// Give each source its own defs; cross-SVG references must resolve against
// the source that hoist left in place, without accidentally using its twin.
const svg = (test, prefix) => {
  const contents = `<defs>${test.defs ?? ""}${Array.from({ length: 200 }, (_, index) =>
    `<path id="unused-${index}" d="M 0 0h 1"/>`).join("")}</defs>${test.ink}`;
  return `<svg viewBox="0 0 100 100" width="100" height="100" xmlns="http://www.w3.org/2000/svg">`
    + contents.replace(/id="([^"]+)"/g, (_, id) => `id="${prefix}-${id}"`)
      .replace(/url\(#([^)]+)\)/g, (_, id) => `url(#${prefix}-${id})`) + "</svg>";
};
/* the table's rows for one case: `frame label n`, as the Typst side writes them */
const rows = (test, frame) => {
  const counted = new Map();
  return test.regions.map((key, region) => {
    const label = key === "waapi-anim" ? key : "vit:" + key;
    const occurrence = counted.get(label) ?? 0;
    counted.set(label, occurrence + 1);
    const box = test.boxes?.[region] ?? [0, 0, 100, 100];
    return [`${frame} ${label} ${occurrence}`,
      { at: box.slice(0, 2).join(" "), box: box.join(" "), ...(key === "waapi-anim" ? { spec: "{}" } : {}) }];
  });
};
const table = Object.fromEntries(cases.flatMap(rows));
const html = `<!doctype html><html><head><style>
  body { margin: 0; background: white; }
  .sample { position: absolute; width: 100px; height: 100px; }
  .sample > svg { position: absolute; inset: 0; width: 100%; height: 100%; }
  .vit-mark { position: absolute; display: block; left: 0; top: 0; width: 100%; height: 100%; overflow: visible; }
  .vit-mark > svg { width: 100%; height: 100%; overflow: visible; }
  </style></head><body>` + cases.map((test, index) =>
  `<div class="sample" style="left:0;top:${index * 110}px">${svg(test, `base-${index}`)}</div>`
  + `<div class="sample vit-page" style="left:120px;top:${index * 110}px">`
  + svg(test, `lift-${index}`) + "</div>").join("")
  + `<script>window.originalRegions = [...document.querySelectorAll('.vit-page [data-typst-label]')];</script>`
  + `<script type="module">
      import { initHoist } from "./hoist.js";
      initHoist({ regions: ${JSON.stringify(table)}, plays: {} });
      document.querySelectorAll('.vit-page').forEach((page, frame) =>
        document.dispatchEvent(new CustomEvent('vit:frame', { detail: { frame } })));
      window.__hoistDone = true;
    </script></body></html>`;

const scratch = mkdtempSync(join(tmpdir(), "vit-hoist-"));
let page, server;
try {
  copyFileSync(join(ROOT, "web/hoist.js"), join(scratch, "hoist.js"));
  const file = join(scratch, "clips.html");
  writeFileSync(file, html);
  server = await serve(scratch);
  page = await open({ width: 360, height: cases.length * 110 + 80,
    port: +(process.env.VIT_HOIST_CDP_PORT ?? 9462) });
  await page.goto(server.url("clips.html"));
  await page.evaluate("while (!window.__hoistDone) await new Promise(r => setTimeout(r, 10));");
  const screenshot = await page.send("Page.captureScreenshot", { format: "png" });
  const results = await page.evaluate(`
    const image = new Image(); image.src = 'data:image/png;base64,${screenshot.data}'; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    return [...document.querySelectorAll('.vit-page')].map((page, index) => {
      let different = 0, ink = 0;
      for (let y = index * 110; y < index * 110 + 100; y++) for (let x = 0; x < 100; x++) {
        const oldPixel = (y * canvas.width + x) * 4, newPixel = oldPixel + 120 * 4;
        if (pixels[oldPixel] < 250 || pixels[oldPixel + 1] < 250 || pixels[oldPixel + 2] < 250) ink++;
        if ([0, 1, 2, 3].some(channel => Math.abs(pixels[oldPixel + channel] - pixels[newPixel + channel]) > 1)) different++;
      }
      return { different, ink,
        wrappers: [...page.querySelectorAll('[data-vit-at] > svg')].map(host => {
          let node = host.firstElementChild, count = 0;
          while (node && !node.hasAttribute('data-typst-label')) { count++; node = node.firstElementChild; }
          return count;
        }),
        copiedDefs: page.querySelectorAll('[data-vit-at] > svg defs').length,
        copiedUnused: page.querySelectorAll('[data-vit-at] > svg [id*="unused-"]').length,
        sameRegions: [...page.querySelectorAll('[data-typst-label]')].every(region => window.originalRegions.includes(region)),
        regionCount: page.querySelectorAll('[data-typst-label]').length,
        nested: !!page.querySelector('waapi-anim > [data-vit-key="a"]'),
      };
    });`);
  for (const [index, result] of results.entries()) {
    const test = cases[index];
    assert.ok(result.ink > 0, `${test.name}: reference must contain ink`);
    assert.equal(result.different, 0, `${test.name}: ${result.different} pixels changed`);
    assert.deepEqual(result.wrappers, test.wrappers, `${test.name}: wrapper count`);
    assert.equal(result.copiedDefs + result.copiedUnused, 0, `${test.name}: unrelated SVG nodes were copied`);
    assert.ok(result.sameRegions, `${test.name}: a region was cloned`);
    assert.equal(result.regionCount, test.regions.length, `${test.name}: a region was lost or duplicated`);
    if (test.nested) assert.ok(result.nested, `${test.name}: mark must stay inside the animated shell`);
    console.log(`ok   ${test.name}`);
  }
  assert.deepEqual(page.errors, [], "the browser reported an error");
  console.log(`all ${cases.length} hoist checks passed`);
} finally {
  page?.close();
  await server?.close();
  rmSync(scratch, { recursive: true, force: true });
}
