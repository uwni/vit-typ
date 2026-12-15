// Deterministic replay of Wi-Fi jitter, VSync aliasing, 120 Hz displays,
// AWDL 100 ms radio blackouts and sudden stops against the PC playout buffer.
import assert from "node:assert/strict";
import { createPlayout } from "../web/chrome/laser-playout.js";

function simulate({ durationMs = 3000, phoneHz = 60, displayHz = 60, phaseMs = 0, jitterFn, posFn }) {
  const playout = createPlayout();
  const phoneStep = 1000 / phoneHz;
  const displayStep = 1000 / displayHz;
  const arrivals = [];
  for (let i = 0; i * phoneStep <= durationMs; i++) {
    const t = i * phoneStep;
    const [x, y] = posFn(t);
    const recvT = t + 4 + jitterFn(i, t);
    arrivals.push({ t, recvT, x, y });
  }
  arrivals.sort((a, b) => a.recvT - b.recvT || a.t - b.t);

  const rawSteps = [], smoothSteps = [], modes = { init: 0, interp: 0, coast: 0, catchup: 0 };
  let idx = 0, rawX = null, rawY = null, prevRawX = null, prevRawY = null;
  let prevSmoothX = null, prevSmoothY = null, rawEmpty = 0, smoothEmpty = 0;

  for (let frame = 0; ; frame++) {
    const now = phaseMs + frame * displayStep;
    if (now > durationMs + 60) break;
    let arrived = 0;
    while (idx < arrivals.length && arrivals[idx].recvT <= now) {
      const s = arrivals[idx++];
      playout.push(s.x, s.y, s.t, s.recvT);
      rawX = s.x; rawY = s.y;
      arrived++;
    }
    if (rawX == null) continue;
    const out = playout.step(now);
    if (now >= 200 && now <= durationMs - 100) {
      modes[out.mode] = (modes[out.mode] ?? 0) + 1;
      if (arrived === 0) rawEmpty++;
      else if (prevRawX != null) rawSteps.push(Math.hypot(rawX - prevRawX, rawY - prevRawY) * 1920);
      prevRawX = rawX; prevRawY = rawY;

      if (prevSmoothX != null) {
        const d = Math.hypot(out.x - prevSmoothX, out.y - prevSmoothY) * 1920;
        if (d < 0.5) smoothEmpty++;
        smoothSteps.push(d);
      }
      prevSmoothX = out.x; prevSmoothY = out.y;
    } else {
      prevRawX = rawX; prevRawY = rawY;
      prevSmoothX = out.x; prevSmoothY = out.y;
    }
  }
  return { rawEmpty, smoothEmpty, rawSteps, smoothSteps, modes, delayMs: playout.delayMs };
}

// 1. Reproduce Hold #2: 60 Hz phone on 60 Hz display right on the VSync boundary with +-3 ms jitter.
{
  const res = simulate({
    durationMs: 4000, phoneHz: 60, displayHz: 60, phaseMs: 6,
    jitterFn: i => (i % 2 === 0 ? 0.5 : 3.8),
    posFn: t => [0.1 + 0.0002 * t, 0.5],
  });
  const idealStep = 0.0002 * (1000 / 60) * 1920; // 6.4 px/frame
  const maxSmooth = Math.max(...res.smoothSteps);
  const minSmooth = Math.min(...res.smoothSteps);
  assert.ok(res.rawEmpty > 50, "raw arrival should hit VSync boundary drops: " + res.rawEmpty);
  assert.equal(res.smoothEmpty, 0, "playout must eliminate single-frame freezes");
  assert.ok(Math.abs(maxSmooth - idealStep) < 0.8 && Math.abs(minSmooth - idealStep) < 0.8,
    `playout steps should stay near ${idealStep.toFixed(2)} px, got [${minSmooth.toFixed(2)}, ${maxSmooth.toFixed(2)}]`);
  assert.equal(res.modes.coast, 0, "normal jitter should stay in pure interpolation");
  assert.ok(res.delayMs >= 18 && res.delayMs <= 28, "delay stays ~1.3 frames: " + res.delayMs);
}

// 2. 60 Hz phone on 120 Hz display: every 8.33 ms frame moves smoothly at half-step.
{
  const res = simulate({
    durationMs: 2500, phoneHz: 60, displayHz: 120, phaseMs: 2,
    jitterFn: i => (i * 1.7) % 5,
    posFn: t => [0.1 + 0.00025 * t, 0.5],
  });
  const idealHalf = 0.00025 * (1000 / 120) * 1920;
  assert.equal(res.smoothEmpty, 0, "120 Hz display must have zero frozen frames");
  assert.ok(Math.max(...res.smoothSteps) < idealHalf * 1.25 && Math.min(...res.smoothSteps) > idealHalf * 0.75,
    "120 Hz steps stay uniform");
}

