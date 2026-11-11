/* Generated settings rules in a native View Transition, without deck(): the
   transitions module on its own. Builds the current package before checking it:
     node tests/transition-settings.mjs
   Requires typst and Chrome; the browser uses port 9472. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build, output } from "../build.mjs";
import { open } from "./cdp.mjs";

const scratch = mkdtempSync(join(tmpdir(), "vit-transition-settings-"));
let page;
try {
  await build();
  const library = join(output(), "transitions.typ"), source = join(scratch, "rules.typ");
  writeFileSync(source, `#import ${JSON.stringify(library)} as vit
#let cases = (
  ("default", "fade"),
  ("whole", (effect: "zoom", duration: 900, easing: (0.4, 0, 0.2, 1),
    zoom: 4, push: -100%, fit: "none", anchor: "0% 0%")),
  ("sides", (enter: (effect: "slide", duration: 200, push: -100%),
    leave: (effect: "fade", duration: 500), duration: 900, easing: (0.4, 0, 0.2, 1))),
  ("mark", (effect: "rise", duration: 400, easing: "linear")),
  ("live", (effect: "fade", background: "rgb(10, 20, 30)", width: 720)),
  ("dependent", (enter: (effect: "fade", duration: 800),
    leave: (effect: "fade", duration: 800), duration: "inherit", easing: "var(--custom-easing)")),
  ("mixed", (effect: "zoom", zoom: 4, background: "rgb(calc(var(--vit-zoom) * 40) 0 0)")),
)
#metadata((effects: vit._effects, cases: cases.map(((name, input)) => {
  let pair = vit._checked(vit._pair(input))
  (name: name, types: vit._types(pair), css: vit._bundles(pair)
    .map(bundle => vit._rule(bundle.role, bundle.settings)).join())
})))<settings-rules>
`);
  const generated = JSON.parse(execFileSync("typst", ["eval", "--root", "/", "--features", "html",
    "--in", source, "--format", "json", "query(<settings-rules>).first().value"], { encoding: "utf8" }));
  const cases = Object.fromEntries(generated.cases.map(entry => [entry.name, entry]));
  const html = join(scratch, "settings.html");
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>
:root { --vit-duration: 700ms; --vit-easing: cubic-bezier(.32,.72,0,1); --vit-speed: 1;
  --vit-background: rgb(17,19,24); --vit-width: 640; --vit-height: 360; --vit-zoom: 1;
  --vit-box: 640px; --custom-easing: cubic-bezier(.1,.2,.3,1); }
${readFileSync(join(output(), "web", "deck.css"), "utf8")}
${generated.effects}
${generated.cases.map(entry => entry.css).join("\n")}
body { display: block; padding: 20px; }
#stage { width: 640px; height: 360px; background: #223; }
#live { width: calc(var(--vit-width) * 1px); height: 40px; background: var(--vit-background);
  transform: scale(var(--vit-zoom)); transform-origin: top left;
  transition-property: none; transition-duration: var(--vit-duration);
  transition-timing-function: var(--vit-easing); }
#mark { width: 40px; height: 40px; background: #fea;
  view-transition-name: m-probe; view-transition-class: vit-mo; }
</style><div id="stage"><div id="live">live DOM consumer</div><div id="mark"></div></div>
<script>
window.probeSettings = async options => {
  const root = document.documentElement, stage = document.getElementById('stage');
  const live = document.getElementById('live'), mark = document.getElementById('mark');
  const name = options.capture || 'root';
  root.style.viewTransitionName = name === 'root' ? 'root' : 'none';
  stage.style.viewTransitionName = name === 'vit-page' ? 'vit-page' : 'none';
  root.style.setProperty('--vit-speed', options.speed || 1);
  mark.style.viewTransitionClass = 'vit-mo ' + (options.markTypes || '');
  const transition = document.startViewTransition({
    types: [...options.types.split(' '), options.direction || 'fwd', ...(name === 'vit-page' ? ['boxed'] : [])],
    update: () => { live.textContent += '.'; mark.style.marginLeft = mark.style.marginLeft ? '' : '30px'; },
  });
  try {
    await transition.ready;
    const animations = document.getAnimations().filter(animation => animation.effect?.pseudoElement?.startsWith('::view-transition'));
    for (const animation of animations) { animation.pause(); animation.currentTime = 0; }
    const read = pseudo => {
      const style = getComputedStyle(root, pseudo);
      return { duration: style.animationDuration, easing: style.animationTimingFunction,
        zoom: style.getPropertyValue('--vit-zoom').trim(), push: style.getPropertyValue('--vit-push').trim(),
        fit: style.objectFit, anchor: style.objectPosition,
        scale: new DOMMatrix(style.transform === 'none' ? undefined : style.transform).a };
    };
    const normal = getComputedStyle(live);
    return { group: read('::view-transition-group(' + name + ')'),
      old: read('::view-transition-old(' + name + ')'), next: read('::view-transition-new(' + name + ')'),
      markGroup: read('::view-transition-group(m-probe)'), mark: read('::view-transition-new(m-probe)'),
      live: { duration: normal.transitionDuration, easing: normal.transitionTimingFunction,
        width: normal.width, background: normal.backgroundColor,
        scale: new DOMMatrix(normal.transform).a },
      timings: animations.map(animation => ({ pseudo: animation.effect.pseudoElement,
        duration: animation.effect.getComputedTiming().duration })) };
  } finally { transition.skipTransition(); await transition.finished; }
};
</script>`);
  page = await open({ width: 800, height: 600, port: 9472 });
  await page.goto(pathToFileURL(html).href);
  let checks = 0, failed = 0;
  const check = (name, ok, detail) => {
    checks++;
    if (!ok) { failed++; console.error(`FAIL ${name}: ${JSON.stringify(detail)}`); }
  };
  const timed = (result, pseudo, expected) => {
    const seen = result.timings.filter(timing => timing.pseudo === pseudo);
    return seen.length > 0 && seen.every(timing => Math.abs(timing.duration - expected) < .5);
  };
  const run = async (name, options = {}) => page.evaluate(`return await probeSettings(${JSON.stringify({ types: cases[name].types, ...options })});`);
  const easing = "cubic-bezier(0.4, 0, 0.2, 1)", defaultEasing = "cubic-bezier(0.32, 0.72, 0, 1)";

  for (const options of [{}, { speed: 2 }, { capture: "vit-page" }]) {
    const seen = await run("whole", options), name = options.capture ?? "root", duration = 900 / (options.speed ?? 1);
    check(`whole settings reach ${name} snapshots at speed ${options.speed ?? 1}`,
      timed(seen, `::view-transition-new(${name})`, duration) && timed(seen, `::view-transition-group(${name})`, duration)
        && seen.next.easing === easing && seen.next.zoom === "4" && Math.abs(seen.next.scale - 4) < .01,
      seen);
    check("whole settings reach paired marks without changing live DOM consumers",
      timed(seen, "::view-transition-group(m-probe)", duration)
        && seen.mark.fit === "none" && seen.mark.anchor === "0% 0%"
        && seen.live.duration === "0.7s" && seen.live.easing === defaultEasing && seen.live.scale === 1,
      seen);
    const restored = await run("default");
    check("the next transition restores default timing and geometry",
      timed(restored, "::view-transition-new(root)", 700) && restored.next.easing === defaultEasing
        && restored.next.zoom === "1" && Math.abs(restored.next.scale - 1) < .01,
      restored);
  }
  for (const direction of ["fwd", "back"]) {
    const seen = await run("sides", { direction });
    const enter = direction === "fwd" ? "next" : "old", leave = direction === "fwd" ? "old" : "next";
    check(`side overrides keep their roles ${direction}`,
      timed(seen, `::view-transition-${enter === "next" ? "new" : "old"}(root)`, 200)
        && timed(seen, `::view-transition-${leave === "next" ? "new" : "old"}(root)`, 500)
        && seen[enter].push === "-100%" && seen[enter].easing === easing && seen.live.duration === "0.7s",
      seen);
  }
  const marked = await run("whole", { markTypes: cases.mark.types });
  check("a mark's own settings override the page without changing the page timing",
    timed(marked, "::view-transition-new(root)", 900) && timed(marked, "::view-transition-group(m-probe)", 400)
      && timed(marked, "::view-transition-new(m-probe)", 400) && marked.mark.easing === "linear",
    marked);

  const live = await run("live");
  check("bundles with live DOM knobs retain their HTML consumers",
    live.live.width === "720px" && live.live.background === "rgb(10, 20, 30)", live);
  const dependent = await run("dependent");
  check("inherit and var values keep the original HTML context, with side overrides intact",
    dependent.live.duration === "0s" && dependent.live.easing === "cubic-bezier(0.1, 0.2, 0.3, 1)"
      && timed(dependent, "::view-transition-old(root)", 800) && timed(dependent, "::view-transition-new(root)", 800),
    dependent);
  const mixed = await run("mixed");
  check("a mixed bundle keeps its dependency on zoom together with the background",
    mixed.live.background === "rgb(160, 0, 0)" && mixed.live.scale === 4 && mixed.next.zoom === "4", mixed);
  const restored = await run("default");
  check("fallback bundles also stop affecting the live DOM after their transition",
    restored.live.width === "640px" && restored.live.background === "rgb(17, 19, 24)"
      && restored.live.scale === 1 && restored.live.duration === "0.7s", restored);
  check("the browser reported no errors", page.errors.length === 0, page.errors);
  console.log(`${checks - failed}/${checks} transition settings checks hold`);
  if (failed) process.exitCode = 1;
} finally {
  page?.close();
  rmSync(scratch, { recursive: true, force: true });
}
