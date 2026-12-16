import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { open } from "../cdp.mjs";
import { ROOT, check, VERSION, TWEEN, PATHMODE, traced, bundle } from "./context.mjs";

export async function checkCompiler() {
  /* ── what must not compile, and tween on its own ─────────────────────
     Small documents written for the occasion, compiled with the same typst. A
     refusal has to say what is wrong; tween, used without vit, has to work the
     way its README says, in the browser and on paper. */
  if (PATHMODE) {
    for (const name of ["passthrough requires an image", "passthrough rejects unresolved path strings",
      "waapi.animate inside a tween's states is refused, and says why",
      "a key given two different transitions stops the compile",
      "layers not laid out alike stop the compile, on paper", "and in the browser",
      "a layer the deck cannot anchor stops the compile, with the tip, in the browser", "and on paper",
      "and anchor around a part of it is the answer",
      "a mark in a layer anchors it, in the browser as on paper",
      "the same settings in another order are the same transition",
      "stacks nest",
      "a stack of any size settles on paper in two passes",
      "and on paper a stack is its drawing, every part where one drawing of all the layers puts it",
      "a frame on its own is not something a deck can write",
      "tween on its own plays and animates in an HTML document",
      "a field tween gives replaces the one set for its scope",
      "tween under a host shows its still on paper"]) check(name, "n/a");
  } else {
    const scratch = mkdtempSync(join(tmpdir(), "vit-docs-"));
    const libraryPath = join(ROOT, "dist", await VERSION(), "lib.typ");
    const tweenVersion = TWEEN();
    /* `target` is "bundle" (a deck in the browser), "pdf", or "html" (a
       document of tween's own, which is one HTML file) */
    const compile = (name, source, target) => {
      const sourceFile = join(scratch, name);
      writeFileSync(sourceFile, source);
      const out = sourceFile.replace(/\.typ$/, target === "bundle" ? "" : "." + target);
      const run = target === "bundle" ? bundle(sourceFile, out, "--root", "/")
        : spawnSync("typst", ["compile", "--root", "/", "--features", "html", "--format", target, sourceFile, out], { encoding: "utf8" });
      return { ok: run.status === 0, error: (run.stderr ?? "").split("\n").find(line => line.startsWith("error")) ?? "", out };
    };
    const deck = body => `#import "${libraryPath}": *\n#import "@local/tween:${tweenVersion}": tween, waapi\n#show: deck.with(title: "t", width: 640pt, height: 360pt)\n${body}\n`;

    const inStates = compile("instates.typ", deck(`#slide[#tween(waapi.animate(keyframes: ((opacity: 0), (opacity: 1)))[#box(width: 40pt, height: 30pt)], box(width: 50pt, height: 30pt))]`), "bundle");
    check("waapi.animate inside a tween's states is refused, and says why",
      !inStates.ok && /cannot be inside the states of a tween/.test(inStates.error), inStates.error || "compiled");
    const stage = compile("stage.typ", deck(`#stage[x]`), "bundle");
    /* `_stage` is private by the package's convention only: Typst exports every
       binding, and an underscore says "not yours". The public name is gone. */
    check("a frame on its own is not something a deck can write",
      !stage.ok && /unknown variable `stage`/.test(stage.error), stage.error || "compiled");

    /* What is wrong with a deck's marks or stacks is found by a query, and is said
       from a context that holds none of what was read: said from the one that
       wraps it, the error would empty what it read, pass only every other time,
       and Typst would write an empty deck with no error at all. */
    const refusals = [
      ["passthrough requires an image", "bundle",
        `#slide[#passthrough("x.svg", bytes("x"))]`, /pass an SVG image/],
      ["passthrough rejects unresolved path strings", "bundle",
        `#slide[#passthrough("x.svg", image("${join(ROOT, "tests/passthrough.svg")}"))]`, /use image\(path/],
      ["a key given two different transitions stops the compile", "bundle",
        `#slide[#mark("a", transition: "zoom")[x]]\n#slide[#mark("a", transition: "rise")[x]]`, /two different transitions/],
      /* a hide that drops what it hides lays each copy out as a different
         drawing, which is not the drawing */
      ["layers not laid out alike stop the compile, on paper", "pdf",
        `#slide[#layers("s", hide: part => none, box(width: 20pt, height: 20pt), box(width: 40pt, height: 20pt))]`, /is laid out as/],
      ["and in the browser", "bundle",
        `#slide[#layers("s", hide: part => none, box(width: 20pt, height: 20pt), box(width: 40pt, height: 20pt))]`, /is laid out as/],
      /* running text on a line two layers share: a point in it moves with what
         is in front of it, so the deck has nothing to hold it by */
      ["a layer the deck cannot anchor stops the compile, with the tip, in the browser", "bundle",
        `#slide[#layers("s", draw: parts => parts.join(" "), [the words that stay], [new ones])]`, /Tip: wrap a part of it in anchor/],
      ["and on paper", "pdf",
        `#slide[#layers("s", draw: parts => parts.join(" "), [the words that stay], [new ones])]`, /Tip: wrap a part of it in anchor/],
    ];
    for (const [name, target, body, message] of refusals) {
      const result = compile(name.replace(/\W+/g, "-").slice(0, 40) + ".typ", deck(body), target);
      check(name, !result.ok && message.test(result.error), result.error || "compiled");
    }
    /* The same settings written in another order are the same transition. */
    const same = compile("same-settings.typ", deck(`#slide[#mark("a", transition: (effect: "zoom", duration: 300, zoom: 2))[x]]\n#slide[#mark("a", transition: (effect: "zoom", zoom: 2, duration: 300))[x]]`), "bundle");
    check("the same settings in another order are the same transition", same.ok, same.error);
    const answered = ["bundle", "pdf"].map(target => compile("anchored-" + target + ".typ",
      deck(`#slide[#layers("s", draw: parts => parts.join(" "), [#anchor[the] words that stay], [#anchor[new] ones])]`), target));
    check("and anchor around a part of it is the answer", answered.every(result => result.ok),
      answered.map(result => result.error).filter(Boolean).join("; "));
    /* A mark is a box, and a layer of running text with one in it is anchored
       by it: on paper by the corner of its box, in the browser, where its box
       carries the mark's label, by the mark's own record in that corner. Both
       targets have to agree about that, or the same deck compiles in one and
       not in the other. */
    const marked = ["bundle", "pdf"].map(target => compile("marked-" + target + ".typ",
      deck(`#slide[#layers("s", draw: parts => parts.join(" "), [#mark("first")[the] words that stay], [#mark("second")[new] ones])]`), target));
    check("a mark in a layer anchors it, in the browser as on paper", marked.every(result => result.ok),
      marked.map((result, index) => result.ok ? "" : ["bundle", "pdf"][index] + ": " + result.error).filter(Boolean).join("; "));
    /* Nothing is moved, so nothing forbids a stack inside a layer. */
    const nested = `#slide[#layers("outer", draw: parts => box(parts.join(h(4pt))),
    layers("inner", draw: parts => box(parts.join(h(2pt))), box(width: 5pt, height: 5pt), box(width: 6pt, height: 5pt)),
    box(width: 40pt, height: 20pt))]`;
    const nestings = ["bundle", "pdf"].map(target => compile("nested-" + target + ".typ", deck(nested), target));
    check("stacks nest", nestings.every(result => result.ok),
      nestings.map(result => result.error).filter(Boolean).join("; "));
    /* A stack whose sizes are not round numbers settles on paper in two passes,
       as any stack does: on paper it reads nothing but its own checks. */
    const layered = `#slide[#place(top + left, dx: 150.123pt, dy: 80.77pt, layers("pic", draw: parts => box(parts.join(h(3.3pt))),
    box(width: 17.13pt, height: 20pt, fill: green),
    box(width: 100.37pt, height: 20pt, fill: blue),
    box(width: 33.37pt, height: 20.5pt, fill: red),
  ))]`;
    const stackFile = join(scratch, "stack.typ"), stackTrace = join(scratch, "stack.json");
    writeFileSync(stackFile, deck(layered));
    const stackRun = spawnSync("typst", ["compile", "--root", "/", "--timings", stackTrace, stackFile, join(scratch, "stack.pdf")], { encoding: "utf8" });
    const stackPasses = stackRun.status === 0 ? traced(stackTrace).passes : null;
    check("a stack of any size settles on paper in two passes", stackPasses === 2 && !/did not converge/.test(stackRun.stderr ?? ""),
      `${stackPasses} passes ${(stackRun.stderr ?? "").includes("did not converge") ? "(did not converge)" : ""}`);
    /* And a stack is its drawing: each layer is the whole drawing with the others
       hidden, the copies stacked at one origin, so every part is written at the
       coordinate one drawing of all the layers writes it at, to the last digit.
       Read from the pages as exported (SVG writes nine decimals of a point) and
       added up in integers of 10^-9 pt, so that nothing here rounds. */
    const inkOf = (name, body) => {
      const source = join(scratch, name + ".typ"), svg = join(scratch, name + ".svg");
      writeFileSync(source, deck(body));
      const run = spawnSync("typst", ["compile", "--root", "/", "--format", "svg", source, svg], { encoding: "utf8" });
      if (run.status !== 0) return { error: (run.stderr ?? "").split("\n")[0] };
      const nanopoints = text => {
        const [whole, fraction = ""] = text.replace("-", "").split(".");
        const value = BigInt(whole) * 1000000000n + BigInt((fraction + "000000000").slice(0, 9));
        return text.startsWith("-") ? -value : value;
      };
      const found = [], origins = [[0n, 0n]];
      for (const tag of readFileSync(svg, "utf8").matchAll(/<(\/?)g\b([^>]*?)(\/?)>|<path\b[^>]*fill="(#[0-9a-f]+)"[^>]*>/g)) {
        if (tag[0].startsWith("<path")) {
          const origin = origins.at(-1);
          found.push(origin ? `${tag[4]} ${origin[0]} ${origin[1]}` : `${tag[4]} ?`);
          continue;
        }
        if (tag[1]) { origins.pop(); continue; }
        // translate(x) or translate(x y): the export writes the second only when it is not 0
        const translate = /transform="translate\(([-\d.]+)(?:[ ,]+([-\d.]+))?\)"/.exec(tag[2]);
        const origin = origins.at(-1);
        // a transform this does not add up: say so rather than guess
        const next = !origin ? null
          : translate ? [origin[0] + nanopoints(translate[1]), origin[1] + nanopoints(translate[2] ?? "0")]
          : /transform=/.test(tag[2]) ? null : origin;
        if (!tag[3]) origins.push(next);
      }
      return { ink: found.sort() };
    };
    const layeredInk = inkOf("layered", layered);
    const whole = inkOf("whole", `#slide[#place(top + left, dx: 150.123pt, dy: 80.77pt, box((
    box(width: 17.13pt, height: 20pt, fill: green),
    box(width: 100.37pt, height: 20pt, fill: blue),
    box(width: 33.37pt, height: 20.5pt, fill: red),
  ).join(h(3.3pt))))]`);
    check("and on paper a stack is its drawing, every part where one drawing of all the layers puts it",
      layeredInk.ink && whole.ink
        && ["#2ecc40", "#0074d9", "#ff4136"].every(fill => layeredInk.ink.filter(entry => entry.startsWith(fill + " ")).length === 1)
        && JSON.stringify(layeredInk.ink) === JSON.stringify(whole.ink),
      layeredInk.error ?? whole.error ?? `stack ${JSON.stringify(layeredInk.ink)}, drawing ${JSON.stringify(whole.ink)}`);

    /* tween without vit: the README's setup, a drawing that plays, an element
       that animates, and a drawing inside a frame of the document's own */
    const solo = `#import "@local/tween:${tweenVersion}" as tween
#import "@preview/elembic:1.1.1" as elembic
#html.elem("style", tween.css)
#html.elem("script", tween.js)
#show: tween.host
#let swatch(width) = box(width: width, height: 20pt, fill: blue)
#tween.tween(swatch(10pt), swatch(30pt), play: (duration: 700))
#tween.waapi.animate(keyframes: ((opacity: 0), (opacity: 1)), duration: 600)[#html.frame(circle(radius: 8pt))]
#html.frame(tween.tween(swatch(10pt), swatch(20pt), swatch(30pt), name: "inframe"))
#{
    show: elembic.set_(tween.tween, play: (duration: 111, iterations: 3))
    show: elembic.set_(tween.waapi.animate, keyframes: ((opacity: 0.5),), easing: "linear")
    tween.tween(swatch(10pt), swatch(20pt), name: "own", play: (duration: 222))
    tween.waapi.animate(keyframes: ((opacity: 0), (opacity: 1)), easing: (0.2, 0, 0.8, 1), name: "own")[#html.frame(circle(radius: 4pt))]
  }
  `;
    const web = compile("solo.typ", solo, "html");
    let ran = null;
    if (web.ok) {
      const soloPage = await open({ width: 1000, height: 700, port: 9356 });
      try {
        await soloPage.goto("file://" + web.out, "tween-play");
        ran = await soloPage.evaluate(`await new Promise(resolve => setTimeout(resolve, 600));
          return { play: document.querySelector("tween-play").getAnimations({ subtree: true }).length,
                   animated: document.querySelector("waapi-anim").getAnimations().length, errors: 0 };`);
        ran.errors = soloPage.errors.length;
      } finally { soloPage.close(); }
    }
    check("tween on its own plays and animates in an HTML document",
      web.ok && ran?.play > 0 && ran?.animated > 0 && ran.errors === 0, web.error || JSON.stringify(ran));
    /* A dictionary or a list a drawing gives replaces the one set for its scope,
       as a native field would: nothing of the scope's is mixed in. */
    const built = web.ok ? readFileSync(web.out, "utf8") : "";
    const specs = [...built.matchAll(/<(tween-play|waapi-anim) data-spec="([^"]*)"/g)].map(match => JSON.parse(match[2].replace(/&quot;/g, '"')));
    const own = specs.filter(spec => spec.duration === 222 || spec.name === "own");
    check("a field tween gives replaces the one set for its scope",
      own.length === 2 && own.some(spec => JSON.stringify(spec) === '{"duration":222}')
        && own.some(spec => spec.name === "own" && spec.keyframes.length === 2 && spec.easing.length === 4),
      JSON.stringify(own));
    /* On paper the host says nothing: a drawing shows its still, not its states
       stacked. The stacked states are the labelled boxes; the still is not. A
       document of drawings only, so that what is counted is the drawings. */
    const paperFile = join(scratch, "paper.typ");
    writeFileSync(paperFile, `#import "@local/tween:${tweenVersion}" as tween
#show: tween.host
#let swatch(width) = box(width: width, height: 20pt, fill: blue)
#tween.tween(swatch(10pt), swatch(30pt))
#tween.tween(swatch(10pt), swatch(20pt), swatch(30pt), play: (duration: 500))
`);
    const stacked = spawnSync("typst", ["eval", "--root", "/", "--features", "html", "--in", paperFile, "--target", "paged",
      'query(label("tween@1")).len()'], { encoding: "utf8" });
    check("tween under a host shows its still on paper",
      stacked.status === 0 && stacked.stdout.trim() === "0", stacked.stdout.trim() || (stacked.stderr ?? "").split("\n")[0]);
  }
}
