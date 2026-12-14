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
import { buildController, uiOptions } from "./web/build.mjs";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, readFileSync, rmSync, watch, writeFileSync } from "node:fs";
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
  cpSync(join(ROOT, "LICENSE"), join(directory, "LICENSE"));
  // The package contains the README alone. Its chapters live in the checkout.
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  writeFileSync(join(directory, "README.md"),
    readme.replaceAll("](docs/", "](https://github.com/uwni/vit-typ/blob/main/docs/"));
};

const options = directory => ({
  absWorkingDir: ROOT,
  entryPoints: ["web/frames.js", "web/hoist.js", "web/runtime.js", { in: "web/remote/entry.js", out: "web/remote" }, "web/deck.css"],
  bundle: true,
  outbase: ".",
  outdir: directory,
  outExtension: { ".js": ".min.js" },
  minify: true,
  charset: "utf8",
  legalComments: "none",
  logLevel: "warning",
});

const browser = async directory => {
  const ui = await uiOptions();
  await Promise.all([
    esbuild.build(options(directory)),
    esbuild.build({ ...options(directory), ...ui, entryPoints: ["web/chrome.js"] }),
    buildController(join(directory, "web"), ui),
  ]);
};

// Tests can build in a fresh temporary directory without touching dist or typst/web.
export const buildInto = async directory => {
  copy(directory);
  await browser(directory);
  return directory;
};

export const build = () => {
  const directory = output();
  rmSync(directory, { recursive: true, force: true });
  return buildInto(directory);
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
    watch(join(ROOT, "web"), { recursive: true }, refresh);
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
