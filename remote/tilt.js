import { createAim } from "./aim.js";

// Start both requests inside the click gesture. Rotation rates are optional.
async function permission(sensor) {
  if (!sensor) return false;
  if (!sensor.requestPermission) return true;
  try { return await sensor.requestPermission() === "granted"; } catch { return false; }
}

export function tilt(view, button, move, release, notice) {
  const orientation = view.DeviceOrientationEvent, motion = view.DeviceMotionEvent;
  if (!orientation || !view.isSecureContext) {
    button.hidden = true;
    return () => {};
  }
  let granted = !orientation.requestPermission && !motion?.requestPermission;
  let useRate = !!motion && !motion.requestPermission;
  let held, aim, timeout;
  const label = () => { button.textContent = granted ? "Hold to aim" : "Enable tilt"; };
  label();
  function rotate(event) {
    aim.motion(event.rotationRate, event.timeStamp);
  }
  function sample(event) {
    const angle = view.screen.orientation?.angle ?? view.orientation ?? 0;
    const point = aim.point(event, angle, event.timeStamp);
    if (!point) return;
    clearTimeout(timeout);
    move(point.x, point.y);
  }
  function stop() {
    if (held == null) return;
    held = aim = null;
    clearTimeout(timeout);
    view.removeEventListener("deviceorientation", sample);
    view.removeEventListener("devicemotion", rotate);
    button.setAttribute("aria-pressed", "false");
    release();
  }
  button.onclick = async () => {
    if (granted) return;
    [granted, useRate] = await Promise.all([permission(orientation), permission(motion)]);
    notice.textContent = granted ? "Hold to aim with the top edge of your phone." : "Motion access unavailable. Drag on the slide to point.";
    label();
  };
  button.onpointerdown = event => {
    if (!granted || held != null || !event.isPrimary) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    held = event.pointerId;
    button.setAttribute("aria-pressed", "true");
    notice.textContent = "";
    aim = createAim();
    if (useRate) view.addEventListener("devicemotion", rotate);
    view.addEventListener("deviceorientation", sample);
    timeout = setTimeout(() => {
      notice.textContent = "Keep the device nearly flat or drag on the slide to point.";
      stop();
    }, 1500);
  };
  button.onlostpointercapture = button.onpointerup = button.onpointercancel = event => {
    if (held === event.pointerId) stop();
  };
  return stop;
}
