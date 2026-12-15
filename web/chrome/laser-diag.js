import { clients, store } from "./session.js";

// Opt-in end-to-end laser stutter profiler. Inactive by default (zero wire or
// runtime overhead). Enable via `?diag` / `?diag=laser`, `vit.diag(true)`, or
// `localStorage["vit-diag"] = "1"`.
const MAX_SAMPLES = 4000;
const MAX_REPORTS = 20;
const statsGetters = new WeakMap();
const reports = [];
let enabled = false;
let active = null;

try {
  const params = new URLSearchParams(location.search);
  enabled = params.has("diag") || store("vit-diag") === "1";
} catch { }

const round1 = n => Math.round(n * 10) / 10;
const round2 = n => Math.round(n * 100) / 100;

function percentiles(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = p => round2(sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))]);
  return { n: sorted.length, min: at(0), p10: at(.1), p50: at(.5), p90: at(.9), p95: at(.95), p99: at(.99), max: at(1) };
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

async function snapshotWebRTC(getStats) {
  if (!getStats) return null;
  try {
    const map = await getStats();
    let pair = null, transport = null, dcRxMessages = 0, dcRxBytes = 0, dcFastRxMessages = 0, hasDc = false;
    for (const item of map.values()) {
      if (item.type === "transport") transport = item;
      else if (item.type === "data-channel") {
        hasDc = true;
        dcRxMessages += item.messagesReceived ?? 0;
        dcRxBytes += item.bytesReceived ?? 0;
        if (item.label === "vit-fast") dcFastRxMessages += item.messagesReceived ?? 0;
      } else if (item.type === "candidate-pair" && (item.nominated || item.state === "succeeded")) pair ??= item;
    }
    if (transport?.selectedCandidatePairId) pair = map.get(transport.selectedCandidatePairId) ?? pair;
    const local = pair?.localCandidateId ? map.get(pair.localCandidateId) : null;
    const remote = pair?.remoteCandidateId ? map.get(pair.remoteCandidateId) : null;
    return {
      rttMs: Number.isFinite(pair?.currentRoundTripTime) ? round2(pair.currentRoundTripTime * 1000) : null,
      candidate: local && remote
        ? `${local.candidateType}/${local.protocol} <-> ${remote.candidateType}/${remote.protocol}`
        : null,
      txPackets: transport?.packetsSent ?? pair?.packetsSent ?? null,
      rxPackets: transport?.packetsReceived ?? pair?.packetsReceived ?? null,
      rxBytes: transport?.bytesReceived ?? pair?.bytesReceived ?? null,
      dcRxMessages: hasDc ? dcRxMessages : null,
      dcFastRxMessages: hasDc ? dcFastRxMessages : null,
      dcRxBytes: hasDc ? dcRxBytes : null,
    };
  } catch { return null; }
}

function startHold(identity) {
  const getStats = statsGetters.get(identity) ?? null;
  const hold = {
    identity,
    getStats,
    beforeStats: snapshotWebRTC(getStats),
    samples: [],
    frames: [],
    renders: [],
    phoneReport: null,
    rafId: 0,
    prevRafT: 0,
    pendingStart: 0,
    pendingCount: 0,
    lastPaintedX: null,
    lastPaintedY: null,
    emptyStreak: 0,
  };
  const tick = rafT => {
    if (active !== hold) return;
    const rafDt = hold.prevRafT ? rafT - hold.prevRafT : 0;
    hold.prevRafT = rafT;
    const arrivals = hold.pendingCount;
    const startIdx = hold.pendingStart;
    const endIdx = hold.samples.length;
    hold.pendingStart = endIdx;
    hold.pendingCount = 0;
    let stepPx = 0;
    let emptyBefore = 0;
    if (arrivals > 0) {
      const last = hold.samples[endIdx - 1];
      if (hold.lastPaintedX != null) stepPx = Math.hypot(last.px - hold.lastPaintedX, last.py - hold.lastPaintedY);
      hold.lastPaintedX = last.px;
      hold.lastPaintedY = last.py;
      emptyBefore = hold.emptyStreak;
      hold.emptyStreak = 0;
    } else if (hold.samples.length > 0) {
      hold.emptyStreak++;
    }
    if (hold.samples.length > 0 && hold.frames.length < MAX_SAMPLES * 2) {
      hold.frames.push({ rafT, rafDt, arrivals, emptyBefore, stepPx, startIdx, endIdx });
    }
    hold.rafId = requestAnimationFrame(tick);
  };
  hold.rafId = requestAnimationFrame(tick);
  active = hold;
  return hold;
}

