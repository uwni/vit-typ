// Repeatable motion traces. These measure cursor error at sample time,
// excluding the sensor, network and display delays of a real phone.
import assert from "node:assert/strict";
import { createAim } from "../web/remote/aim.js";
import { tilt } from "../web/remote/tilt.js";

const angles = (alpha, beta = 0, gamma = 0) => ({ alpha, beta, gamma });
const centre = { x: .5, y: .5 };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + " ≠ " + b);

function trace(hz, drive) {
  const aim = createAim(), fallback = createAim();
  const errors = { old: 0, adaptive: 0, predicted: 0 };
  let old = .5, n = 0;
  for (let i = 0; i <= hz; i++) {
    const t = i / hz, ms = t * 1000;
    const [degrees, speed, ideal] = drive(t);
    const reading = angles((362 - degrees) % 360);
    aim.motion(angles(0, 0, -speed), ms);
    const predicted = aim.point(reading, 0, ms).x;
    const adaptive = fallback.point(reading, 0, ms).x;
    old += (1 - Math.exp(-1000 / (24 * hz))) * (.5 + degrees / 48 - old);
    if (t <= .5) continue;
    n++;
    for (const [name, x] of Object.entries({ old, adaptive, predicted }))
      errors[name] += ((x - .5 - ideal / 48) * 1920) ** 2;
  }
  for (const key in errors) errors[key] = Math.sqrt(errors[key] / n);
  return errors;
}

for (const hz of [30, 60, 120]) {
  // Stationary target with a 10 Hz, ±0.1° hand tremor, then a constant pan.
  const w = 2 * Math.PI * 10;
  const jitter = trace(hz, t => [.1 * Math.sin(t * w), .1 * w * Math.cos(t * w), 0]);
  const pan = trace(hz, t => [20 * t, 20, 20 * t]);
  assert.ok(jitter.predicted < jitter.old / 2 && jitter.adaptive < jitter.old / 2);
  assert.ok(pan.adaptive < pan.old && pan.predicted < pan.adaptive / 2);
  console.log(hz + " Hz RMS error in px (24 ms filter, adaptive, adaptive + prediction):",
    ...[jitter, pan].map(entry => Object.values(entry).map(x => x.toFixed(2)).join(" / ")));
}

// Body axis mapping, screen rotation and grip roll. Angles and body rates
// use different conventions. Compare each predicted move to the same
// orientation trace with the motion API absent.
function turn(angle, start, end, rate, age = 0) {
  const aim = createAim();
  assert.deepEqual(aim.point(start, angle, 0), centre);
  aim.motion(rate, 50 - age);
  return aim.point(end, angle, 50);
}
const flat = angles(0), right = angles(359);
const base = turn(0, flat, right);
const fast = turn(0, flat, right, angles(0, 0, -20));
assert.ok(base.x > .5 && fast.x > base.x && fast.x <= .5 + 1 / 48);
near(fast.y, .5);
for (const angle of [90, 180, 270, -90]) near(turn(angle, flat, right, angles(0, 0, -20)).x, fast.x);
const raised = turn(0, flat, angles(0, 1), angles(20));
assert.ok(raised.y < turn(0, flat, angles(0, 1)).y);
near(raised.y, turn(90, flat, angles(0, 0, -1), angles(0, -20)).y);
near(raised.y, turn(-90, flat, angles(0, 0, 1), angles(0, 20)).y);
const roll = 30, r = roll * Math.PI / 180;
const rolled = turn(0, angles(0, 0, roll), angles(359, 0, roll), angles(20 * Math.sin(r), 0, -20 * Math.cos(r)));
near(rolled.x, fast.x);
near(rolled.y, fast.y);
for (const rate of [null, flat, angles(0, 0, 20), angles(0, 20), angles(null, 0, -20), angles(NaN, 0, -20)])
  assert.deepEqual(turn(0, flat, right, rate), base);
for (const age of [41, -1]) assert.deepEqual(turn(0, flat, right, angles(0, 0, -20), age), base);
const held = createAim();
assert.equal(held.point(angles(null), 0, 0), undefined);
assert.equal(held.point(angles(0, 90), 0, 0), undefined);
assert.deepEqual(held.point(flat, 0, 1), centre);
for (let i = 1; i <= 100; i++) {
  held.motion(angles(20, 45, -10), i * 10);
  assert.deepEqual(held.point(flat, 0, i * 10), centre, "rates alone must never move a stationary target");
}
assert.equal(held.point(right, 0, 999), undefined);
assert.deepEqual(held.point(angles(280, 30), 0, 1400), { x: 1, y: 0 });
assert.deepEqual(held.point(angles(280, 30), 90, 1410), centre);

