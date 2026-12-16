import assert from "node:assert/strict";
import { wait, click, tap } from "./browser.mjs";

// The controller detects the permission API when the peer connects.
export async function mockMotionPermission(phone) {
  await phone.evaluate(`window.motionRequests = 0;
    window.motionAccess = "denied";
    DeviceOrientationEvent.requestPermission = async () => {
      window.motionRequests++;
      return window.motionAccess;
    };
    window.testTouch = (type, x = 120, y = 110, id = 77) => {
      const target = document.querySelector(".vit-presenter") || document.body;
      const touch = new Touch({ identifier: id, target, clientX: x, clientY: y });
      target.dispatchEvent(new TouchEvent(type, {
        bubbles: true, cancelable: true,
        touches: type === "touchend" || type === "touchcancel" ? [] : [touch], changedTouches: [touch],
      }));
    };`);
}

export async function checkTapPermission(mac, phone) {
  const startHold = () => phone.evaluate(`
    testTouch("touchstart");
    testTouch("touchend");
    document.querySelector(".vit-presenter").click();
    const single = motionRequests;
    testTouch("touchstart");
    return [single, motionRequests];`);
  assert.deepEqual(await startHold(), [0, 1], "ask on the second touchstart, before lift");
  await wait(phone, 'document.querySelector("#motion-hint a")');
  await phone.evaluate('testTouch("touchend"); document.querySelector(".vit-presenter").click()');
  assert.deepEqual(await startHold(), [1, 1], "lifting, clicking and holding again must respect denial");
  await phone.evaluate('testTouch("touchcancel")');
  assert.equal(await phone.evaluate('return motionRequests'), 1);
  assert.equal(await phone.evaluate('return document.querySelector("#dot").hidden'), true);
  assert.match(await phone.evaluate('return document.querySelector("#motion-hint").textContent'), /Allow motion access/);
  assert.equal(await phone.evaluate('return document.querySelector("#motion-hint a").getAttribute("href")'), "#");
  // Tapping and clicking the retry link while still denied re-requests access without changing the URL hash.
  await tap(phone, "#motion-hint a");
  await click(phone, "#motion-hint a");
  assert.equal(await phone.evaluate("return window.motionRequests"), 2, "only the link can retry");
  assert.equal(await phone.evaluate('return location.hash'), "");
  assert.ok(await phone.evaluate('return !!document.querySelector("#motion-hint a")'));
  // Clicking the retry link once allowed grants access and clears the link.
  await phone.evaluate('window.motionAccess = "granted"');
  await tap(phone, "#motion-hint a");
  await click(phone, "#motion-hint a");
  await wait(phone, 'document.querySelector("#motion-hint").textContent.includes("Double-tap and hold") && !document.querySelector("#motion-hint a")');
  assert.equal(await phone.evaluate("return window.motionRequests"), 3);
  assert.equal(await phone.evaluate('return location.hash'), "");
  assert.equal(await mac.evaluate('return document.querySelector(".vit-laser").classList.contains("is-on")'), false);
}

export async function checkMotion(mac, phone) {
  assert.equal(await phone.evaluate('return getComputedStyle(document.querySelector("#aim")).display'), "none");
  // Observe what actually leaves the phone during one double-tap-hold.
  const afterFirstTap = await phone.evaluate(`
    const send = RTCDataChannel.prototype.send;
    const packets = [];
    RTCDataChannel.prototype.send = function (data) {
      const message = JSON.parse(new TextDecoder().decode(data.subarray(1)));
      if (message.type !== "ping") packets.push({ message, ordered: this.ordered, maxRetransmits: this.maxRetransmits, label: this.label });
      return send.call(this, data);
    };
    window.finishAim = () => { RTCDataChannel.prototype.send = send; return packets; };
    testTouch("touchstart", 120, 110);
    testTouch("touchend", 120, 110);
    await new Promise(resolve => setTimeout(resolve, 80));
    const beforeClick = { packets: packets.length, dotHidden: document.querySelector("#dot").hidden };
    // The first tap's click must not start the laser.
    document.querySelector(".vit-presenter").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await new Promise(resolve => setTimeout(resolve, 20));
    const afterClick = { packets: packets.length, dotHidden: document.querySelector("#dot").hidden };
    testTouch("touchstart", 120, 110);
    testTouch("touchmove", 320, 320);
    await new Promise(resolve => setTimeout(resolve, 20));
    return { beforeClick, afterClick };
  `);
  assert.deepEqual(afterFirstTap.beforeClick, { packets: 0, dotHidden: true });
  assert.deepEqual(afterFirstTap.afterClick, { packets: 0, dotHidden: true });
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
  await phone.evaluate('testTouch("touchend", 120, 110)');
  assert.equal(await phone.evaluate("return window.motionRequests"), 3, "a granted hold does not prompt again");
  await wait(mac, '!document.querySelector(".vit-laser").classList.contains("is-on")');
  const packets = await phone.evaluate("return finishAim()");
  const messages = packets.map(p => p.message);
  assert.deepEqual(messages.map(m => m.type), ["point", "point", "release"]);
  for (const entry of packets.slice(0, 2)) {
    assert.deepEqual(Object.keys(entry.message).sort(), ["label", "s", "t", "type", "x", "y"]);
    assert.equal(entry.ordered, false, "pointer updates use the unordered channel");
    assert.equal(entry.maxRetransmits, 0, "pointer updates disable retransmits");
  }
  assert.equal(packets[2].ordered, true, "release stays on the reliable ordered channel");
  assert.equal(messages[0].t, 0);
  assert.equal(messages[1].t, 50);
  assert.ok(messages[1].s > messages[0].s && messages[2].s === messages[1].s);
  assert.ok(Math.abs(messages[1].x * 100 - left) < .01);
  console.log("Double-tap-hold motion prediction sent sequenced positions on unreliable channel and release reliably.");
}
