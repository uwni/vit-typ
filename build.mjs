/* Maintainer build. Produces both:
   1. Typst package assets in dist/<version>/ and typst/web/ (Standalone player)
   2. Deployable Hosted Web App in dist/web/ (online player + /remote/ PWA)
   3. API reference docs/api.pdf (via tidy + typst)

   Usage:
     node build.mjs            all targets + docs
     node build.mjs --typst    Typst package + docs only
     node build.mjs --watch    rebuild browser targets and docs on save */
import { STANDALONE_OUT, WEB_OUT, buildRuntime, buildStandalone, buildWeb, uiOptions } from "./web/build.mjs";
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
  cpSync(TYPST, directory, {
    recursive: true,
    filter: source => source !== join(TYPST, "web") && basename(source) !== ".DS_Store",
  });
  cpSync(join(ROOT, "LICENSE"), join(directory, "LICENSE"));
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  writeFileSync(join(directory, "README.md"),
    readme.replaceAll("](docs/", "](https://github.com/uwni/vit-typ/blob/main/docs/"));
};

// Tests can build a fresh package into a temporary directory without touching dist or typst/web.
export const buildInto = async directory => {
  copy(directory);
  const ui = await uiOptions();
  await buildStandalone(join(directory, "web"), ui);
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
  copy(directory);
  const ui = await uiOptions();
  const runtime = await buildRuntime(ui);
  await buildStandalone(join(directory, "web"), ui, runtime);
  const publish = () => {
    rmSync(STANDALONE_OUT, { recursive: true, force: true });
    cpSync(join(directory, "web"), STANDALONE_OUT, { recursive: true });
  };
  publish();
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
          await buildStandalone(join(directory, "web"), freshUi, fresh);
          publish();
          if (!typstOnly) await buildWeb(WEB_OUT, freshUi, fresh);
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
    for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { reference.kill(); process.exit(); });
  } else {
    docs();
    console.log("built docs/api.pdf");
  }
}
