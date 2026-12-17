import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { webcrypto } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { buildInto } from "../../build.mjs";
import { buildWeb, uiOptions } from "../../web/build.mjs";

const scratch = mkdtempSync(join(tmpdir(), "vit-remote-"));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));
const out = join(scratch, "slides");
const webDir = join(scratch, "web");
// Build from source as a maintainer, then check the package a user would get.
const fresh = await buildInto(join(scratch, "typst"));
await buildWeb(webDir, await uiOptions());
const assets = dir => readdirSync(dir, { recursive: true })
  .filter(file => !file.endsWith(".DS_Store") && statSync(join(dir, file)).isFile()).sort();
const built = join(fresh, "web"), shipped = "typst/web";
const speaker = readFileSync("web/speaker.html");
for (const dir of [built, webDir]) assert.deepEqual(readFileSync(join(dir, "speaker.html")), speaker);
assert.deepEqual(readFileSync(join(webDir, "_headers")), readFileSync("web/_headers"));
const stale = [...new Set([...assets(built), ...assets(shipped)])].filter(file => {
  const a = join(built, file), b = join(shipped, file);
  return !existsSync(a) || !existsSync(b) || !readFileSync(a).equals(readFileSync(b));
});
assert.deepEqual(stale, [], "Stale typst/web assets. Run npm run build before shipping.");

// A malformed frame must read as invalid, not escape as a WebAssembly
// exception; that regression happens when LTO drops ZXing's catch handlers.
{
  const qr = createRequire(import.meta.url)("qrcode-generator");
  const raw = Uint8Array.from({ length: 500 }, (_, i) => 32 + (i * 73 % 90));
  const payload = "vit1:answer:0123456789abcdef:" + String.fromCharCode(...raw);
  const code = qr(0, "M");
  code.addData(payload);
  code.make();
  const modules = code.getModuleCount(), size = 480;
  const frame = ({ rot = 0, scale = 1, cx = .5, cy = .5, blur = 0, noise = 0, seed = 1 } = {}) => {
    let data = new Uint8ClampedArray(size * size * 4).fill(255);
    const cos = Math.cos(rot), sin = Math.sin(rot), qrPix = size * scale, ox = size * cx, oy = size * cy;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dx = x - ox, dy = y - oy, u = dx * cos + dy * sin, v = -dx * sin + dy * cos;
      const gx = (u / qrPix + .5) * (modules + 8) - 4, gy = (v / qrPix + .5) * (modules + 8) - 4;
      if (gx >= 0 && gx < modules && gy >= 0 && gy < modules && code.isDark(Math.floor(gy), Math.floor(gx))) {
        const i = (y * size + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = 0;
      }
    }
    if (blur) {
      const out = new Uint8ClampedArray(data.length);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        let sum = 0, count = 0;
        for (let dy = -blur; dy <= blur; dy++) for (let dx = -blur; dx <= blur; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < size && yy < size) { sum += data[(yy * size + xx) * 4]; count++; }
        }
        const i = (y * size + x) * 4;
        out[i] = out[i + 1] = out[i + 2] = sum / count;
        out[i + 3] = 255;
      }
      data = out;
    }
    let state = seed;
    const random = () => {
      state = (state + 0x6D2B79F5) | 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let i = 0; i < data.length; i += 4) {
      data[i] = data[i + 1] = data[i + 2] = Math.max(0, Math.min(255, data[i] + (random() - .5) * noise));
      data[i + 3] = 255;
    }
    return data;
  };
  let memory;
  const unavailable = () => 8;
  const { instance } = await WebAssembly.instantiate(readFileSync("web/remote/qr/reader.wasm"), {
    wasi_snapshot_preview1: {
      random_get(ptr, length) { webcrypto.getRandomValues(new Uint8Array(memory.buffer, ptr, length)); return 0; },
      environ_sizes_get(count, length) {
        const view = new DataView(memory.buffer);
        view.setUint32(count, 0, true);
        view.setUint32(length, 0, true);
        return 0;
      },
      environ_get: () => 0, fd_close: unavailable, fd_seek: unavailable, fd_write: unavailable,
      proc_exit() { throw new Error("QR reader stopped"); },
    },
  });
  memory = instance.exports.memory;
  const { frame: pixels, scan, _initialize } = instance.exports;
  _initialize();
  const ptr = pixels();
  const readQR = data => {
    new Uint8Array(memory.buffer, ptr, data.length).set(data);
    return scan(size);
  };
  assert.equal(readQR(frame({ rot: -.3, scale: .4, blur: 1, noise: 20, seed: 4 })), 0,
    "Malformed frame must be reported as invalid, not throw.");
  const length = readQR(frame({ scale: .7 }));
  assert.ok(length > 0, "Clean QR code must decode.");
  assert.equal(new TextDecoder().decode(new Uint8Array(memory.buffer, ptr, length)), payload);
}

// From here on the deck author needs only the package, a .typ and Typst.
cpSync("examples/tutorial.typ", join(scratch, "examples/tutorial.typ"));
cpSync("examples/lessons", join(scratch, "examples/lessons"), { recursive: true });
const typst = process.env.PATH.split(delimiter).map(dir => resolve(dir, "typst")).find(existsSync);
const compile = (source, dest, extra = []) => execFileSync(typst,
  ["c", "--root", ".", "--features", "bundle,html", "-f", "bundle", ...extra, source, dest],
  { cwd: scratch, env: { ...process.env, PATH: "" }, stdio: "pipe" });
