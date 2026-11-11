/* The package, as Typst will import it: dist/<version>/, the version read from
   typst/typst.toml. The two sources are the package's two halves: typst/, what
   runs when a document compiles, is copied in as it is, with the README and the
   LICENSE; web/, what runs in the browser, is minified into web/ beside it,
   which is where lib.typ reads it from. So typst/lib.typ does not compile in
   place. Only the copy in dist/ has web/ next to it.

   Each source is transformed on its own, not bundled: every script is one
   IIFE, and the scripts share nothing but `window.vit`, the DOM and
   `vitMarks`, so names at the top level are kept. The stylesheet keeps every
   `var(--vit-…)`, which lib.typ reads back out of it.

   Then the API reference, docs/api.pdf, which tidy reads out of typst/lib.typ's
   own comments. It stays in docs/, where the README points, and is committed.
   `build` alone is the package, which is all the invariants need.
     node build.mjs            both, once
     node build.mjs --watch    both, again on every save (the reference by
                               `typst watch`, which knows what it read) */
import * as esbuild from "esbuild";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, readFileSync, rmSync, watch } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const TYPST = join(ROOT, "typst");

/* `version` under [package], and not a `version` of any later table */
export const version = () => {
  const toml = readFileSync(join(TYPST, "typst.toml"), "utf8");
  const section = /^\[package\][^\n]*\n([\s\S]*?)(?=^\[|$(?![\s\S]))/m.exec(toml)?.[1] ?? "";
  const found = /^\s*version\s*=\s*"([^"]+)"/m.exec(section)?.[1];
  if (!found) throw new Error("typst/typst.toml has no [package] version");
  return found;
};

export const output = () => join(ROOT, "dist", version());

const copy = directory => {
  cpSync(TYPST, directory, { recursive: true, filter: source => basename(source) !== ".DS_Store" });
  for (const name of ["README.md", "LICENSE"]) cpSync(join(ROOT, name), join(directory, name));
};

const options = directory => ({
  absWorkingDir: ROOT,
  entryPoints: ["web/frames.js", "web/hoist.js", "web/runtime.js", "web/chrome.js", "web/deck.css"],
  outbase: ".",
  outdir: directory,
  outExtension: { ".js": ".min.js" },
  minify: true,
  charset: "utf8",
  legalComments: "none",
  logLevel: "warning",
});

/* from nothing, so a file gone from typst/ or web/ is gone from the package */
export const build = async () => {
  const directory = output();
  rmSync(directory, { recursive: true, force: true });
  copy(directory);
  await esbuild.build(options(directory));
  return directory;
};

const DOCS = ["--root", ROOT, join(ROOT, "docs/api.typ"), join(ROOT, "docs/api.pdf")];

export const docs = () => execFileSync("typst", ["compile", ...DOCS], { stdio: "inherit" });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const directory = await build();
  console.log("built " + directory);
  if (process.argv.includes("--watch")) {
    const context = await esbuild.context({ ...options(directory), logLevel: "info" });
    await context.watch();
    watch(TYPST, { recursive: true }, (_, file) => {
      copy(directory);
      console.log("copied typst/" + (file ?? ""));
    });
    const reference = spawn("typst", ["watch", ...DOCS], { stdio: "inherit" });
    // a Ctrl-C reaches both, a kill only this one: the watcher goes with it
    for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { reference.kill(); process.exit(); });
  } else {
    docs();
    console.log("built docs/api.pdf");
  }
}