for (const speed of [20, 48, 80, 120]) {
  const aim = createAim();
  let previous = .5;
  const target = .5 + speed * .1 / 48;
  for (let i = 0; i <= 20; i++) {
    const t = i / 60;
    aim.motion(angles(0, 0, i > 6 ? 0 : -speed), t * 1000);
    const { x } = aim.point(angles(180 - Math.min(t, .1) * speed), 0, t * 1000);
    assert.ok(x >= previous - 1e-8 && x <= target + 1e-8, "no recoil on stop");
    previous = x;
  }
  aim.motion(angles(0, 0, -speed), 350);
  assert.ok(aim.point(angles(180 - speed * .08), 0, 350).x < previous, "reverse with a stale forward rate");
}

// Exercise permissions without requiring an iPhone. Both calls must start
// when the toggle turns on, and denial of the optional rate leaves aim usable.
for (const access of ["granted", "denied", "unavailable", "error"]) {
  const listeners = new Map(), requests = [], points = [];
  const view = {
    isSecureContext: true, screen: {},
    DeviceOrientationEvent: { requestPermission() { requests.push("pose"); return Promise.resolve("granted"); } },
    DeviceMotionEvent: access === "unavailable" ? undefined : { requestPermission() {
      requests.push("motion");
      if (access === "error") throw new Error("motion unavailable");
      return Promise.resolve(access);
    } },
    addEventListener(name, callback) { listeners.set(name, callback); },
    removeEventListener(name) { listeners.delete(name); },
  };
  const notice = { textContent: "" };
  let lifts = 0;
  const tilting = tilt(view, (x, y) => points.push({ x, y }), () => lifts++, notice);
  assert.equal(tilting.supported, true);
  const request = tilting.setEnabled(true);
  assert.deepEqual(requests, access === "unavailable" ? ["pose"] : ["pose", "motion"]);
  assert.equal(await request, true);
  assert.equal(tilting.press(), true);
  assert.equal(listeners.has("devicemotion"), access === "granted");
  assert.equal(listeners.has("deviceorientation"), true);
  listeners.get("deviceorientation")({ ...flat, timeStamp: 0 });
  listeners.get("devicemotion")?.({ rotationRate: angles(0, 0, -20), timeStamp: 50 });
  listeners.get("deviceorientation")({ ...right, timeStamp: 50 });
  assert.deepEqual(points, [centre, access === "granted" ? fast : base]);
  tilting.stop();
  assert.equal(listeners.size, 0);
  assert.equal(lifts, 1);
  assert.equal(tilting.enabled, true);
  assert.equal(tilting.press(), true);
  listeners.get("deviceorientation")({ ...right, timeStamp: 60 });
  assert.deepEqual(points.at(-1), centre);
  assert.equal(await tilting.setEnabled(false), true);
  assert.equal(listeners.size, 0);
  assert.equal(tilting.enabled, false);
}
assert.equal(tilt({ isSecureContext: true }, () => {}, () => {}, {}).supported, false);
assert.equal(tilt({ isSecureContext: false, DeviceOrientationEvent: {} }, () => {}, () => {}, {}).supported, false);

