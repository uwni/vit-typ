// Adaptive rAF playout buffer for remote laser coordinates.
// Absorbs normal Wi-Fi arrival jitter and VSync phase mismatch with ~1 frame
// of playout buffering, coasts with bounded exponential decay across longer
// radio blackouts (e.g. AWDL off-channel hops), and converges smoothly when
// delayed bursts land without inflating steady-state latency.

const clamp = value => Math.max(0, Math.min(1, value));
const MIN_DELAY_MS = 16;
const MAX_DELAY_MS = 42;
const BURST_JITTER_CAP_MS = 24;
const COAST_TAU_MS = 38;
const COAST_MAX_AHEAD_MS = 160;
const CATCHUP_TAU_MS = 32;
const STOP_SPEED = 0.00008; // normalized units per ms (~1.5 px/frame at 1920px)

export function createPlayout() {
  const samples = [];
  let hasClock = false, offset = 0, prevRemoteT = null, prevRecvT = null;
  let epochStart = 0, epochMin = Infinity;
  let periodMs = 16.67, jitterMs = 4, delayMs = 22;
  let renderX = 0.5, renderY = 0.5, errX = 0, errY = 0;
  let lastStepTime = 0, lastPlayoutTime = -Infinity, prevMode = "init";

  function align(remoteT, recvT) {
    if (!Number.isFinite(remoteT)) {
      if (samples.length) {
        const dt = recvT - samples[samples.length - 1].t;
        if (dt >= 4 && dt <= 60) periodMs += 0.12 * (dt - periodMs);
      }
      return recvT;
    }
    const rawOffset = recvT - remoteT;
    if (!hasClock) {
      offset = rawOffset;
      hasClock = true;
      prevRemoteT = remoteT;
      prevRecvT = recvT;
      epochStart = recvT;
      epochMin = rawOffset;
      return recvT;
    }
    const dtRemote = remoteT - prevRemoteT;
    const dtRecv = recvT - prevRecvT;
    prevRemoteT = remoteT;
    prevRecvT = recvT;
    if (dtRemote >= 4 && dtRemote <= 60) {
      periodMs += 0.12 * (dtRemote - periodMs);
    }
    const isBurst = dtRecv < 4 && dtRemote >= 8;
    if (!isBurst && rawOffset < epochMin) epochMin = rawOffset;
    const jitter = rawOffset - offset;
    let shift = 0;
    if (rawOffset < offset) {
      // Lower transit path observed: re-anchor minimum offset immediately and
      // shift existing timestamps so relative phone spacing stays exact.
      shift = rawOffset - offset;
      offset = rawOffset;
      epochStart = recvT;
      epochMin = rawOffset;
    } else if (recvT - epochStart >= 800 && Number.isFinite(epochMin)) {
      // Baseline RTT increased permanently across an entire 800 ms window
      // (longer than an AWDL cycle): shift baseline up to recover.
      if (epochMin > offset) {
        shift = (epochMin - offset) * 0.75;
        offset += shift;
      }
      epochStart = recvT;
      epochMin = isBurst ? Infinity : rawOffset;
    } else if (!isBurst && jitter < 25) {
      // Track slow clock skew / baseline RTT drift while ignoring blackout bursts.
      shift = Math.min(0.15, jitter * 0.004);
      offset += shift;
    }
    if (shift) {
      for (const sample of samples) sample.t += shift;
      if (Number.isFinite(lastPlayoutTime)) lastPlayoutTime += shift;
    }
    const nonBurstJitter = Math.max(0, rawOffset - offset);
    if (!isBurst && nonBurstJitter <= BURST_JITTER_CAP_MS) {
      const rate = nonBurstJitter > jitterMs ? 0.25 : 0.015;
      jitterMs += rate * (nonBurstJitter - jitterMs);
    }
    const targetDelay = Math.max(MIN_DELAY_MS, Math.min(MAX_DELAY_MS, periodMs + jitterMs * 1.4 + 2));
    delayMs += 0.08 * (targetDelay - delayMs);
    return remoteT + offset;
  }

  function push(x, y, remoteT, recvT) {
    const localT = align(remoteT, recvT);
    const prev = samples[samples.length - 1];
    if (prev) {
      if (localT <= prev.t) {
        // Monotonic guard: update coordinate if duplicate timestamp.
        if (localT === prev.t) { prev.x = x; prev.y = y; }
        return;
      }
      if (localT - prev.t > 120) {
        // Sender paused (e.g. stationary tablet touch keepalive). Avoid smearing
        // velocity across the idle gap.
        if (x === prev.x && y === prev.y) {
          prev.t = localT;
          return;
        }
        samples.length = 0;
        samples.push({ t: localT - periodMs, x: prev.x, y: prev.y });
      }
    }
    samples.push({ t: localT, x, y });
    if (samples.length > 64) samples.shift();
  }

  function tailVelocity() {
    const n = samples.length;
    if (n < 2) return [0, 0];
    const last = samples[n - 1], before = samples[n - 2];
    const lastDt = last.t - before.t;
    if (lastDt <= 0 || lastDt > 60) return [0, 0];
    if (Math.hypot(last.x - before.x, last.y - before.y) / lastDt < STOP_SPEED) return [0, 0];
    // Measure velocity over ~14–55 ms so single-sample quantization noise is smooth.
    let anchor = before;
    for (let i = n - 2; i >= 0; i--) {
      const span = last.t - samples[i].t;
      if (span > 55) break;
      anchor = samples[i];
      if (span >= 14) break;
    }
    const dt = last.t - anchor.t;
    if (dt <= 0) return [0, 0];
    return [(last.x - anchor.x) / dt, (last.y - anchor.y) / dt];
  }

  function interpolate(playoutTime) {
    if (playoutTime <= samples[0].t) return [samples[0].x, samples[0].y];
    let hi = samples.length - 1;
    while (hi > 1 && samples[hi - 1].t > playoutTime) hi--;
    const a = samples[hi - 1], b = samples[hi];
    const span = b.t - a.t;
    const alpha = span > 0 ? clamp((playoutTime - a.t) / span) : 1;
    return [a.x + (b.x - a.x) * alpha, a.y + (b.y - a.y) * alpha];
  }

  function step(now) {
    if (!samples.length) return null;
    if (samples.length === 1) {
      const s = samples[0];
      renderX = s.x; renderY = s.y;
      errX = 0; errY = 0;
      lastStepTime = now;
      lastPlayoutTime = s.t;
      prevMode = "init";
      return { x: renderX, y: renderY, mode: "init", delayMs };
    }
    const dtFrame = lastStepTime ? Math.max(1, Math.min(50, now - lastStepTime)) : 16.67;
    lastStepTime = now;
    const playoutTime = Math.max(lastPlayoutTime, now - delayMs);
    lastPlayoutTime = playoutTime;
    const last = samples[samples.length - 1];
    let targetX, targetY, mode;

    if (playoutTime <= last.t) {
      [targetX, targetY] = interpolate(playoutTime);
      if (prevMode === "coast") {
        // Absorb any coasting divergence smoothly instead of snapping in 1 frame.
        errX = renderX - targetX;
        errY = renderY - targetY;
      }
      if (Math.hypot(errX, errY) > 0.0004) {
        const decay = Math.exp(-dtFrame / CATCHUP_TAU_MS);
        errX *= decay;
        errY *= decay;
        mode = "catchup";
      } else {
        errX = 0; errY = 0;
        mode = "interp";
      }
      renderX = clamp(targetX + errX);
      renderY = clamp(targetY + errY);
      while (samples.length > 3 && samples[1].t < playoutTime - 80) samples.shift();
    } else {
      const ahead = playoutTime - last.t;
      const [vx, vy] = tailVelocity();
      const horizon = COAST_TAU_MS * (1 - Math.exp(-Math.min(ahead, COAST_MAX_AHEAD_MS) / COAST_TAU_MS));
      targetX = clamp(last.x + vx * horizon);
      targetY = clamp(last.y + vy * horizon);
      if (Math.hypot(errX, errY) > 0.0004) {
        const decay = Math.exp(-dtFrame / CATCHUP_TAU_MS);
        errX *= decay;
        errY *= decay;
      } else {
        errX = 0; errY = 0;
      }
      renderX = clamp(targetX + errX);
      renderY = clamp(targetY + errY);
      mode = "coast";
    }

    prevMode = mode;
    return { x: renderX, y: renderY, mode, delayMs };
  }

  return { push, step, get delayMs() { return delayMs; } };
}
