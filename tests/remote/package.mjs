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
const compile = (source, dest) => execFileSync(typst,
  ["c", "--root", ".", "--features", "bundle,html", "-f", "bundle", source, dest],
  { cwd: scratch, env: { ...process.env, PATH: "" }, stdio: "pipe" });
const sample = (args, dest) => {
  writeFileSync(join(scratch, "sample.typ"), `#import "typst/lib.typ": *
    #show: deck.with(font: "Libertinus Serif", ${args})
    #slide[Hello]
    #slide[Next]`);
  compile("sample.typ", dest);
  return {
    html: readFileSync(join(scratch, dest, "index.html"), "utf8"),
    manifest: JSON.parse(readFileSync(join(scratch, dest, "manifest.json"), "utf8")),
  };
};

// Default zero-config enables remote (default public HTTPS URL), ships remote.js,
// and never bundles the phone's controller/ directory.
const defaults = sample("", "on");
assert.equal(typeof defaults.manifest.remote, "string");
assert.match(defaults.manifest.remote, /^https:\/\//);
assert.ok(existsSync(join(scratch, "on/remote.js")));
assert.ok(!existsSync(join(scratch, "on/controller")));

const off = sample("remote: false", "off");
assert.equal(off.manifest.remote, false);
assert.ok(!existsSync(join(scratch, "off/remote.js")));
assert.ok(!existsSync(join(scratch, "off/controller")));

const offline = sample('remote: "offline"', "offline");
assert.equal(offline.manifest.remote, "offline");
assert.ok(existsSync(join(scratch, "offline/remote.js")));

const address = "https://controller.test/remote/";
const linked = sample(`remote: "${address}"`, "linked");
assert.equal(linked.manifest.remote, address);
assert.ok(existsSync(join(scratch, "linked/remote.js")));

// Static passthrough guarantee: index.html is identical across every deck config.
assert.equal(defaults.html, off.html);
assert.equal(defaults.html, offline.html);
assert.equal(defaults.html, linked.html);

for (const url of ["http://controller.test", "https://user@controller.test", address + "?code=", address + "#old"]) {
  assert.throws(() => sample(`remote: "${url}"`, "invalid"), /trusted HTTPS controller URL/);
}
for (const frame of readdirSync(join(scratch, "off/frames"))) {
  assert.deepEqual(readFileSync(join(scratch, "on/frames", frame)), readFileSync(join(scratch, "off/frames", frame)));
}
console.log("Decoupled index.html identical across all remote modes. No controller/ in deck bundles.");

// Typst can leave old files (e.g. remote.js) in the directory when recompiling in place.
const recompiled = sample("remote: false", "on");
assert.equal(recompiled.manifest.remote, false);
assert.ok(existsSync(join(scratch, "on/remote.js")), "stale remote.js remains on disk");

export { scratch, out, webDir, address, compile };
