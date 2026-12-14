import assert from "node:assert/strict";

// Drive a real pairing with synthetic tablet samples. Inspect the wire as
// well as the live and acknowledged ink on all three surfaces.
async function exercise() {
  const slide = document.querySelector("#current"), box = slide.getBoundingClientRect();
  const capture = slide.setPointerCapture, send = RTCDataChannel.prototype.send;
  const packets = [];
  slide.setPointerCapture = () => {};
  RTCDataChannel.prototype.send = function (data) {
    const message = JSON.parse(new TextDecoder().decode(data.subarray(1)));
    if (message.type !== "ping") packets.push(message);
    return send.call(this, data);
  };
  const sample = (x, y, pressure, timeStamp) => ({
    clientX: box.left + box.width * x, clientY: box.top + box.height * y, pressure, timeStamp,
  });
  const pen = (type, point, batch = [], predictions) => {
    const e = new PointerEvent(type, { bubbles: true, pointerId: 88, isPrimary: true,
      pointerType: "pen", button: 0, buttons: 1, ...point });
    Object.defineProperty(e, "timeStamp", { value: point.timeStamp });
    e.getCoalescedEvents = () => batch;
    e.getPredictedEvents = predictions && (() => predictions);
    slide.dispatchEvent(e);
  };
  const touch = (type, target, width = 8) => !target.dispatchEvent(new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerType: "touch", pointerId: 7,
    isPrimary: true, width, height: 8, ...sample(.9, .9, .5, 0),
  }));
  const tip = () => document.querySelector("#ink [data-prediction]")?.getAttribute("points");
  const broad = touch("pointerdown", slide, 44);
  pen("pointerdown", sample(.2, .5, .1, 0));
  const clear = document.querySelector("#clear");
  const guarded = touch("pointerdown", clear);
  const batch = [sample(.21, .504, .1, 8), sample(.22, .5, .95, 16)];
  pen("pointermove", batch[1], batch, [sample(.23, .5, .95, 24), sample(.8, .5, .95, 100)]);
  const predicted = tip();
  pen("pointermove", sample(.23, .5, 1, 24));
  const fallback = tip();
  await new Promise(resolve => setTimeout(resolve, 75));
  const expired = !tip();
  pen("pointermove", sample(.24, .5, 1, 32), [], []);
  const width = () => +[...document.querySelectorAll("#ink g polyline")].at(-1).getAttribute("stroke-width");
  const before = width();
  pen("pointermove", sample(.24, .5, .05, 36), [], []);
  const stationary = width() < before;
  const removed = !tip();
  pen("pointermove", sample(.25, .5, 1, 40), [], [sample(.26, .5, 1, 48)]);
  const lines = [...document.querySelectorAll("#ink g polyline:not([data-prediction])")];
  const draft = lines.map(line => [line.getAttribute("points"), +line.getAttribute("stroke-width")]);
  pen("pointerup", sample(.25, .5, 0, 48));
  const lifted = !tip();
  const lateClick = touch("click", clear);
  const afterLift = touch("pointerdown", slide);
  RTCDataChannel.prototype.send = send;
  await new Promise(resolve => setTimeout(resolve, 280));
  touch("pointerdown", slide);
  const finger = document.querySelector("#dot").hidden;
  touch("pointerup", slide);
  slide.setPointerCapture = capture;
  return { packets, draft, predicted, fallback, expired, stationary, removed, lifted, broad, guarded, lateClick, afterLift, finger };
}

export async function checkPen(mac, phone, wait) {
  const clear = 'talk.document.querySelector(".vit-settings[open] [data-act=clear-strokes]")';
  await mac.evaluate('talk.document.querySelector("[data-act=settings]").click()');
  assert.equal(await mac.evaluate(`return ${clear}.disabled`), true);
  const result = await phone.evaluate(`return (${exercise})()`);
  for (const flag of ["expired", "stationary", "removed", "lifted", "broad", "guarded", "lateClick", "afterLift", "finger"])
    assert.equal(result[flag], true, flag);
  const coords = str => str.split(" ").map(x => Math.round(+x));
  assert.deepEqual(coords(result.predicted), [220, 500, 230, 500]);
  assert.deepEqual(coords(result.fallback), [230, 500, 240, 500]);
  const samples = result.packets.filter(m => m.type !== "release");
  assert.deepEqual(samples.map(p => p.x), [.2, .21, .22, .23, .24, .24, .25]);
  assert.deepEqual(samples.map(p => p.pressure), [.1, .1, .95, 1, 1, .05, 1]);
  assert.equal(samples[1].y, .504);
  assert.equal(result.packets.at(-1).type, "release");
  const { draft } = result;
  assert.ok(draft.at(-1)[1] > 2 * draft[0][1]);
  const vertices = line => line[0].trim().split(/[\s,]+/).map(Number);
  assert.equal(vertices(draft[0]).at(-1), 502.5, "interior jitter smoothed");
  for (let i = 1; i < draft.length; i++)
    assert.deepEqual(vertices(draft[i]).slice(0, 2), vertices(draft[i - 1]).slice(-2), "no gap at width changes");

  await wait(phone, '!document.querySelector("#ink g") && document.querySelector("#ink polyline")');
  const inkLayer = await phone.evaluate(`const ink = document.querySelector("#ink"), box = ink.getBoundingClientRect();
    return { hidden: ink.hasAttribute("hidden"), display: getComputedStyle(ink).display,
      width: box.width, height: box.height };`);
  assert.ok(!inkLayer.hidden && inkLayer.display !== "none" && inkLayer.width > 0 && inkLayer.height > 0,
    "remote ink layer is visible while presenting: " + JSON.stringify(inkLayer));
  const lines = 'line => [line.getAttribute("points"), +line.getAttribute("stroke-width")]';
  assert.deepEqual(await phone.evaluate(`return [...document.querySelectorAll("#ink polyline")].map(${lines})`), draft);
  assert.deepEqual(await mac.evaluate(`return [document, talk.document].map(doc =>
    [...doc.querySelectorAll(".vit-strokes polyline")].map(${lines}))`), [draft, draft]);
  assert.equal(await mac.evaluate(`return ${clear}.disabled`), false, "first remote stroke enables Clear in the open speaker panel");
  await phone.evaluate('document.querySelector("#clear").click()');
  await wait(phone, '!document.querySelector("#ink polyline")');
  assert.equal(await mac.evaluate(`return ${clear}.disabled`), true, "remote clear disables Clear in the same panel");
  await mac.evaluate('talk.document.querySelector(".vit-settings").close()');
  console.log("Pressure, smoothing, local prediction, touch rejection and three matching ink copies passed.");
}