function classifyEvent(ev, medianRafDt, expectedEmpty) {
  const causes = [];
  if (ev.rafDt >= Math.max(22, medianRafDt * 1.65)) causes.push("PC_MAIN_THREAD_STALL");
  const hasBurst = ev.minRecvDt != null && ev.minRecvDt < 3 && (ev.minSensorDt == null || ev.minSensorDt >= 8);
  const bigGap = ev.maxRecvDt >= 30 || (ev.maxOwdJitter != null && ev.maxOwdJitter >= 25);
  if (hasBurst && (bigGap || ev.arrivals >= 2)) causes.push("SCTP_HOL_OR_WIFI_BURST");
  if (ev.maxSensorDt != null && ev.maxSensorDt >= 28) causes.push("PHONE_SENSOR_GAP");
  if (ev.rawSame) causes.push("PHONE_RAW_DUPLICATE");
  if (ev.maxSendDt != null && ev.maxSendDt >= 28 && (ev.maxSensorDt == null || ev.maxSensorDt < 24))
    causes.push("PHONE_JS_STALL");
  if (ev.predFlip) causes.push("AIM_PRED_FLIP");
  if (!causes.length && (ev.emptyBefore >= expectedEmpty + 1 || ev.arrivals >= 2))
    causes.push("WIFI_JITTER_VSYNC");
  if (!causes.length) causes.push("OTHER");
  return causes;
}