const sample = (args, dest) => {
  writeFileSync(join(scratch, "sample.typ"), `#import "typst/lib.typ": *
    #show: deck.with(font: "Libertinus Serif", ${args})
    #slide[Hello]
    #slide[Next]`);
  compile("sample.typ", dest);
  const htmlPath = join(scratch, dest, "index.html");
  return {
    html: existsSync(htmlPath) ? readFileSync(htmlPath, "utf8") : null,
    manifest: JSON.parse(readFileSync(join(scratch, dest, "manifest.json"), "utf8")),
  };
};

// Standalone decks embed the player in index.html and emit remote.js separately.
const standaloneOn = sample("", "on");
assert.deepEqual(standaloneOn.manifest.playerFiles, ["index.html", "speaker.html", "remote.js"]);
assert.equal(standaloneOn.manifest.remote, true);
assert.ok(existsSync(join(scratch, "on/remote.js")));
assert.ok(!existsSync(join(scratch, "on/controller")));

const standaloneOff = sample("remote: false", "off");
assert.deepEqual(standaloneOff.manifest.playerFiles, ["index.html", "speaker.html"]);
assert.equal(standaloneOff.manifest.remote, false);
assert.ok(!existsSync(join(scratch, "off/remote.js")));
assert.ok(!existsSync(join(scratch, "off/controller")));
assert.equal(standaloneOn.html, standaloneOff.html);

// Online uses the same runtime release, served separately.
const online = sample('player: "online"', "online");
assert.deepEqual(online.manifest.playerFiles, ["index.html", "speaker.html"]);
assert.equal(online.manifest.remote, true);
assert.ok(online.html.includes("https://uwni.github.io/vit-typ/registry.json"));
assert.ok(!existsSync(join(scratch, "online/remote.js")));

assert.ok(!online.html.includes("location.replace"));
assert.ok(!online.html.includes("__VIT_"));
for (const dir of ["on", "off", "online"]) assert.ok(existsSync(join(scratch, dir, "speaker.html")));
const { id: release, integrity } = JSON.parse(readFileSync(join(built, "release.json")));
assert.ok(online.html.includes(release));
for (const name of ["player.js", "chrome.js", "player.css", "remote.js"]) {
  assert.ok(online.html.includes(integrity[name]));
  const asset = readFileSync(join(webDir, "runtime", release, name), "utf8");
  assert.equal(asset, readFileSync(join(webDir, name), "utf8"));
  if (name === "remote.js") assert.equal(asset, readFileSync(join(scratch, "on", name), "utf8"));
  else assert.ok(standaloneOn.html.includes(asset.replace(/<\/script/gi, "<\\/script")));
}
assert.ok(sample('credentials: "omit"', "omit").html.includes('data-credentials="omit"'));

// Custom asset directory.
const customPlayer = "https://player.example/vit/";
const custom = sample(`player: "${customPlayer}"`, "custom");
assert.deepEqual(custom.manifest.playerFiles, ["index.html", "speaker.html"]);
assert.equal(custom.manifest.remote, true);
assert.ok(custom.html.includes(customPlayer));
assert.ok(!existsSync(join(scratch, "custom/remote.js")));

// Content-only decks keep notes.html and manifest.remote but omit the player files.
const pureTrue = sample("player: false, remote: true", "pure-true");
assert.deepEqual(pureTrue.manifest.playerFiles, []);
assert.equal(pureTrue.html, null);
assert.ok(!existsSync(join(scratch, "pure-true/speaker.html")));
assert.equal(pureTrue.manifest.remote, true);
assert.ok(!existsSync(join(scratch, "pure-true/remote.js")));

const pureFalse = sample("player: none, remote: false", "pure-false");
assert.deepEqual(pureFalse.manifest.playerFiles, []);
assert.equal(pureFalse.html, null);
assert.equal(pureFalse.manifest.remote, false);
assert.ok(!existsSync(join(scratch, "pure-false/remote.js")));

for (const url of [
  "http://player.example/", "https://user@player.example/", customPlayer + "?a=1",
  customPlayer + "#x", customPlayer + "a&b", customPlayer + "a\\\\b",
]) {
  assert.throws(() => sample(`player: "${url}"`, "invalid"), /trusted HTTPS online player URL/);
}
assert.throws(() => sample('player: "standalone", remote: "offline"', "bad-remote"), /remote must be true or false/);
assert.throws(() => sample('player: false, remote: "offline"', "bad-pure-remote"), /remote must be true or false/);
for (const frame of readdirSync(join(scratch, "off/frames"))) {
  assert.deepEqual(readFileSync(join(scratch, "on/frames", frame)), readFileSync(join(scratch, "off/frames", frame)));
}
console.log("Player modes (standalone default, online, custom URL, false/none) and boolean remote verified.");

// Typst can leave old files (e.g. remote.js) in the directory when recompiling in place.
const switched = sample('player: "online"', "on");
assert.deepEqual(switched.manifest.playerFiles, online.manifest.playerFiles);
assert.equal(switched.manifest.remote, true);
assert.deepEqual(sample("player: none", "on").manifest.playerFiles, []);
const recompiled = sample("remote: false", "on");
assert.deepEqual(recompiled.manifest.playerFiles, ["index.html", "speaker.html"]);
assert.equal(recompiled.manifest.remote, false);
assert.ok(existsSync(join(scratch, "on/remote.js")), "stale remote.js remains on disk");

export { scratch, out, webDir, compile };
