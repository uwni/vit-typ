import { createAim } from "./aim.js";

const DENIED_KEY = "vit-remote-motion-denied";

// Start both requests in the same gesture. Rotation rates are optional.
// A browser can reject the gesture without showing a prompt.
async function permission(sensor) {
  if (!sensor) return false;
  if (!sensor.requestPermission) return true;
  try { return await sensor.requestPermission() === "granted"; } catch { return null; }
}

// The second touchstart on a phone and the Tilt switch on a tablet share
// one permission attempt. Only the retry link can ask again.
export function tilt(view, move, release, notice, onGrant) {
  const orientation = view.DeviceOrientationEvent, motion = view.DeviceMotionEvent;
  const supported = !!orientation && !!view.isSecureContext;
  let granted = supported && !orientation.requestPermission && !motion?.requestPermission;
  let useRate = supported && !!motion && !motion.requestPermission;
  let enabled = false, held = false, aim, timeout, request = 0, holdRequest = 0, pending = null, retryLink = null;
  let attempted = false;
  try { attempted = view.localStorage?.getItem(DENIED_KEY) === "1"; } catch { }

  function rotate(event) {
    aim.motion(event.rotationRate, event.timeStamp);
  }
  function sample(event) {
    if (!held) return;
    const angle = view.screen.orientation?.angle ?? view.orientation ?? 0;
    const point = aim.point(event, angle, event.timeStamp);
    if (!point) return;
    clearTimeout(timeout);
    move(point.x, point.y, event.timeStamp);
  }
  function detach() {
    held = false;
    aim = null;
    clearTimeout(timeout);
    view.removeEventListener("deviceorientation", sample);
    view.removeEventListener("devicemotion", rotate);
  }
  function stop() {
    holdRequest++;
    if (!held) return;
    detach();
    release();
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
  function showRetry() {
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
      requestAccess(true);
    });
    notice.replaceChildren("Allow motion access for this site in your browser settings, or ", retryLink, ".");
  }
  function requestAccess(retry = false) {
    if (granted) return Promise.resolve(true);
    if (!supported) return Promise.resolve(false);
    if (pending) return pending;
    if (attempted && !retry) {
      showRetry();
      return Promise.resolve(false);
    }
    attempted = true;
    pending = Promise.all([permission(orientation), permission(motion)])
      .then(([pose, rate]) => {
        granted = pose === true;
        // Remember an explicit refusal across visits. A blocked gesture
        // only suppresses automatic requests for this controller.
        try {
          if (granted) view.localStorage?.removeItem(DENIED_KEY);
          else if (pose === false) view.localStorage?.setItem(DENIED_KEY, "1");
        } catch { }
        if (granted) {
          useRate = rate === true;
          notice.textContent = "";
          if (!held && !enabled) onGrant?.();
        } else {
          showRetry();
        }
        return granted;
      })
      .finally(() => { pending = null; });
    return pending;
  }
  const showUnsupported = () => {
    notice.textContent = view.isSecureContext
      ? "Motion sensors unavailable in this browser."
      : "Motion access requires HTTPS.";
    return false;
  };
  async function begin() {
    if (!supported) return showUnsupported();
    const current = ++holdRequest;
    if (held) {
      detach();
      release();
    }
    if (!granted) {
      await requestAccess();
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
    if (!supported) return showUnsupported();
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
    get granted() { return granted; },
    get enabled() { return enabled; },
  };
}
