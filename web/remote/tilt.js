import { createAim } from "./aim.js";

// Start both requests inside the user's click gesture. Rotation rates are
// optional. A rejected request (no gesture) is not a permission denial.
async function permission(sensor) {
  if (!sensor) return false;
  if (!sensor.requestPermission) return true;
  try { return await sensor.requestPermission() === "granted"; } catch { return null; }
}

// A tap's click (phone) or the toggle (tablet) requests access; holding
// supplies the press.
export function tilt(view, move, release, notice, onGrant) {
  const orientation = view.DeviceOrientationEvent, motion = view.DeviceMotionEvent;
  const supported = !!orientation && !!view.isSecureContext;
  let granted = supported && !orientation.requestPermission && !motion?.requestPermission;
  let useRate = supported && !!motion && !motion.requestPermission;
  let enabled = false, held = false, aim, timeout, request = 0, holdRequest = 0, pending = null, retryLink = null;

  function rotate(event) {
    aim.motion(event.rotationRate, event.timeStamp);
  }
  function sample(event) {
    if (!held) return;
    const angle = view.screen.orientation?.angle ?? view.orientation ?? 0;
    const point = aim.point(event, angle, event.timeStamp);
    if (!point) return;
    clearTimeout(timeout);
    move(point.x, point.y, { time: event.timeStamp, ...aim.meta });
  }
  function detach() {
    const summary = aim?.stats ?? null;
    held = false;
    aim = null;
    clearTimeout(timeout);
    view.removeEventListener("deviceorientation", sample);
    view.removeEventListener("devicemotion", rotate);
    return summary;
  }
  function stop() {
    holdRequest++;
    if (!held) return;
    const summary = detach();
    release(summary);
  }
  function start() {
    held = true;
    notice.textContent = "";
    aim = createAim();
    if (useRate) view.addEventListener("devicemotion", rotate);
    view.addEventListener("deviceorientation", sample);
    timeout = setTimeout(() => {
      notice.textContent = "Keep the device nearly flat.";
    }, 1500);
    return true;
  }
  function showDenied() {
    if (!notice?.ownerDocument || !notice.replaceChildren) {
      notice.textContent = "Allow motion access for this site in your browser settings.";
      return;
    }
    if (retryLink?.isConnected && notice.contains?.(retryLink)) return;
    retryLink = notice.ownerDocument.createElement("a");
    retryLink.href = "#";
    retryLink.textContent = "request access again";
    retryLink.addEventListener("click", event => {
      event.preventDefault();
      requestAccess().then(ok => {
        if (ok && !held && !enabled) onGrant?.();
      });
    });
    notice.replaceChildren("Allow motion access for this site in your browser settings, or ", retryLink, ".");
  }
  function requestAccess() {
    if (granted) return Promise.resolve(true);
    if (!supported) return Promise.resolve(false);
    pending ??= Promise.all([permission(orientation), permission(motion)])
      .then(([pose, rate]) => {
        granted = pose === true;
        if (granted) {
          useRate = rate === true;
          notice.textContent = "";
        } else if (pose === false) {
          showDenied();
        }
        return granted;
      })
      .finally(() => { pending = null; });
    return pending;
  }
  async function begin() {
    if (!supported) {
      notice.textContent = view.isSecureContext
        ? "Motion sensors unavailable in this browser."
        : "Motion access requires HTTPS.";
      return false;
    }
    const current = ++holdRequest;
    if (held) {
      const summary = detach();
      release(summary);
    }
    if (!granted) {
      if (!pending) return false;
      await pending;
      if (current !== holdRequest || !granted) return false;
    }
    return start();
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
    if (!supported) {
      notice.textContent = view.isSecureContext
        ? "Motion sensors unavailable in this browser."
        : "Motion access requires HTTPS.";
      return false;
    }
    const current = ++request;
    if (!granted) {
      await requestAccess();
      if (current !== request) return false;
    }
    if (!granted) return false;
    enabled = true;
    notice.textContent = "Hold on the slide and tilt your phone to aim.";
    return true;
  }
  function press() {
    if (!enabled || held) return false;
    return start();
  }
  return {
    supported, press, begin, stop, setEnabled,
    request: requestAccess,
    get granted() { return granted; },
    get enabled() { return enabled; },
  };
}
