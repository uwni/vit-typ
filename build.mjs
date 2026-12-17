/* Maintainer build outputs
   - dist/<version>/ contains the Typst package. Its web/ directory holds
     the shared runtime and templates for standalone and online decks.
     The build copies these assets to typst/web/ for direct source imports.
   - dist/web/ serves the player app, phone controller, registry and runtime
     releases for online decks.
   - Typst compiles docs/api.typ with tidy to produce docs/api.pdf.

   node build.mjs            build all three outputs
   node build.mjs --typst    skip the hosted site
   node build.mjs --watch    rebuild web assets, copy Typst source changes
                             and run typst watch for the API reference */
import {
  PACKAGE_ASSETS_OUT, WEB_OUT, buildPackageAssets, buildRuntime, buildWeb, uiOptions,
} from "./web/build.mjs";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, readFileSync, rmSync, watch, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const TYPST = join(ROOT, "typst");

// Read the version from the [package] table in typst.toml.
export const version = () => {
  const toml = readFileSync(join(TYPST, "typst.toml"), "utf8");
  const section = /^\[package\][^\n]*\n([\s\S]*?)(?=^\[|$(?![\s\S]))/m.exec(toml)?.[1] ?? "";
  const found = /^\s*version\s*=\s*"([^"]+)"/m.exec(section)?.[1];
  if (!found) throw new Error("typst/typst.toml has no [package] version");
  return found;
};

export const output = () => join(ROOT, "dist", version());

const copyPackageSources = directory => {
  cpSync(TYPST, directory, {
    recursive: true,
    filter: source => source !== PACKAGE_ASSETS_OUT && basename(source) !== ".DS_Store",
  });
  cpSync(join(ROOT, "LICENSE"), join(directory, "LICENSE"));
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  writeFileSync(join(directory, "README.md"),
    readme.replaceAll("](docs/", "](https://github.com/uwni/vit-typ/blob/main/docs/"));
};

// Tests can build a fresh package into a temporary directory without touching dist or typst/web.
export const buildInto = async directory => {
  copyPackageSources(directory);
  const ui = await uiOptions();
  await buildPackageAssets(join(directory, "web"), ui);
  return directory;
};

export const build = () => {
  const directory = output();
  rmSync(directory, { recursive: true, force: true });
  return buildInto(directory);
};

const DOCS = ["--root", ROOT, join(ROOT, "docs/api.typ"), join(ROOT, "docs/api.pdf")];

const docs = () => execFileSync("typst", ["compile", ...DOCS], { stdio: "inherit" });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const typstOnly = process.argv.includes("--typst");
  const directory = output();
  rmSync(directory, { recursive: true, force: true });
  copyPackageSources(directory);
  const ui = await uiOptions();
  const runtime = await buildRuntime(ui);
  await buildPackageAssets(join(directory, "web"), ui, runtime);
  const syncPackageAssets = () => {
    rmSync(PACKAGE_ASSETS_OUT, { recursive: true, force: true });
    cpSync(join(directory, "web"), PACKAGE_ASSETS_OUT, { recursive: true });
  };
  syncPackageAssets();
  console.log("built " + directory);
  if (!typstOnly) {
    await buildWeb(WEB_OUT, ui, runtime);
    console.log("built " + WEB_OUT);
  }
  if (process.argv.includes("--watch")) {
    let pending;
    const refresh = () => {
      clearTimeout(pending);
      pending = setTimeout(async () => {
        try {
          const freshUi = await uiOptions();
          const fresh = await buildRuntime(freshUi);
          await buildPackageAssets(join(directory, "web"), freshUi, fresh);
          syncPackageAssets();
          if (!typstOnly) await buildWeb(WEB_OUT, freshUi, fresh);
        } catch (error) { console.error(error); }
      }, 80);
    };
    watch(join(ROOT, "web"), { recursive: true }, refresh);
    watch(TYPST, { recursive: true }, (_, file) => {
      if (file?.split(/[\\/]/)[0] === "web") return;
      copyPackageSources(directory);
      console.log("copied typst/" + (file ?? ""));
    });
    const reference = spawn("typst", ["watch", ...DOCS], { stdio: "inherit" });
    for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { reference.kill(); process.exit(); });
  } else {
    docs();
    console.log("built docs/api.pdf");
  }
}
