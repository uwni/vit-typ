// Aim with the top edge of the screen. Project it onto the horizontal plane
// for heading and use its elevation for pitch. No compass or absolute north
// needed: the first sample of each press is the new centre.
export function tilt(view, button, move, release, notice) {
  const sensor = view.DeviceOrientationEvent;
  if (!sensor || !view.isSecureContext) {
    button.hidden = true;
    return () => {};
  }
  const rad = Math.PI / 180;
  const clamp = x => Math.max(0, Math.min(1, x));
  let granted = !sensor.requestPermission;
  let held, origin, timeout, x, y, previous;
  const label = () => { button.textContent = granted ? "Hold to aim" : "Enable tilt"; };
  label();
  function sample(event) {
    const { alpha, beta, gamma } = event;
    if (![alpha, beta, gamma].every(Number.isFinite)) return;
    const angle = (view.screen.orientation?.angle ?? view.orientation ?? 0) * rad;
    const b = beta * rad, g = gamma * rad;
    const sx = Math.sin(angle), sy = Math.cos(angle);
    const east = sx * Math.cos(g);
    const north = sx * Math.sin(b) * Math.sin(g) + sy * Math.cos(b);
    const up = -sx * Math.cos(b) * Math.sin(g) + sy * Math.sin(b);
    if (Math.hypot(east, north) < .15) return;
    clearTimeout(timeout);
    const heading = Math.atan2(east, north) - alpha * rad;
    const pitch = Math.atan2(up, Math.hypot(east, north));
    origin ??= { heading, pitch };
    const delta = heading - origin.heading;
    const now = view.performance.now();
    const k = 1 - Math.exp(-(now - previous) / 24);
    previous = now;
    x += k * (clamp(.5 + Math.atan2(Math.sin(delta), Math.cos(delta)) / (48 * rad)) - x);
    y += k * (clamp(.5 - (pitch - origin.pitch) / (30 * rad)) - y);
    move(x, y);
  }
  function stop() {
    if (held == null) return;
    held = null;
    clearTimeout(timeout);
    view.removeEventListener("deviceorientation", sample);
    button.setAttribute("aria-pressed", "false");
    release();
  }
  button.onclick = async () => {
    if (granted) return;
    try { granted = await sensor.requestPermission() === "granted"; } catch { granted = false; }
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
    origin = null;
    x = y = .5;
    previous = view.performance.now();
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
