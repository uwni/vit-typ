/* Two separate browser profiles. No signaling or HTTP server even for the
   initial load. Feed the actual QR pixels to the other browser as a camera. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { open } from "./cdp.mjs";
import { serve } from "./serve.mjs";
import { checkPen } from "./pen.mjs";
import { scratch, out, webDir, address, compile } from "./remote/package.mjs";
import { monitor, requests, wait, click, chooseFolder, shot, speakerShot, scan, scannerFallback, scannerRecovers, checkCameraSelect, enterCode, checkChrome, paste, touchSlide, swipe } from "./remote/browser.mjs";
import { checkMotion, checkTapPermission } from "./remote/motion.mjs";

const file = path => pathToFileURL(join(out, path)).href;
const mac = await open({ port: 9551, args: ["--disable-popup-blocking"] });
let phone, server;
try {
  phone = await open({ port: 9552 });
  await phone.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, mobile: true, deviceScaleFactor: 1 });
  await Promise.all([monitor(mac), monitor(phone)]);
  // Even a stale controller directory must not enable remote control.
  const noRemote = join(scratch, "on");
  await mac.goto(pathToFileURL(join(noRemote, "index.html")).href);
  await chooseFolder(mac, noRemote);
  await wait(mac, 'document.querySelector(".vit-deck[data-ready]")');
  await checkChrome(mac);
  assert.ok(await mac.evaluate(`
    const key = new KeyboardEvent("keydown", { key: "r", bubbles: true, cancelable: true });
    document.body.dispatchEvent(key);
    const keys = [...document.querySelectorAll(".vit-help kbd")].map(k => k.textContent);
    return !key.defaultPrevented && !vit.pair && !window.vitRemote && !document.querySelector(".vit-pair")
      && !!document.querySelector("[data-act=speaker]") && !document.querySelector("[data-act=remote]")
      && keys.includes("s") && !keys.includes("r");`));
  compile("examples/tutorial.typ", "slides");
  console.log("Compiled a fresh bundle with Typst alone.");
  await Promise.all([mac.goto(file("index.html")), phone.goto(pathToFileURL(join(webDir, "remote/index.html")).href)]);
  await wait(mac, 'document.querySelector(".vit-local input")');
  await shot(mac, "folder");
  await chooseFolder(mac, join(out, "frames"));
  await wait(mac, 'document.querySelector(".vit-local [role=status]")?.textContent.includes("Missing")');
  await chooseFolder(mac, out);
  await wait(mac, 'window.vit && document.querySelector("[data-act=remote]")');
  assert.ok(await mac.evaluate('return [...document.querySelectorAll(".vit-help kbd")].some(k => k.textContent === "r")'));
  assert.ok(await mac.evaluate('return !window.vitRemote && document.querySelector(".vit-dl")?.href.endsWith("index.pdf")'));
  await wait(phone, 'document.querySelector(".scan")');
  const pages = await mac.evaluate('await vitFrames.all(); return vit.pages');
  await mac.send("Input.dispatchKeyEvent", { type: "keyDown", key: "r" });
  await wait(mac, 'document.querySelector(".code:not([hidden])")');
  await shot(mac, "offer");
  await shot(phone, "ready");
  await scannerFallback(mac, phone);
  console.log("Local bundle and controller loaded. Reading offer…");
  await scannerRecovers(mac, phone);
  await wait(phone, 'document.querySelector(".code:not([hidden])")');
  await shot(phone, "reply");
  await scan(phone, mac);
  await wait(phone, 'document.querySelector("#position")?.textContent && !document.querySelector("#remote").hidden');
  await wait(phone, '[...document.images].every(img => img.naturalWidth > 0)');
  assert.equal(await phone.evaluate('return document.querySelector("#position").textContent'), "1 / " + pages);
  assert.match(await phone.evaluate('return document.querySelector("#notes").textContent'), /desk/);
  assert.deepEqual(await phone.evaluate(`return [
    document.querySelector("[data-slot=progress]")?.getAttribute("role"),
    document.querySelector("[data-slot=progress]")?.getAttribute("aria-valuenow"),
    document.querySelector("#pen").disabled, document.querySelector("#speed").value,
    getComputedStyle(document.querySelector("#prev")).display,
    getComputedStyle(document.querySelector("#next")).display,
    getComputedStyle(document.querySelector(".upcoming")).display,
    getComputedStyle(document.querySelector("#aim")).display,
  ]`), ["progressbar", "0", true, "1", "none", "none", "none", "none"]);
  const phoneLayout = await phone.evaluate(`return [
    document.querySelector("#mode").getBoundingClientRect().width / document.querySelector("footer").getBoundingClientRect().width,
    document.querySelector("#notes").getBoundingClientRect().width / document.querySelector("aside").getBoundingClientRect().width,
  ]`);
  assert.ok(phoneLayout[0] > .9 && phoneLayout[1] > .9, "phone layout fills the footer and notes: " + phoneLayout);
  await shot(phone, "paired");
  console.log("Paired through QR. Notes and both thumbnails arrived.");
  await click(phone, "#mode");
  await wait(mac, 'vit.mode === "present" && !vit.moving');
  await wait(phone, 'document.querySelector("#mode").textContent === "Desk" && document.querySelector("#current img").naturalWidth > 0');
  await touchSlide(phone, ".vit-presenter", 0, 120);
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.equal(await mac.evaluate('return vit.label()'), "1");
  await swipe(phone, "left", "#notes");
  await wait(mac, 'vit.label() === "2.1" && !vit.moving');
  await wait(phone, `document.querySelector("#position").textContent.startsWith("2.1 / ")`);
  await swipe(phone, "right", "#current");
  await wait(mac, 'vit.label() === "1" && !vit.moving');
  await wait(phone, `document.querySelector("#position").textContent.startsWith("1 / ")`);
  await checkTapPermission(mac, phone);
  await wait(phone, 'document.querySelector("#latency").textContent.includes("ms")');
  console.log("First idle WebRTC round trip:", await phone.evaluate('return document.querySelector("#latency").textContent'));
  await checkMotion(mac, phone);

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
  await phone.evaluate(`
    const speed = document.querySelector("#speed");
    speed.value = "1.25";
    speed.dispatchEvent(new Event("change", { bubbles: true }));`);
  await wait(mac, 'vit.speed === 1.25 && talk.document.querySelector("#speed").value === "1.25"');
  await mac.evaluate(`
    const speed = talk.document.querySelector("#speed");
    speed.value = "1";
    speed.dispatchEvent(new talk.Event("change", { bubbles: true }));`);
  await wait(phone, 'document.querySelector("#speed").value === "1"');
  await checkPen(mac, phone, wait);
  await mac.evaluate('window.sampleTimes = []');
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
    const delay = sent.map(([x, time]) => samples.get(x) - time).sort((a, b) => a - b);
    console.log(phase, "300 pen samples before lift, event to stage SVG in ms (median, p95, max):", [delay[150], delay[285], delay[299]].map(x => x.toFixed(2)));
    // A browser can batch samples in one event or move again on lift.
    await phone.evaluate('stylus("pointermove", 302, [300, 301, 302]); stylus("pointerup", 303)');
    await wait(phone, '!document.querySelector("#ink g") && document.querySelectorAll("#ink polyline").length === 3');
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
  await wait(phone, 'document.querySelector("#pen").ariaPressed === "true"');
  const hit = await phone.evaluate('const r=document.querySelector("#current").getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}');
  for (const [type, x] of [["mousePressed", 56], ["mouseMoved", 96], ["mouseReleased", 96]]) {
    await phone.send("Input.dispatchMouseEvent", { type, x, y: hit.y + 70, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
  }
  await wait(phone, 'document.querySelectorAll("#ink polyline").length === 4');
  assert.ok(await mac.evaluate('return document.querySelector(".vit-strokes polyline:last-child").points.getItem(0).y > 750'));
  await click(phone, "#pen");
  // Keep the same settings dialog open across remote page turns.
  await mac.evaluate('talk.document.querySelector("[data-act=settings]").click()');
  const clearDisabled = () => mac.evaluate('return talk.document.querySelector(".vit-settings[open] [data-act=clear-strokes]").disabled');
  assert.equal(await clearDisabled(), false);
  await swipe(phone, "left");
  await wait(mac, 'vit.label() === "2.1" && !vit.moving');
  assert.equal(await clearDisabled(), true, "no strokes on the second page");
  await wait(phone, `document.querySelector("#position").textContent === "2.1 / ${pages}" && [...document.images].every(img => img.naturalWidth > 0)`);
  await shot(phone, "next");
  await phone.send("Emulation.setDeviceMetricsOverride", { width: 1024, height: 768, mobile: true, deviceScaleFactor: 1 });
  await wait(phone, 'document.querySelector("#prev").offsetWidth > 0 && document.querySelector("#next").offsetWidth > 0 && document.querySelector("#aim").offsetWidth > 0 && document.querySelector(".upcoming").offsetWidth > 0');
  await shot(phone, "tablet");
  await click(phone, "#prev");
  await wait(mac, 'vit.label() === "1" && !vit.moving');
  await wait(phone, 'document.querySelectorAll("#ink polyline").length === 4');
  assert.equal(await clearDisabled(), false, "returning to ink enables Clear again");
  await mac.evaluate('talk.document.querySelector("[data-act=clear-strokes]").click()');
  await wait(mac, '!document.querySelector(".vit-strokes polyline")');
  await wait(phone, '!document.querySelector("#ink polyline")');
  assert.equal(await clearDisabled(), true);
  await mac.evaluate('talk.close()');
  await mac.send("Page.bringToFront");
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
  await enterCode(phone, "vit1:answer:bad");
  await wait(phone, 'document.querySelector(".notice").textContent');
  await paste(mac, phone);
  await paste(phone, mac);
  await wait(phone, '!document.querySelector("#remote").hidden && document.querySelector("#position").textContent');
  await click(mac, "[data-act=remote]");
  await click(mac, ".disconnect");
  await wait(phone, 'document.querySelector("#remote").hidden');
  assert.deepEqual(requests, []);
  console.log("Re-pair by hand, disconnect either way. Zero HTTP or WebSocket requests.");

  await mac.evaluate(`const remote = document.querySelector("[data-act=remote]");
    remote.click();
    // Reopen before the old dialog's queued close event fires.
    document.querySelector(".vit-pair .dismiss").click();
    remote.click();`);
  await wait(mac, 'document.querySelector(".vit-pair").open && document.querySelector(".code:not([hidden])")');
  await checkCameraSelect(mac);
  await click(mac, ".vit-pair .dismiss");
  assert.deepEqual(requests, []);
  console.log("Reopening the pairing dialog handles the queued close event.");

  // A hosted bundle uses the same entry point, and downloads the QR code
  // library on first use only. The handout link must remain intact.
  server = await serve(out);
  await mac.goto(server.url());
  await wait(mac, 'window.vit && document.querySelector(".vit-dl")');
  const appURL = server.url("remote.js");
  assert.ok(!requests.some(url => url.split("?")[0] === appURL));
  await click(mac, "[data-act=remote]");
  await wait(mac, 'document.querySelector(".vit-pair")?.open && document.querySelector(".code:not([hidden])")');
  assert.equal(requests.filter(url => url.startsWith(appURL + "?v=") && /^v=[a-f\d]{12}$/.test(url.split("?")[1])).length, 1);
  await server.close();
  server = null;
  console.log("Local and hosted Typst bundles both support pairing.");

  // Separate install test. Serve /remote/ PWA from dist/web/remote, then remove that origin.
  server = await serve(join(webDir, "remote"));
  const url = server.url();
  await phone.goto(url);
  await wait(phone, 'document.querySelector("#offline").textContent.includes("Ready offline") && navigator.serviceWorker.controller');
  await server.close();
  server = null;
  await phone.goto("about:blank");
  await phone.goto(url);
  await wait(phone, 'document.querySelector(".scan") && document.querySelector("#offline").textContent.includes("Ready offline")');
  console.log("Controller reopened from its offline cache.");

  // A file: deck can point to a trusted copy of the app. A preinstalled
  // controller reads the URL directly from the QR without following it.
  const local = join(scratch, "linked");
  await mac.goto(pathToFileURL(join(local, "index.html")).href);
  await chooseFolder(mac, local);
  await wait(mac, 'window.vit && document.querySelector("[data-act=remote]")');
  await click(mac, "[data-act=remote]");
  await wait(mac, 'document.querySelector(".code:not([hidden])")');
  await shot(mac, "invitation");
  await scan(mac, phone);
  await scan(phone, mac);
  await wait(phone, 'document.querySelector("#position")?.textContent === "1 / 2"');
  await click(phone, "#end");
  await wait(mac, 'document.querySelector("[data-act=remote]").ariaPressed === "false"');

  // Simulate opening the system camera's URL with the offline copy above.
  // Only the origin/path differs from the link on the Mac.
  await click(mac, "[data-act=remote]");
  await wait(mac, 'document.querySelector(".code:not([hidden])")');
  const invitation = new URL(await mac.evaluate('return document.querySelector(".sent pre").textContent'));
  assert.equal(invitation.href.split("#")[0], address);
  assert.match(invitation.hash, /^#vit1:offer:[a-f\d]{16}:[\w-]+$/);
  await phone.goto("about:blank");
  await phone.goto(url + invitation.hash);
  await wait(phone, 'document.querySelector(".code:not([hidden])")');
  assert.ok(await phone.evaluate('return !location.hash && !document.querySelector("video").srcObject'));
  await scan(phone, mac);
  await wait(phone, 'document.querySelector("#position")?.textContent === "1 / 2"');
  await click(phone, "#next");
  await wait(mac, 'vit.label() === "2"');
  assert.ok(requests.every(url => !url.startsWith(address) && !url.includes("vit1:")));
  console.log("Combined QR accepted in-app and on launch. No second phone scan or network signaling.");
  assert.deepEqual(mac.errors.concat(phone.errors), []);
} finally {
  if (mac.errors.length || phone?.errors.length) console.error(mac.errors, phone?.errors);
  mac.close();
  phone?.close();
  await server?.close();
}
