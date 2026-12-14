/* Two separate browser profiles. No signaling or HTTP server even for the
   initial load. Feed the actual QR pixels to the other browser as a camera. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { pack } from "../remote/pack.mjs";
import { open } from "./cdp.mjs";
import { serve } from "./serve.mjs";

// Model a deck author with just a copy of the package, a .typ and Typst.
// No build step, JS dependencies, checkout-relative resources or postprocessor.
const scratch = mkdtempSync(join(tmpdir(), "vit-remote-"));
const out = join(scratch, "slides");
cpSync("typst", join(scratch, "typst"), { recursive: true });
cpSync("examples/tutorial.typ", join(scratch, "examples/tutorial.typ"));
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
assert.doesNotMatch(plain, /vit-remote|controller\/app\.js|data-act="remote"|<kbd>r<\/kbd>|Pair or disconnect/);
assert.match(plain, /data-act="speaker"/);
for (const dir of ["plain", "off"]) assert.ok(!existsSync(join(scratch, dir, "controller")));
const enabled = sample("remote: true", "on");
assert.match(enabled, /data-act="remote"/);
assert.match(enabled, /<kbd>r<\/kbd>/);
for (const frame of readdirSync(join(scratch, "plain/frames"))) {
  assert.deepEqual(readFileSync(join(scratch, "on/frames", frame)), readFileSync(join(scratch, "plain/frames", frame)));
}
const controllerDir = join(scratch, "on/controller");
const extra = readdirSync(controllerDir).reduce((n, name) => n + readFileSync(join(controllerDir, name)).length,
  Buffer.byteLength(enabled) - Buffer.byteLength(plain));
console.log("Opt-in remote adds", extra, "bytes. Identical frames.");
// Typst can leave old files in the directory when recompiling in place.
assert.equal(sample("remote: false", "on"), plain);
const noRemote = await pack(join(scratch, "on"), join(scratch, "plain-packed"));
assert.ok(!existsSync(join(noRemote, "controller")));
compile("examples/tutorial.typ", "slides");
console.log("Compiled a fresh bundle with Typst alone.");
if (process.argv.includes("--shots")) mkdirSync("dist/remote", { recursive: true });
const file = path => pathToFileURL(join(out, path)).href;
const requests = [];
async function monitor(page) {
  await page.send("Network.enable");
  page.on(message => {
    if (message.method === "Network.requestWillBeSent") {
      const url = message.params.request.url;
      if (/^(https?|wss?):/.test(url)) requests.push(url);
    }
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "warning")
      console.warn(message.params.args.map(arg => arg.value ?? arg.description).join(" "));
  });
}
async function wait(page, expression) {
  const end = Date.now() + 15000;
  do {
    if (await page.evaluate("return !!(" + expression + ")")) return;
    if (page.errors.length) throw new Error(page.errors.join("\n"));
    await new Promise(resolve => setTimeout(resolve, 80));
  } while (Date.now() < end);
  const status = await page.evaluate('return [...document.querySelectorAll(".vit-pair h1,.notice,#position")].map(x=>x.textContent)');
  throw new Error("Timed out: " + expression + " · " + status.join(" / "));
}
const click = (page, selector) => page.evaluate(`document.querySelector('${selector}').click()`);
async function shot(page, name) {
  if (!process.argv.includes("--shots")) return;
  const { data } = await page.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join("dist/remote", name + ".png"), Buffer.from(data, "base64"));
}
async function speakerShot() {
  if (!process.argv.includes("--shots")) return;
  const targets = await (await fetch("http://127.0.0.1:9551/json/list")).json();
  const target = targets.find(t => t.title.includes("Speaker view"));
  if (!target) return;
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "Page.captureScreenshot" }));
    socket.onmessage = ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.id === 1) {
        socket.close();
        if (msg.error) { reject(new Error(msg.error.message)); return; }
        writeFileSync("dist/remote/speaker.png", Buffer.from(msg.result.data, "base64"));
        resolve();
      }
    };
  });
}
async function startScan(from, to) {
  await wait(from, "document.querySelector('.code')?.width > 0 && !document.querySelector('.code').hidden");
  const png = await from.evaluate('return document.querySelector(".code").toDataURL()');
  await to.evaluate(`
    const image = new Image();
    image.src = ${JSON.stringify(png)};
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 720;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 720, 720);
    ctx.translate(360, 360);
    ctx.rotate(.15);
    const draw = () => ctx.drawImage(image, -210, -240, 420, 480);
    draw();
    navigator.mediaDevices.getUserMedia = async () => {
      const stream = canvas.captureStream(5);
      window.testTrack = stream.getVideoTracks()[0];
      requestAnimationFrame(draw);
      return stream;
    };
    document.querySelector(".scan").click();
  `);
}
async function scan(from, to) {
  await startScan(from, to);
  try {
    await wait(to, 'window.testTrack?.readyState === "ended"');
  } catch (error) {
    console.error(await to.evaluate(`const v=document.querySelector("video");
      return {width:v.videoWidth, height:v.videoHeight, currentTime:v.currentTime,
        readyState:v.readyState, paused:v.paused, muted:v.muted, stream:window.testTrack?.readyState}`));
    await shot(to, "scan-error");
    throw error;
  }
}
async function scannerFallback(from, to) {
  // A delayed failure after Cancel must leave the next scan alone.
  await to.evaluate(`
    const instantiate = WebAssembly.instantiate;
    window.restoreReader = () => { WebAssembly.instantiate = instantiate; };
    window.pendingReaders = [];
    WebAssembly.instantiate = () => new Promise((_, reject) => pendingReaders.push(reject));
  `);
  await startScan(from, to);
  await wait(to, "pendingReaders.length === 1");
  await click(to, ".scan");
  assert.equal(await to.evaluate("return testTrack.readyState"), "ended");
  await startScan(from, to);
  await wait(to, "pendingReaders.length === 2");
  await to.evaluate("pendingReaders[0](new Error('Cancelled'))");
  assert.ok(await to.evaluate('return testTrack.readyState === "live" && !document.querySelector("details").open'));
  await to.evaluate("pendingReaders[1](new Error('WASM blocked')); restoreReader()");
  await wait(to, 'testTrack.readyState === "ended" && document.querySelector("details").open');
  assert.match(await to.evaluate('return document.querySelector(".notice").textContent'), /Paste a code/);
}
async function paste(from, to) {
  await wait(from, "document.querySelector('.sent textarea')?.value.length > 0");
  const text = await from.evaluate('return document.querySelector(".sent textarea").value');
  await to.evaluate(`document.querySelector(".received textarea").value = ${JSON.stringify(text)}`);
  await click(to, ".apply");
}

const mac = await open({ port: 9551, args: ["--disable-popup-blocking"] });
let phone, server;
try {
  phone = await open({ port: 9552 });
  await phone.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, mobile: true, deviceScaleFactor: 1 });
  await Promise.all([monitor(mac), monitor(phone)]);
  await mac.goto(pathToFileURL(join(noRemote, "deck.html")).href, ".vit-deck[data-ready]");
  assert.ok(await mac.evaluate(`
    const key = new KeyboardEvent("keydown", { key: "r", bubbles: true, cancelable: true });
    document.body.dispatchEvent(key);
    return !key.defaultPrevented && !vit.pair && !window.vitRemote && !document.querySelector(".vit-pair");`));
  await Promise.all([mac.goto(file("index.html")), phone.goto(file("controller/index.html"))]);
  await wait(mac, 'document.querySelector(".vit-local input")');
  await shot(mac, "folder");
  const { root } = await mac.send("DOM.getDocument");
  const { nodeId } = await mac.send("DOM.querySelector", { nodeId: root.nodeId, selector: ".vit-local input" });
  await mac.send("DOM.setFileInputFiles", { files: [join(out, "controller")], nodeId });
  await wait(mac, 'document.querySelector(".vit-local [role=status]")?.textContent.includes("Missing")');
  await mac.send("DOM.setFileInputFiles", { files: [out], nodeId });
  await wait(mac, 'window.vit && document.querySelector("[data-act=remote]")');
  assert.ok(await mac.evaluate('return !window.vitRemote && document.querySelector(".vit-dl")?.href.endsWith("index.pdf")'));
  await wait(phone, 'document.querySelector(".scan")');
  const pages = await mac.evaluate('await vitFrames.all(); return vit.pages');
  await mac.send("Input.dispatchKeyEvent", { type: "keyDown", key: "r" });
  await wait(mac, 'document.querySelector(".code:not([hidden])")');
  await shot(mac, "offer");
  await shot(phone, "ready");
  await scannerFallback(mac, phone);
  console.log("Local bundle and controller loaded. Reading offer…");
  await scan(mac, phone);
  await wait(phone, 'document.querySelector(".code:not([hidden])")');
  await shot(phone, "reply");
  await scan(phone, mac);
  await wait(phone, 'document.querySelector("#position")?.textContent && !document.querySelector("#remote").hidden');
  await wait(phone, '[...document.images].every(img => img.naturalWidth > 0)');
  assert.equal(await phone.evaluate('return document.querySelector("#position").textContent'), "1 / " + pages);
  assert.match(await phone.evaluate('return document.querySelector("#notes").textContent'), /desk/);
  await shot(phone, "paired");
  console.log("Paired through QR. Notes and both thumbnails arrived.");
  await click(phone, "#mode");
  await wait(mac, 'vit.mode === "present" && !vit.moving');
  await wait(phone, 'document.querySelector("#mode").textContent === "Desk" && document.querySelector("#current img").naturalWidth > 0');
  const hit = await phone.evaluate('const r=document.querySelector("#current").getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}');
  await phone.send("Input.dispatchMouseEvent", { type: "mousePressed", ...hit, button: "left", clickCount: 1 });
  await wait(mac, 'document.querySelector(".vit-laser").classList.contains("is-on")');
  await phone.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...hit, button: "left", clickCount: 1 });
  await wait(mac, '!document.querySelector(".vit-laser").classList.contains("is-on")');
  await wait(phone, 'document.querySelector("#latency").textContent.includes("ms")');
  console.log("First idle WebRTC round trip:", await phone.evaluate('return document.querySelector("#latency").textContent'));
  // Observe what actually leaves the phone during one press.
  const aim = await phone.evaluate(`const button = document.querySelector("#aim");
    if (button.textContent === "Enable tilt") {
      DeviceOrientationEvent.requestPermission = async () => "granted";
      DeviceMotionEvent.requestPermission = async () => "granted";
      await button.onclick();
    }
    const send = RTCDataChannel.prototype.send;
    const packets = [];
    RTCDataChannel.prototype.send = function (data) {
      const message = JSON.parse(new TextDecoder().decode(data.subarray(1)));
      if (message.type !== "ping") packets.push(message);
      return send.call(this, data);
    };
    window.finishAim = () => { RTCDataChannel.prototype.send = send; return packets; };
    const box=button.getBoundingClientRect();
    return {x:box.left+box.width/2,y:box.top+box.height/2}`);
  await phone.send("Input.dispatchMouseEvent", { type: "mousePressed", ...aim, button: "left", clickCount: 1 });
  // Sweep through north with matching angular velocity. Fix the two
  // timestamps so a slow test runner cannot change the predicted position.
  await phone.evaluate(`const fire = (event, time) =>
      window.dispatchEvent(Object.defineProperty(event, "timeStamp", { value: time }));
    const pose = alpha => new DeviceOrientationEvent("deviceorientation", { alpha, beta:0, gamma:0 });
    fire(pose(2), 100);
    await new Promise(resolve => setTimeout(resolve, 50));
    fire(new DeviceMotionEvent("devicemotion", {
      rotationRate: { alpha:0, beta:0, gamma:-60 }, acceleration: { x:1, y:2, z:3 }
    }), 149);
    fire(pose(359), 150);`);
  await wait(mac, 'document.querySelector(".vit-laser").classList.contains("is-on")');
  await wait(mac, `getComputedStyle(document.querySelector(".vit-trail")).display !== "none" &&
    [...document.querySelectorAll(".vit-trail path[d]")].some(path => path.getTotalLength() > 1)`);
  const left = await phone.evaluate('return parseFloat(document.querySelector("#dot").style.left)');
  assert.ok(Math.abs(left - 56.25) < .15, "motion prediction tracks across north: " + left);
  await phone.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...aim, button: "left", clickCount: 1 });
  await wait(mac, '!document.querySelector(".vit-laser").classList.contains("is-on")');
  const packets = await phone.evaluate("return finishAim()");
  assert.deepEqual(packets.map(m => m.type), ["point", "point", "release"]);
  for (const packet of packets.slice(0, 2)) assert.deepEqual(Object.keys(packet).sort(), ["label", "type", "x", "y"]);
  assert.ok(Math.abs(packets[1].x * 100 - left) < .01);
  console.log("Motion prediction sent only normalized positions and release.");

  // Record when each normalized sample reaches the real stage's SVG.
  // timeOrigin + now is comparable across profiles on the same machine.
  await mac.evaluate(`
    const append = SVGPointList.prototype.appendItem;
    window.sampleTimes = [];
    SVGPointList.prototype.appendItem = function (point) {
      if (document.querySelector(".vit-strokes polyline:last-child")?.points === this) {
        sampleTimes.push([Math.round(point.x * 10), performance.timeOrigin + performance.now()]);
        if (sampleTimes.length === 100) setTimeout(() => {
          document.body.dispatchEvent(new PointerEvent("pointermove", { bubbles:true, pointerType:"mouse" }));
          document.documentElement.dispatchEvent(new PointerEvent("pointerleave", { pointerType:"mouse" }));
        });
      }
      return append.call(this, point);
    };
    document.querySelector('[data-act=speaker]').click();
    window.talk = window.open("", "vit-speaker");
  `);
  await wait(mac, 'talk.document.querySelector("main iframe")?.clientWidth && talk.document.querySelector("#next")');
  for (const phase of ["opening speaker", "warm"]) {
    const sent = await phone.evaluate(`
      const surface = document.querySelector("#current"), r = surface.getBoundingClientRect();
      const times = [];
      // A synthetic pointer cannot be captured by the browser. Capture is
      // exercised above with real CDP input.
      const capture = surface.setPointerCapture;
      surface.setPointerCapture = () => {};
      window.stylus = (type, i, batch = []) => {
        const x = .15 + i / 500;
        const e = new PointerEvent(type, { pointerId: 88, pointerType: "pen", isPrimary: true,
          button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1,
          clientX: r.left + r.width * x, clientY: r.top + r.height * (.5 + .2 * Math.sin(i / 22)) });
        if (batch.length) e.getCoalescedEvents = () => batch.map(j => ({
          clientX: r.left + r.width * (.15 + j / 500), clientY: e.clientY,
        }));
        times.push([Math.round(x * 10000), performance.timeOrigin + performance.now()]);
        surface.dispatchEvent(e);
      };
      for (let i = 0; i < 300; i++) {
        stylus(i ? "pointermove" : "pointerdown", i);
        await new Promise(resolve => setTimeout(resolve, 8));
      }
      surface.setPointerCapture = capture;
      return times;`);
    await wait(mac, "sampleTimes.length >= 300");
    const ink = await mac.evaluate(`
      const lines = d => [...d.querySelectorAll(".vit-strokes polyline")].map(p => p.getAttribute("points"));
      return { main: lines(document), speaker: lines(talk.document), times: sampleTimes };`);
    assert.deepEqual(ink.speaker, ink.main);
    assert.equal(ink.main.length, 3);
    assert.ok(await mac.evaluate(`
      const lines = [...document.querySelectorAll(".vit-strokes polyline")];
      return lines.slice(1).every((line, i) => {
        const prev = lines[i].points;
        const last = prev.getItem(prev.numberOfItems - 1), first = line.points.getItem(0);
        return last.x === first.x && last.y === first.y;
      });`), "successive polyline chunks must share a vertex");
    const samples = new Map(ink.times);
    assert.deepEqual([...samples.keys()], sent.map(([x]) => x));
    const delay = sent.map(([x, time]) => samples.get(x) - time).sort((a,b) => a-b);
    console.log(phase, "300 pen samples before lift, event to stage SVG in ms (median, p95, max):", [delay[150],delay[285],delay[299]].map(x => x.toFixed(2)));
    // A browser can batch samples in one event or move again on lift.
    await phone.evaluate('stylus("pointermove", 302, [300, 301, 302]); stylus("pointerup", 303)');
    await wait(phone, 'document.querySelectorAll("#ink polyline").length === 3');
    assert.deepEqual(await mac.evaluate('return sampleTimes.slice(-4).map(([x]) => x)'), [7500, 7520, 7540, 7560]);
    if (phase === "opening speaker") {
      await click(phone, "#clear");
      await wait(phone, '!document.querySelector("#ink polyline")');
      await mac.evaluate('window.sampleTimes = []');
      await new Promise(resolve => setTimeout(resolve, 700));
    }
  }
  await shot(phone, "pen");
  await speakerShot();
  assert.ok(await mac.evaluate(`
    const doc = talk.document;
    const frame = doc.querySelector("main iframe").getBoundingClientRect();
    const next = doc.querySelector("#next").getBoundingClientRect();
    return next.bottom <= talk.innerHeight + 1 && frame.bottom < next.top && frame.width > 100;`),
    "the current frame and navigation should both fit in the speaker window");
  // A new contact must not continue the previous stroke.
  await click(phone, "#pen");
  for (const [type, x] of [["mousePressed", 56], ["mouseMoved", 96], ["mouseReleased", 96]]) {
    await phone.send("Input.dispatchMouseEvent", { type, x, y: hit.y + 70, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
  }
  await wait(phone, 'document.querySelectorAll("#ink polyline").length === 4');
  assert.ok(await mac.evaluate('return document.querySelector(".vit-strokes polyline:last-child").points.getItem(0).y > 750'));
  await click(phone, "#pen");
  await mac.evaluate('talk.close()');
  await mac.send("Page.bringToFront");
  await click(phone, "#next");
  await wait(mac, 'vit.label() === "2.1" && !vit.moving');
  await wait(phone, `document.querySelector("#position").textContent === "2.1 / ${pages}" && [...document.images].every(img => img.naturalWidth > 0)`);
  await shot(phone, "next");
  await phone.send("Emulation.setDeviceMetricsOverride", { width: 1024, height: 768, mobile: true, deviceScaleFactor: 1 });
  await shot(phone, "tablet");
  await click(phone, "#prev");
  await wait(mac, 'vit.label() === "1" && !vit.moving');
  await wait(phone, 'document.querySelectorAll("#ink polyline").length === 4');
  await click(phone, "#clear");
  await wait(mac, '!document.querySelector(".vit-strokes polyline")');
  await wait(phone, '!document.querySelector("#ink polyline")');
  await click(phone, "#blank");
  await wait(mac, 'document.body.classList.contains("vit-black")');
  await click(phone, "#blank");
  await wait(mac, '!document.body.classList.contains("vit-black")');
  const stepped = await mac.evaluate(`const index = vit.deck.dataset.steps.split(" ").findIndex(n => +n > 0);
    vit.go(index, 0); return [vit.label(index, 0), vit.label(index, 1)]`);
  await wait(mac, `vit.label() === "${stepped[0]}" && !vit.moving`);
  await wait(phone, `document.querySelector("#position").textContent.startsWith("${stepped[0]} / ") &&
    [...document.images].every(img => img.naturalWidth > 0)`);
  assert.equal(await phone.evaluate("return document.images[0].src !== document.images[1].src"), true);
  await click(phone, "#next");
  await wait(mac, `vit.label() === "${stepped[1]}"`);
  await wait(phone, `document.querySelector("#position").textContent.startsWith("${stepped[1]} / ")`);
  await mac.evaluate('vit.go(vit.total - 1, 0)');
  await wait(phone, 'document.querySelector("#next").disabled && document.querySelector(".upcoming").hidden');
  console.log("Remote navigation, laser and keyboard-side sync passed.");
  await click(phone, "#end");
  await wait(mac, 'document.querySelector("[data-act=remote]").ariaPressed === "false"');
  assert.equal(await phone.evaluate('return document.querySelector("#notes")'), null);
  await click(mac, "[data-act=remote]");
  await phone.evaluate('document.querySelector(".received textarea").value="vit1:answer:bad"');
  await click(phone, ".apply");
  await wait(phone, 'document.querySelector(".notice").textContent');
  await paste(mac, phone);
  await paste(phone, mac);
  await wait(phone, '!document.querySelector("#remote").hidden && document.querySelector("#position").textContent');
  await click(mac, "[data-act=remote]");
  await click(mac, ".disconnect");
  await wait(phone, 'document.querySelector("#remote").hidden');
  assert.deepEqual(requests, []);
  console.log("Re-pair by hand, disconnect either way. Zero HTTP or WebSocket requests.");

  await mac.evaluate(`const open = window.open;
    window.open = (...args) => (window.popup = open(...args));
    const remote = document.querySelector("[data-act=remote]");
    remote.click();
    // Reopen before the old dialog's queued close event fires.
    document.querySelector(".vit-pair .dismiss").click();
    remote.click();`);
  await wait(mac, 'document.querySelector(".demo").offsetWidth > 0');
  await click(mac, ".demo");
  await wait(mac, 'window.popup?.document.querySelector("#position")?.textContent');
  await mac.evaluate('popup.document.querySelector("#prev").click()');
  await wait(mac, 'vit.after() && !vit.moving');
  await mac.evaluate('popup.close()');
  await wait(mac, 'document.querySelector("[data-act=remote]").ariaPressed === "false"');
  assert.deepEqual(requests, []);
  console.log("Rehearsal window controls the deck.");

  // Optional legacy export works from a single file without controller/app.js alongside.
  const standalone = await pack(out, join(scratch, "packed"));
  await mac.goto(pathToFileURL(join(standalone, "deck.html")).href);
  await wait(mac, 'window.vit && window.vitRemote && !document.querySelector(".vit-dl")');
  await click(mac, "[data-act=remote]");
  await wait(mac, 'document.querySelector(".demo")?.offsetWidth > 0');
  assert.deepEqual(requests, []);

  // A hosted bundle uses the same entry point, and downloads the QR code
  // library on first use only. The handout link must remain intact.
  server = await serve(out);
  await mac.goto(server.url());
  await wait(mac, 'window.vit && document.querySelector(".vit-dl")');
  assert.ok(!requests.includes(server.url("controller/app.js")));
  await click(mac, "[data-act=remote]");
  await wait(mac, 'document.querySelector(".demo")?.offsetWidth > 0');
  assert.equal(requests.filter(url => url === server.url("controller/app.js")).length, 1);
  await server.close();
  server = null;
  console.log("Packed and hosted players both support pairing.");

  // Separate install test. Only serve public files, then remove that origin.
  server = await serve(join(out, "controller"));
  const url = server.url();
  await phone.goto(url);
  await wait(phone, 'document.querySelector("#offline").textContent.includes("Ready offline") && navigator.serviceWorker.controller');
  await server.close();
  server = null;
  await phone.goto("about:blank");
  await phone.goto(url);
  await wait(phone, 'document.querySelector(".scan") && document.querySelector("#offline").textContent.includes("Ready offline")');
  console.log("Controller reopened from its offline cache.");
  assert.deepEqual(mac.errors.concat(phone.errors), []);
} finally {
  if (mac.errors.length || phone?.errors.length) console.error(mac.errors, phone?.errors);
  mac.close();
  phone?.close();
  await server?.close();
  rmSync(scratch, { recursive: true, force: true });
}