// The second touch starts the request synchronously. A grant starts the
// same hold unless the presenter has already lifted their finger.
{
  const listeners = new Map(), requests = [], points = [];
  const view = {
    isSecureContext: true, screen: {},
    DeviceOrientationEvent: { requestPermission() { requests.push("pose"); return Promise.resolve("granted"); } },
    DeviceMotionEvent: { requestPermission() { requests.push("motion"); return Promise.resolve("granted"); } },
    addEventListener(name, callback) { listeners.set(name, callback); },
    removeEventListener(name) { listeners.delete(name); },
  };
  const notice = { textContent: "" };
  let lifts = 0;
  const tilting = tilt(view, (x, y) => points.push({ x, y }), () => lifts++, notice);
  const firstHold = tilting.begin();
  assert.deepEqual(requests, ["pose", "motion"]);
  assert.equal(await firstHold, true);
  assert.equal(tilting.granted, true);
  assert.equal(listeners.has("devicemotion"), true);
  listeners.get("deviceorientation")({ ...flat, timeStamp: 0 });
  listeners.get("devicemotion")({ rotationRate: angles(0, 0, -20), timeStamp: 50 });
  listeners.get("deviceorientation")({ ...right, timeStamp: 50 });
  assert.deepEqual(points, [centre, fast]);
  tilting.stop();
  assert.equal(listeners.size, 0);
  assert.equal(lifts, 1);
  assert.equal(await tilting.begin(), true);
  assert.deepEqual(requests, ["pose", "motion"], "an authorized hold should aim without asking again");
  tilting.stop();

  let allow, pendingCalls = 0;
  const blockedListeners = new Map();
  const blocked = tilt({
    isSecureContext: true, screen: {},
    DeviceOrientationEvent: { requestPermission: () => new Promise(resolve => { pendingCalls++; allow = resolve; }) },
    addEventListener(name, callback) { blockedListeners.set(name, callback); },
    removeEventListener(name) { blockedListeners.delete(name); },
  }, () => {}, () => { throw new Error("must not release"); }, { textContent: "" });
  const begun = blocked.begin();
  blocked.stop();
  const another = blocked.begin();
  assert.equal(pendingCalls, 1, "overlapping holds share one permission request");
  blocked.stop();
  allow("granted");
  assert.equal(await begun, false);
  assert.equal(await another, false);
  assert.equal(blocked.granted, true);
  assert.equal(blockedListeners.size, 0);

  for (const result of ["denied", "blocked"]) {
    let calls = 0;
    const deniedNotice = { textContent: "" };
    const denied = tilt({
      isSecureContext: true, screen: {},
      get localStorage() { throw new Error("storage unavailable"); },
      DeviceOrientationEvent: { async requestPermission() {
        calls++;
        if (result === "blocked") throw new Error("user gesture required");
        return result;
      } },
    }, () => {}, () => {}, deniedNotice);
    assert.equal(await denied.begin(), false);
    denied.stop();
    assert.equal(await denied.begin(), false);
    assert.equal(await denied.setEnabled(true), false);
    assert.equal(calls, 1, "only the link can retry after a " + result + " request");
    assert.match(deniedNotice.textContent, /Allow motion access/);
  }

  // A DOM notice exposes a retry link when permission is denied, and clicking
  // it synchronously starts a new request inside the click gesture.
  let retryResult = "denied", grants = 0;
  const retryRequests = [], retryListeners = new Map();
  let retryChildren = [];
  const retryNotice = {
    ownerDocument: {
      createElement(tag) {
        const listeners = new Map();
        return {
          tagName: tag.toUpperCase(),
          href: "",
          textContent: "",
          get isConnected() { return retryChildren.includes(this); },
          addEventListener(type, fn) { listeners.set(type, fn); },
          click() {
            const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
            listeners.get("click")?.(event);
            return event;
          },
        };
      },
    },
    replaceChildren(...nodes) { retryChildren = nodes; },
    contains(node) { return retryChildren.includes(node); },
    get textContent() { return retryChildren.map(node => typeof node === "string" ? node : node.textContent).join(""); },
    set textContent(value) { retryChildren = value ? [value] : []; },
  };
  const stored = new Map();
  const retryView = {
    isSecureContext: true, screen: {},
    localStorage: {
      getItem: key => stored.get(key),
      setItem: (key, value) => stored.set(key, value),
      removeItem: key => stored.delete(key),
    },
    DeviceOrientationEvent: { requestPermission() { retryRequests.push("pose"); return Promise.resolve(retryResult); } },
    DeviceMotionEvent: { requestPermission() { retryRequests.push("motion"); return Promise.resolve(retryResult); } },
    addEventListener(name, callback) { retryListeners.set(name, callback); },
    removeEventListener(name) { retryListeners.delete(name); },
  };
  const first = tilt(retryView, () => {}, () => {}, retryNotice);
  assert.equal(await first.begin(), false);
  first.stop();
  retryNotice.textContent = "";
  const retry = tilt(retryView, () => {}, () => {}, retryNotice, () => grants++);
  assert.equal(await retry.begin(), false);
  retry.stop();
  assert.deepEqual(retryRequests, ["pose", "motion"], "a fresh controller remembers the refusal");
  assert.match(retryNotice.textContent, /Allow motion access/);
  const retryLink = retryChildren.find(node => node?.tagName === "A");
  assert.ok(retryLink, "denied notice should contain a retry hyperlink");
  assert.equal(retryLink.href, "#");
  retryRequests.length = 0;
  const deniedClick = retryLink.click();
  assert.equal(deniedClick.defaultPrevented, true);
  assert.deepEqual(retryRequests, ["pose", "motion"], "clicking retry link must request synchronously");
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(retry.granted, false);
  assert.equal(grants, 0);
  assert.equal(retryLink.isConnected, true, "link stays present while still denied");
  retryResult = "granted";
  retryRequests.length = 0;
  const grantedClick = retryLink.click();
  assert.equal(grantedClick.defaultPrevented, true);
  assert.deepEqual(retryRequests, ["pose", "motion"]);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(retry.granted, true);
  assert.equal(stored.size, 0, "manual approval clears the refusal");
  assert.equal(grants, 1);
  assert.equal(retryLink.isConnected, false, "granting removes the denied retry link");
  assert.equal(await retry.begin(), true);
  retry.stop();
  assert.equal(retryListeners.size, 0);

  const missingNotice = { textContent: "" };
  const missing = tilt({ isSecureContext: true }, () => {}, () => {}, missingNotice);
  assert.equal(await missing.begin(), false);
  assert.match(missingNotice.textContent, /Motion sensors unavailable/);

  const insecureNotice = { textContent: "" };
  const insecure = tilt({ isSecureContext: false, DeviceOrientationEvent: {} }, () => {}, () => {}, insecureNotice);
  assert.equal(await insecure.begin(), false);
  assert.match(insecureNotice.textContent, /HTTPS/);
}
console.log("Aim projection, fallback, toggle, hold permission, manual retry, release and reversal passed.");