async function buildReport(hold) {
  const { samples, frames, renders } = hold;
  const n = samples.length;
  const durationMs = round1(samples[n - 1].recvT - samples[0].recvT);
  const phoneTelemetry = samples.some(s => s.et != null && s.st != null);

  // Sample-level deltas
  const recvDts = [], sensorDts = [], sendDts = [], owdOffsets = [];
  const recvBuckets = { "<3ms_burst": 0, "3-12ms": 0, "12-22ms": 0, "22-35ms": 0, "35-60ms": 0, "60-120ms": 0, ">120ms": 0 };
  let burstEvents = 0, currentBurst = 0, maxBurstSize = 0, seqGaps = 0, duplicateXY = 0;

  for (let i = 0; i < n; i++) {
    const cur = samples[i];
    if (cur.st != null) owdOffsets.push(cur.recvT - cur.st);
    if (i === 0) continue;
    const prev = samples[i - 1];
    const rdt = cur.recvT - prev.recvT;
    recvDts.push(rdt);
    if (rdt < 3) recvBuckets["<3ms_burst"]++;
    else if (rdt < 12) recvBuckets["3-12ms"]++;
    else if (rdt < 22) recvBuckets["12-22ms"]++;
    else if (rdt < 35) recvBuckets["22-35ms"]++;
    else if (rdt < 60) recvBuckets["35-60ms"]++;
    else if (rdt < 120) recvBuckets["60-120ms"]++;
    else recvBuckets[">120ms"]++;

    const sdt = (cur.et != null && prev.et != null) ? cur.et - prev.et : null;
    const sendDt = (cur.st != null && prev.st != null) ? cur.st - prev.st : null;
    if (sdt != null) sensorDts.push(sdt);
    if (sendDt != null) sendDts.push(sendDt);
    if (cur.s != null && prev.s != null && cur.s > prev.s + 1) seqGaps += cur.s - prev.s - 1;
    if (cur.x === prev.x && cur.y === prev.y) duplicateXY++;

    const isBurst = rdt < 3 && (sdt == null || sdt >= 8);
    if (isBurst) {
      if (currentBurst === 0) burstEvents++;
      currentBurst++;
      if (currentBurst + 1 > maxBurstSize) maxBurstSize = currentBurst + 1;
    } else {
      currentBurst = 0;
    }
  }

  let minOffset = Infinity;
  for (const v of owdOffsets) if (v < minOffset) minOffset = v;
  const owdJitters = owdOffsets.map(v => v - minOffset);
  let owdSpikes25ms = 0, owdSpikes50ms = 0;
  for (const j of owdJitters) {
    if (j >= 25) owdSpikes25ms++;
    if (j >= 50) owdSpikes50ms++;
  }

  // Frame-level stats
  const rafDts = frames.slice(1).map(f => f.rafDt).filter(d => d > 0);
  const medianRafDt = median(rafDts) || 16.67;
  const pcDisplayHz = round1(1000 / medianRafDt);
  const recvHz = durationMs > 0 ? round1(((n - 1) * 1000) / durationMs) : 0;
  const phoneSensorHz = sensorDts.length ? round1(1000 / (median(sensorDts) || 16.67)) : null;
  const phoneSendHz = sendDts.length ? round1(1000 / (median(sendDts) || 16.67)) : null;
  const expectedEmpty = recvHz > 0 ? Math.max(0, Math.round(pcDisplayHz / recvHz) - 1) : 0;

  let pcFrameDrops = 0, emptyFrames = 0, singleFrames = 0, multiFrames = 0, overwrittenPoints = 0;
  let maxConsecutiveEmpty = 0;
  const emptyStreakHist = { "1": 0, "2": 0, "3": 0, "4+": 0 };
  const paintedSteps = [];

  for (let i = 1; i < frames.length; i++) {
    const f = frames[i];
    if (f.rafDt > Math.max(22, medianRafDt * 1.55)) pcFrameDrops++;
    if (f.arrivals === 0) emptyFrames++;
    else if (f.arrivals === 1) singleFrames++;
    else { multiFrames++; overwrittenPoints += f.arrivals - 1; }
    if (f.arrivals > 0 && f.emptyBefore > 0) {
      if (f.emptyBefore > maxConsecutiveEmpty) maxConsecutiveEmpty = f.emptyBefore;
      if (f.emptyBefore >= 4) emptyStreakHist["4+"]++;
      else emptyStreakHist[String(f.emptyBefore)]++;
    }
    if (f.arrivals > 0 && f.stepPx > 2) paintedSteps.push(f.stepPx);
  }

  // Visual jump & stutter attribution
  const causeCounts = {};
  const anomalies = [];
  let movingFrames = 0, jumpCount18x = 0, jumpCount25x = 0;
  const recentSteps = [];

  for (let i = 1; i < frames.length; i++) {
    const f = frames[i];
    if (f.arrivals === 0) continue;
    if (f.stepPx > 2) movingFrames++;
    const localMed = recentSteps.length >= 4 ? median(recentSteps) : 0;
    const ratio = localMed > 2 ? f.stepPx / localMed : 1;
    const isJump18 = localMed > 2 && f.stepPx > 6 && ratio >= 1.8;
    const isJump25 = localMed > 2 && f.stepPx > 8 && ratio >= 2.5;
    if (isJump18) jumpCount18x++;
    if (isJump25) jumpCount25x++;

    const isCadenceStutter = f.stepPx > 4 && (f.emptyBefore >= expectedEmpty + 1 || f.arrivals >= 2);
    if (isJump18 || isCadenceStutter) {
      let maxRecvDt = 0, minRecvDt = Infinity, maxSensorDt = null, minSensorDt = null, maxSendDt = null, maxOwdJitter = null;
      let predFlip = false, rawSame = false;
      for (let k = f.startIdx; k < f.endIdx; k++) {
        const s = samples[k];
        if (s.flags & 4) predFlip = true;
        if (s.flags & 8) rawSame = true;
        if (s.st != null) {
          const j = (s.recvT - s.st) - minOffset;
          maxOwdJitter = maxOwdJitter == null ? j : Math.max(maxOwdJitter, j);
        }
        if (k > 0) {
          const p = samples[k - 1];
          const rdt = s.recvT - p.recvT;
          maxRecvDt = Math.max(maxRecvDt, rdt);
          minRecvDt = Math.min(minRecvDt, rdt);
          if (s.et != null && p.et != null) {
            const sdt = s.et - p.et;
            maxSensorDt = maxSensorDt == null ? sdt : Math.max(maxSensorDt, sdt);
            minSensorDt = minSensorDt == null ? sdt : Math.min(minSensorDt, sdt);
          }
          if (s.st != null && p.st != null) {
            const sendDt = s.st - p.st;
            maxSendDt = maxSendDt == null ? sendDt : Math.max(maxSendDt, sendDt);
          }
        }
      }
      const ev = {
        atMs: round1(f.rafT - samples[0].recvT),
        emptyBefore: f.emptyBefore,
        arrivals: f.arrivals,
        stepPx: round1(f.stepPx),
        ratio: round2(ratio),
        rafDt: round1(f.rafDt),
        maxRecvDt: round1(maxRecvDt),
        minRecvDt: minRecvDt === Infinity ? null : round1(minRecvDt),
        maxOwdJitter: maxOwdJitter == null ? null : round1(maxOwdJitter),
        maxSensorDt: maxSensorDt == null ? null : round1(maxSensorDt),
        minSensorDt: minSensorDt == null ? null : round1(minSensorDt),
        maxSendDt: maxSendDt == null ? null : round1(maxSendDt),
        predFlip,
        rawSame,
      };
      ev.causes = classifyEvent(ev, medianRafDt, expectedEmpty);
      for (const c of ev.causes) causeCounts[c] = (causeCounts[c] ?? 0) + 1;
      anomalies.push(ev);
    }

    if (f.stepPx > 2) {
      recentSteps.push(f.stepPx);
      if (recentSteps.length > 9) recentSteps.shift();
    }
  }

  anomalies.sort((a, b) => (b.maxOwdJitter ?? b.maxRecvDt) + b.ratio * 10 - ((a.maxOwdJitter ?? a.maxRecvDt) + a.ratio * 10));

  const [before, after] = await Promise.all([hold.beforeStats, snapshotWebRTC(hold.getStats)]);
  const delta = (a, b) => (a != null && b != null) ? b - a : null;
  const webrtc = (before || after) ? {
    candidate: after?.candidate ?? before?.candidate ?? null,
    rttMs: { before: before?.rttMs ?? null, after: after?.rttMs ?? null },
    transportRxPacketsDelta: delta(before?.rxPackets, after?.rxPackets),
    transportTxPacketsDelta: delta(before?.txPackets, after?.txPackets),
    dcRxMessagesDelta: delta(before?.dcRxMessages, after?.dcRxMessages),
    dcFastRxMessagesDelta: delta(before?.dcFastRxMessages, after?.dcFastRxMessages),
    dcRxBytesDelta: delta(before?.dcRxBytes, after?.dcRxBytes),
  } : null;

  let rendered = null;
  if (renders.length >= 2) {
    const modes = { init: 0, interp: 0, coast: 0, catchup: 0 };
    const delays = [], rSteps = [], rRatios = [], recent = [];
    let staleFrames = 0, rJump18 = 0, rJump25 = 0;
    for (let i = 0; i < renders.length; i++) {
      const cur = renders[i];
      modes[cur.mode] = (modes[cur.mode] ?? 0) + 1;
      delays.push(cur.delayMs);
      if (i === 0) continue;
      const prev = renders[i - 1];
      const step = Math.hypot(cur.px - prev.px, cur.py - prev.py);
      const localMed = recent.length >= 4 ? median(recent) : 0;
      if (localMed > 4 && step < 0.5) staleFrames++;
      if (localMed > 2) {
        const ratio = step / localMed;
        rRatios.push(ratio);
        if (step > 6 && ratio >= 1.8) rJump18++;
        if (step > 8 && ratio >= 2.5) rJump25++;
      }
      if (step > 2) {
        rSteps.push(step);
        recent.push(step);
        if (recent.length > 9) recent.shift();
      }
    }
    rendered = {
      frames: renders.length,
      modes,
      delayMs: percentiles(delays),
      staleFrames,
      medianStepPx: round1(median(rSteps)),
      maxStepPx: round1(rSteps.length ? Math.max(...rSteps) : 0),
      stepRatioP95: percentiles(rRatios)?.p95 ?? null,
      jumpCount18x: rJump18,
      jumpCount25x: rJump25,
    };
  }

  return {
    durationMs,
    samples: n,
    phoneTelemetry,
    rates: { pcDisplayHz, recvHz, phoneSensorHz, phoneSendHz, expectedEmptyFramesPerUpdate: expectedEmpty },
    rendered,
    pcFrames: {
      count: frames.length,
      rafDtMs: percentiles(rafDts),
      pcFrameDrops,
      emptyFrames,
      singleFrames,
      multiFrames,
      overwrittenPoints,
      maxConsecutiveEmpty,
      emptyStreakHist,
    },
    network: {
      recvDtMs: percentiles(recvDts),
      recvBuckets,
      burstEvents,
      maxBurstSize,
      seqGaps,
      owdJitterMs: percentiles(owdJitters),
      owdSpikes25ms,
      owdSpikes50ms,
      duplicateXY,
    },
    webrtc,
    phone: hold.phoneReport ? {
      ...hold.phoneReport,
      sensorDtMs: percentiles(sensorDts),
      sendDtMs: percentiles(sendDts),
    } : null,
    jumps: {
      movingFrames,
      medianStepPx: round1(median(paintedSteps)),
      jumpCount18x,
      jumpCount25x,
      stutterFrames: anomalies.length,
      causeCounts,
      worstEvents: anomalies.slice(0, 12),
    },
  };
}