// 3. AWDL 100 ms radio blackout every 525 ms + 6-packet 0 ms burst:
//    delay must NOT inflate to 100 ms, dot coasts instead of freezing 6 frames,
//    and max recovery step is much smaller than the raw 6x teleport.
{
  const res = simulate({
    durationMs: 4000, phoneHz: 60, displayHz: 60, phaseMs: 5,
    jitterFn: (_i, t) => {
      const mod = t % 525;
      return mod >= 425 ? 525 - mod : 1.5;
    },
    posFn: t => [0.05 + 0.00022 * t, 0.5],
  });
  const rawMax = Math.max(...res.rawSteps);
  const smoothMax = Math.max(...res.smoothSteps);
  assert.ok(res.delayMs < 28, "AWDL bursts must not bloat steady-state delay: " + res.delayMs);
  assert.equal(res.smoothEmpty, 0, "coasting eliminates dead freeze frames during AWDL blackouts");
  assert.ok(smoothMax < rawMax * 0.5, `max jump cut dramatically: raw=${rawMax.toFixed(1)}px smooth=${smoothMax.toFixed(1)}px`);
  assert.ok(res.modes.coast > 0 && res.modes.catchup > 0 && res.modes.interp > 100);
}

// 4. Startup during an AWDL burst: 6 samples arrive at identical recvT=1080.
//    Timeline-invariant clock shift must keep all 6 samples spaced by 16.67 ms.
{
  const playout = createPlayout();
  for (let i = 0; i < 6; i++) {
    playout.push(0.2 + i * 0.02, 0.5, i * 16.67, 1080);
  }
  const a = playout.step(1080);
  const b = playout.step(1096.67);
  assert.ok(a.x >= 0.24 && a.x <= 0.30, "initial burst frame picks buffered point: " + a.x);
  assert.ok(b.x > a.x && b.x <= 0.32, "next frame advances smoothly without stall: " + b.x);
}

// 5. Sudden stop after fast sweep: stays bounded and settles exactly at stop target.
{
  const playout = createPlayout();
  for (let i = 0; i <= 40; i++) {
    const t = i * 16.67;
    const x = i <= 20 ? 0.1 + i * 0.015 : 0.4;
    playout.push(x, 0.5, t, t + 2);
    const out = playout.step(t + 5);
    assert.ok(out.x <= 0.4001, "must not overshoot a clean stop: " + out.x);
  }
  const final = playout.step(40 * 16.67 + 40);
  assert.ok(Math.abs(final.x - 0.4) < 1e-4, "settles at exact stop point: " + final.x);
}

// 6. Stationary tablet touch keepalive (750 ms idle gap), then movement.
{
  const playout = createPlayout();
  playout.push(0.3, 0.4, 0, 100);
  playout.step(100);
  playout.push(0.3, 0.4, 750, 850);
  const still = playout.step(866);
  assert.deepEqual([still.x, still.y], [0.3, 0.4]);
  playout.push(0.35, 0.4, 766, 866);
  const mid = playout.step(882);
  assert.ok(mid.x > 0.31 && mid.x < 0.35, "interpolates smoothly after idle gap: " + mid.x);
  playout.push(0.35, 0.4, 782, 882);
  const settled = playout.step(910);
  assert.ok(Math.abs(settled.x - 0.35) < 1e-4, "stops cleanly at target: " + settled.x);
}

// 7. Permanent +35 ms RTT increase mid-hold recovers cleanly back to interpolation.
{
  const res = simulate({
    durationMs: 5000, phoneHz: 60, displayHz: 60, phaseMs: 5,
    jitterFn: (_i, t) => (t >= 1000 ? 35 : 1),
    posFn: t => [0.1 + 0.00015 * t, 0.5],
  });
  assert.ok(res.modes.interp > 150, "recovers to pure interpolation after permanent RTT shift: " + JSON.stringify(res.modes));
  assert.ok(res.delayMs < 30, "delay stays compact after RTT shift: " + res.delayMs);
}

console.log("Playout buffer, 120 Hz interpolation, AWDL coasting, startup burst, RTT shift and stop tests passed.");
