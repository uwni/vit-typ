import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

if (process.argv.includes("--shots")) mkdirSync("dist/remote", { recursive: true });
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
async function chooseFolder(page, directory) {
  await wait(page, 'document.querySelector(".vit-local input")');
  const { root } = await page.send("DOM.getDocument");
  const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: ".vit-local input" });
  await page.send("DOM.setFileInputFiles", { files: [directory], nodeId });
}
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
async function scannerRecovers(from, to) {
  // Once initialized, a single-frame Wasm trap or exception must skip the
  // frame and recreate the reader instead of aborting with "unavailable".
  await to.evaluate(`
    document.querySelector("details").open = false;
    const instantiate = WebAssembly.instantiate;
    window.readerInstantiations = 0;
    window.afterTrap = null;
    window.restoreRecoveryReader = () => { WebAssembly.instantiate = instantiate; };
    WebAssembly.instantiate = async (...args) => {
      const count = ++window.readerInstantiations;
      if (count === 2) {
        window.afterTrap = [
          window.testTrack?.readyState,
          document.querySelector("details")?.open,
          document.querySelector(".notice")?.textContent,
        ];
      }
      const result = await instantiate.apply(WebAssembly, args);
      if (count === 1) {
        const { memory, frame, _initialize } = result.instance.exports;
        return {
          ...result,
          instance: {
            exports: {
              memory, frame, _initialize,
              scan() { throw new Error("Simulated frame trap"); },
            },
          },
        };
      }
      return result;
    };
  `);
  try {
    await scan(from, to);
    assert.deepEqual(await to.evaluate(`return [
      window.readerInstantiations,
      window.afterTrap,
      document.querySelector(".notice")?.textContent,
    ]`), [2, ["live", false, ""], ""]);
  } finally {
    await to.evaluate("window.restoreRecoveryReader?.()");
  }
}
async function enterCode(page, text) {
  await page.evaluate(`
    const field = document.querySelector(".received textarea");
    field.value = ${JSON.stringify(text)};
    field.dispatchEvent(new Event("input", { bubbles: true }));`);
  await click(page, ".apply");
}
async function checkChrome(page) {
  const key = key => page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code: key });
  await wait(page, 'document.querySelector(".vit-bar [data-act=settings]")');
  await click(page, ".vit-bar [data-act=settings]");
  await wait(page, 'document.querySelector(".vit-settings[open] [data-set=speed] [role=slider]")');
  const before = await page.evaluate("return vit.label()");
  for (const theme of ["light", "dark"]) {
    await click(page, `[data-set=theme] [data-value=${theme}]`);
    await wait(page, `document.documentElement.dataset.theme === "${theme}"`);
    await key("Tab");
    const style = await page.evaluate(`
      const read = selector => getComputedStyle(document.querySelector(selector));
      const chosen = document.querySelector('[data-set=theme] [aria-pressed=true]');
      chosen.focus();
      for (const animation of document.getAnimations()) {
        if (animation instanceof CSSTransition) animation.finish();
      }
      return [chosen.dataset.value, read(".vit-thumb.is-here .vit-stand").borderTopColor,
        getComputedStyle(chosen).backgroundColor, getComputedStyle(chosen).boxShadow,
        read("[data-set=theme] [aria-pressed=false]").borderTopColor,
        read(".vit-dl").color, read(".vit-bar").color];`);
    await shot(page, "settings-" + theme);
    assert.equal(style[0], theme);
    assert.match(style[1], /^oklch\([\d.]+ 0 0\)/);
    assert.equal(style[2], style[1]);
    assert.match(style[4], /^oklch\([\d.]+ 0 0( \/ [\d.]+)?\)/, "visible neutral outline");
    assert.equal(style[5], style[6], "the PDF link inherits the toolbar color");
    assert.match(style[3], /okl(?:ch|ab)\([\d.]+ 0 0 \/ 0.5\) 0px 0px 0px 3px/);
  }
  await page.evaluate('document.querySelector("[data-set=speed] [role=slider]").focus()');
  await key("ArrowRight");
  await wait(page, "vit.speed === 1.05");
  assert.equal(await page.evaluate("return vit.label()"), before);
  await click(page, "[data-act=reset]");
  await wait(page, "vit.speed === 1");
  await page.evaluate('document.querySelector(".vit-settings").close()');
  await page.evaluate('document.dispatchEvent(new KeyboardEvent("keydown", {key:"?"}))');
  await wait(page, 'document.querySelector(".vit-help").open');
  await shot(page, "help");
  await page.evaluate('document.querySelector(".vit-help").close()');
  console.log("Neutral focus rings, light/dark themes and keyboard slider controls passed.");
}
async function paste(from, to) {
  await wait(from, "document.querySelector('.sent pre')?.textContent.length > 0");
  const code = await from.evaluate(`
    document.querySelector(".vit-pair details").open = true;
    const pre = document.querySelector(".sent pre");
    const root = pre.closest("[data-slot=code-block]");
    const label = document.querySelector("label[for=vit-sent]");
    const style = getComputedStyle(pre);
    pre.scrollLeft = 80;
    const scrollLeft = pre.scrollLeft;
    pre.scrollTop = 20;
    const scrollTop = pre.scrollTop;
    pre.scrollTop = 0;
    return {
      text: pre.textContent,
      titleInside: root.contains(label),
      overflowX: style.overflowX, overflowY: style.overflowY,
      sw: pre.scrollWidth, cw: pre.clientWidth, sh: pre.scrollHeight, ch: pre.clientHeight,
      scrollLeft, scrollTop,
    };
  `);
  assert.equal(code.titleInside, false, "My code title must sit outside the code block");
  assert.equal(code.overflowX, "hidden", "My code must not allow horizontal scrolling");
  assert.equal(code.overflowY, "auto", "My code must scroll vertically");
  assert.ok(code.sw <= code.cw && code.scrollLeft === 0, "My code must not overflow horizontally: " + JSON.stringify(code));
  assert.ok(code.sh > code.ch && code.scrollTop > 0, "My code must scroll vertically: " + JSON.stringify(code));
  await enterCode(to, code.text);
}
async function touchSlide(page, target, dx, dy) {
  await page.evaluate(`
    const target = document.querySelector(${JSON.stringify(target)}) || document.body;
    const box = target.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    const touch = (clientX, clientY) => new Touch({ identifier: 500, target, clientX, clientY });
    const fire = (type, clientX, clientY) => {
      const item = touch(clientX, clientY);
      target.dispatchEvent(new TouchEvent(type, {
        bubbles: true, cancelable: true,
        touches: type === "touchend" ? [] : [item], changedTouches: [item],
      }));
    };
    fire("touchstart", x, y);
    fire("touchend", x + ${dx}, y + ${dy});
  `);
}
const swipe = (page, direction, target = "body") =>
  touchSlide(page, target, direction === "left" ? -120 : 120, 0);
