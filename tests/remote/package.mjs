import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { buildInto } from "../../build.mjs";

const scratch = mkdtempSync(join(tmpdir(), "vit-remote-"));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));
const out = join(scratch, "slides");
// Build from source as a maintainer, then check the package a user would get.
const fresh = await buildInto(join(scratch, "typst"));
const assets = dir => readdirSync(dir, { recursive: true })
  .filter(file => !file.endsWith(".DS_Store") && statSync(join(dir, file)).isFile()).sort();
const built = join(fresh, "web"), shipped = "typst/web";
const stale = [...new Set([...assets(built), ...assets(shipped)])].filter(file => {
  const a = join(built, file), b = join(shipped, file);
  return !existsSync(a) || !existsSync(b) || !readFileSync(a).equals(readFileSync(b));
});
assert.deepEqual(stale, [], "Stale typst/web assets. Run npm run build before shipping.");

// From here on the deck author needs only the package, a .typ and Typst.
cpSync("examples/tutorial.typ", join(scratch, "examples/tutorial.typ"));
cpSync("examples/lessons", join(scratch, "examples/lessons"), { recursive: true });
const typst = process.env.PATH.split(delimiter).map(dir => resolve(dir, "typst")).find(existsSync);
const compile = (source, dest) => execFileSync(typst,
  ["c", "--root", ".", "--features", "bundle,html", "-f", "bundle", source, dest],
  { cwd: scratch, env: { ...process.env, PATH: "" }, stdio: "pipe" });
const sample = (args, dest) => {
  writeFileSync(join(scratch, "sample.typ"), `#import "typst/lib.typ": *
    #show: deck.with(font: "Libertinus Serif", ${args})
    #slide[Hello]
    #slide[Next]`);
  compile("sample.typ", dest);
  return readFileSync(join(scratch, dest, "index.html"), "utf8");
};
const plain = sample("", "plain");
assert.equal(sample("remote: false", "off"), plain);
assert.doesNotMatch(plain, /id="vit-remote"|controller\/app\.js|Pair or disconnect/);
for (const dir of ["plain", "off"]) assert.ok(!existsSync(join(scratch, dir, "controller")));
const enabled = sample("remote: true", "on");
assert.match(enabled, /id="vit-remote"/);
const address = "https://controller.test/vit/";
const linked = sample(`remote: "${address}"`, "linked");
assert.ok(linked.includes('data-controller="' + address + '"'));
for (const url of ["http://controller.test", "https://user@controller.test", address + "?code=", address + "#old"]) {
  assert.throws(() => sample(`remote: "${url}"`, "invalid"), /trusted HTTPS controller URL/);
}
for (const frame of readdirSync(join(scratch, "plain/frames"))) {
  assert.deepEqual(readFileSync(join(scratch, "on/frames", frame)), readFileSync(join(scratch, "plain/frames", frame)));
}
const controllerDir = join(scratch, "on/controller");
assert.deepEqual(assets(controllerDir), assets(join(built, "controller")));
const extra = readdirSync(controllerDir).reduce((n, name) => n + readFileSync(join(controllerDir, name)).length,
  Buffer.byteLength(enabled) - Buffer.byteLength(plain));
console.log("Opt-in remote adds", extra, "bytes. Identical frames.");
// Typst can leave old files in the directory when recompiling in place.
assert.equal(sample("remote: false", "on"), plain);

export { scratch, out, address, compile };
