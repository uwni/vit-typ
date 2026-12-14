import assert from "node:assert/strict";
import { wait } from "./browser.mjs";

export async function checkMotion(mac, phone) {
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
}
