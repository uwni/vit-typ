import { createAim } from "./aim.js";

// Start both requests inside the click gesture. Rotation rates are optional.
async function permission(sensor) {
  if (!sensor) return false;
  if (!sensor.requestPermission) return true;
  try { return await sensor.requestPermission() === "granted"; } catch { return false; }
}

// The toggle arms tilt aiming; a press on the preview supplies the hold.
export function tilt(view, move, release, notice) {
  const orientation = view.DeviceOrientationEvent, motion = view.DeviceMotionEvent;
  const supported = !!orientation && !!view.isSecureContext;
  let granted = supported && !orientation.requestPermission && !motion?.requestPermission;
  let useRate = supported && !!motion && !motion.requestPermission;
  let enabled = false, held = false, aim, timeout, request = 0;

  function rotate(event) {
    aim.motion(event.rotationRate, event.timeStamp);
  }
  function sample(event) {
    if (!held) return;
    const angle = view.screen.orientation?.angle ?? view.orientation ?? 0;
    const point = aim.point(event, angle, event.timeStamp);
    if (!point) return;
    clearTimeout(timeout);
    move(point.x, point.y);
  }
  function stop() {
    if (!held) return;
    held = false;
    aim = null;
    clearTimeout(timeout);
    view.removeEventListener("deviceorientation", sample);
    view.removeEventListener("devicemotion", rotate);
    release();
  }
  async function setEnabled(on) {
    if (!on) {
      request++;
      enabled = false;
      stop();
      notice.textContent = "";
      return true;
    }
    if (enabled) return true;
    if (!supported) return false;
    const current = ++request;
    if (!granted) {
      [granted, useRate] = await Promise.all([permission(orientation), permission(motion)]);
      if (current !== request) return false;
    }
    if (!granted) {
      notice.textContent = "Motion access unavailable. Drag on the slide to point.";
      return false;
    }
    enabled = true;
    notice.textContent = "Hold on the slide and tilt your phone to aim.";
    return true;
  }
  function press() {
    if (!enabled || held) return false;
    held = true;
    notice.textContent = "";
    aim = createAim();
    if (useRate) view.addEventListener("devicemotion", rotate);
    view.addEventListener("deviceorientation", sample);
    timeout = setTimeout(() => {
      notice.textContent = "Keep the device nearly flat, or touch and drag on the slide to point.";
    }, 1500);
    return true;
  }
  return { supported, press, stop, setEnabled, get enabled() { return enabled; } };
}
