/* Maintainer build. A user imports the complete package with Typst.
   Build fresh browser files for tests in dist/<version>, and on an explicit
   build also refresh the copy shipped with the source package in typst/web.
   Each entry has a separate output. Chrome bundles the presenter UI that
   it shares with the phone controller. The stylesheet keeps every
   `var(--vit-…)`, which lib.typ reads back out of it.

   Then the API reference, docs/api.pdf, which tidy reads out of typst/lib.typ's
   own comments. It stays in docs/, where the README points, and is committed.
   `build` alone is the package, which is all the invariants need.
     node build.mjs            both, once
     node build.mjs --watch    both, again on every save (the reference by
                               `typst watch`, which knows what it read) */
import * as esbuild from "esbuild";
import { buildController } from "./remote/build.mjs";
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
  cpSync(TYPST, directory, { recursive: true, filter: source => source !== join(TYPST, "web") && basename(source) !== ".DS_Store" });
  for (const name of ["README.md", "LICENSE"]) cpSync(join(ROOT, name), join(directory, name));
};

const options = directory => ({
  absWorkingDir: ROOT,
  entryPoints: ["web/frames.js", "web/hoist.js", "web/runtime.js", "web/remote.js", "web/chrome.js", "web/deck.css"],
  bundle: true,
  loader: { ".html": "text" },
  outbase: ".",
  outdir: directory,
  outExtension: { ".js": ".min.js" },
  minify: true,
  charset: "utf8",
  legalComments: "none",
  logLevel: "warning",
});

const browser = directory => Promise.all([
  esbuild.build(options(directory)), buildController(join(directory, "web/controller")),
]);

/* from nothing, so a file gone from typst/ or web/ is gone from the package */
export const build = async () => {
  const directory = output();
  rmSync(directory, { recursive: true, force: true });
  copy(directory);
  await browser(directory);
  return directory;
};

const DOCS = ["--root", ROOT, join(ROOT, "docs/api.typ"), join(ROOT, "docs/api.pdf")];

export const docs = () => execFileSync("typst", ["compile", ...DOCS], { stdio: "inherit" });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const directory = await build();
  const publish = () => cpSync(join(directory, "web"), join(TYPST, "web"), { recursive: true });
  publish();
  console.log("built " + directory);
  if (process.argv.includes("--watch")) {
    let pending;
    const refresh = () => {
      clearTimeout(pending);
      pending = setTimeout(async () => {
        try {
          await browser(directory);
          publish();
        } catch (error) { console.error(error); }
      }, 80);
    };
    for (const folder of ["web", "remote"]) watch(join(ROOT, folder), { recursive: true }, refresh);
    watch(TYPST, { recursive: true }, (_, file) => {
      if (file?.split(/[\\/]/)[0] === "web") return;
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