async function tap(page, target = "body") {
  await page.evaluate(`
    const target = document.querySelector(${JSON.stringify(target)}) || document.body;
    const box = target.getBoundingClientRect();
    const item = new Touch({ identifier: 501, target,
      clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 });
    for (const type of ["touchstart", "touchend"]) {
      target.dispatchEvent(new TouchEvent(type, {
        bubbles: true, cancelable: true,
        touches: type === "touchstart" ? [item] : [], changedTouches: [item],
      }));
    }
  `);
}

async function checkCameraSelect(mac) {
  // Desktop pairing must skip virtual cameras (e.g. OBS) by default, let the
  // presenter switch cameras live, remember the choice, and recover on first
  // permission grant if the OS initially hands over a virtual camera.
  const result = await mac.evaluate(`
    const origGet = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const origEnum = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices);
    const devices = [
      { kind: "videoinput", deviceId: "obs-1", label: "OBS Virtual Camera" },
      { kind: "videoinput", deviceId: "cam-2", label: "FaceTime HD Camera" },
      { kind: "videoinput", deviceId: "usb-3", label: "Logitech Brio" },
    ];
    let hideLabels = false;
    const requested = [], tracks = [];
    const makeStream = id => {
      const c = document.createElement("canvas");
      c.width = c.height = 64;
      c.getContext("2d").fillRect(0, 0, 64, 64);
      const stream = c.captureStream(2);
      const track = stream.getVideoTracks()[0];
      const info = devices.find(d => d.deviceId === id) ?? devices[0];
      Object.defineProperty(track, "label", { value: info.label });
      track.getSettings = () => ({ deviceId: info.deviceId });
      tracks.push({ id: info.deviceId, track });
      return stream;
    };
    navigator.mediaDevices.enumerateDevices = async () =>
      devices.map(d => hideLabels ? { ...d, label: "" } : d);
    navigator.mediaDevices.getUserMedia = async constraints => {
      const id = constraints?.video?.deviceId?.exact ?? "";
      requested.push(id);
      if (hideLabels) hideLabels = false;
      return makeStream(id || "obs-1");
    };
    const poll = async fn => {
      for (let i = 0; i < 60; i++) {
        if (fn()) return;
        await new Promise(r => setTimeout(r, 30));
      }
      throw new Error("camera check timed out");
    };
    try {
      localStorage.removeItem("vit-remote-camera");
      document.querySelector(".vit-pair .scan").click();
      await poll(() => document.querySelector(".vit-pair .camera-select select")?.value === "cam-2");
      const firstSelect = document.querySelector(".vit-pair .camera-select select");
      const initialOptions = [...firstSelect.options].map(o => [o.value, o.textContent]);
      const firstTrack = tracks.at(-1).track;

      firstSelect.value = "usb-3";
      firstSelect.dispatchEvent(new Event("change", { bubbles: true }));
      await poll(() => document.querySelector(".vit-pair .camera-select select")?.value === "usb-3");
      const firstStopped = firstTrack.readyState;
      const saved = localStorage.getItem("vit-remote-camera");

      // Stop and reopen: saved choice should be reused.
      document.querySelector(".vit-pair .scan").click();
      await poll(() => !document.querySelector(".vit-pair .camera-select"));
      document.querySelector(".vit-pair .scan").click();
      await poll(() => document.querySelector(".vit-pair .camera-select select")?.value === "usb-3");
      document.querySelector(".vit-pair .scan").click();
      await poll(() => !document.querySelector(".vit-pair .camera-select"));

      // First-time permission grant where labels are blank beforehand and OS hands over OBS.
      localStorage.removeItem("vit-remote-camera");
      hideLabels = true;
      const beforeFirstGrant = requested.length;
      document.querySelector(".vit-pair .scan").click();
      await poll(() => document.querySelector(".vit-pair .camera-select select")?.value === "cam-2");
      const firstGrantCalls = requested.slice(beforeFirstGrant);
      const obsTrackStopped = tracks.find(t => t.id === "obs-1")?.track.readyState;
      document.querySelector(".vit-pair .scan").click();
      await poll(() => !document.querySelector(".vit-pair .camera-select"));
      return { requested, initialOptions, firstStopped, saved, firstGrantCalls, obsTrackStopped };
    } finally {
      localStorage.removeItem("vit-remote-camera");
      navigator.mediaDevices.getUserMedia = origGet;
      navigator.mediaDevices.enumerateDevices = origEnum;
    }
  `);
  assert.deepEqual(result.requested.slice(0, 3), ["cam-2", "usb-3", "usb-3"]);
  assert.deepEqual(result.initialOptions, [
    ["obs-1", "OBS Virtual Camera"],
    ["cam-2", "FaceTime HD Camera"],
    ["usb-3", "Logitech Brio"],
  ]);
  assert.equal(result.firstStopped, "ended");
  assert.equal(result.saved, "usb-3");
  assert.deepEqual(result.firstGrantCalls, ["", "cam-2"]);
  assert.equal(result.obsTrackStopped, "ended");
  console.log("Camera picker skips virtual cameras, switches live and remembers selection.");
}

export { monitor, requests, wait, click, chooseFolder, shot, speakerShot, scan, scannerFallback, scannerRecovers, checkCameraSelect, enterCode, checkChrome, paste, touchSlide, swipe, tap };