export function isDiagEnabled() {
  return enabled;
}

export function registerDiagStats(identity, getStats) {
  if (getStats) statsGetters.set(identity, getStats);
}

export function recordDiagPoint(identity, x, y, px, py, message) {
  if (!enabled) return;
  const hold = active?.identity === identity ? active : startHold(identity);
  if (hold.samples.length >= MAX_SAMPLES) return;
  hold.samples.push({
    recvT: performance.now(),
    x, y, px, py,
    s: Number.isFinite(message?.s) ? message.s : null,
    et: Number.isFinite(message?.et) ? message.et : null,
    st: Number.isFinite(message?.st) ? message.st : null,
    flags: Number.isFinite(message?.f) ? message.f : 0,
    lead: Number.isFinite(message?.l) ? message.l : 0,
  });
  hold.pendingCount++;
}

export function recordDiagRender(identity, px, py, mode, delayMs, now) {
  if (!enabled || !active || active.identity !== identity) return;
  if (active.renders.length >= MAX_SAMPLES * 2) return;
  active.renders.push({ px, py, mode, delayMs, now });
}

export function recordPhoneDiagReport(identity, message) {
  if (!enabled || !active || active.identity !== identity) return;
  const { type, ...rest } = message;
  active.phoneReport = rest;
}

export function finishDiagHold(identity) {
  if (!active || (identity && active.identity !== identity)) return;
  const hold = active;
  active = null;
  cancelAnimationFrame(hold.rafId);
  if (hold.samples.length < 5) return;
  buildReport(hold).then(report => {
    reports.push(report);
    if (reports.length > MAX_REPORTS) reports.shift();
    window.__vitLaserDiag = reports;
    console.log("[vit laser diag] hold #" + reports.length, report);
    console.log("[vit laser diag JSON]\n" + JSON.stringify(report));
  });
}

export function createDiagControl() {
  const diag = on => {
    if (on === undefined) {
      console.log("[vit laser diag]", enabled ? "ON" : "OFF", "reports:", reports.length);
      return reports;
    }
    enabled = !!on;
    store("vit-diag", enabled ? "1" : null);
    if (!enabled && active) {
      cancelAnimationFrame(active.rafId);
      active = null;
    }
    for (const client of clients) client.diag?.(enabled);
    console.log(enabled
      ? "[vit laser diag] ON — hold & move the phone laser, then release to print stats. Run vit.diag(false) to stop."
      : "[vit laser diag] OFF");
    return enabled;
  };
  diag.last = () => reports.at(-1) ?? null;
  diag.all = () => reports;
  diag.clear = () => { reports.length = 0; };
  if (enabled) console.log("[vit laser diag] ON (from ?diag or localStorage). Run vit.diag(false) to stop.");
  return diag;
}
