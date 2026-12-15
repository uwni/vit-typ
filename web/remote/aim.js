// One press, one reference direction. Keep the filter in fractions of the
// slide so pointing feels the same regardless of the two display sizes.
const rad = Math.PI / 180;
const width = 48, height = 30; // degrees for a full sweep
const clamp = value => Math.max(0, Math.min(1, value));
const gain = (hz, dt) => 1 - 1 / (1 + 2 * Math.PI * hz * dt);

export function createAim() {
  let origin, last, rate;
  let x, y, vx = 0, vy = 0;

  function motion(rotationRate, time) {
    // DeviceMotion's alpha, beta, gamma are body rates about X, Y, Z.
    // They are not derivatives of DeviceOrientation's Z, X, Y angles.
    const { alpha, beta, gamma } = rotationRate ?? {};
    rate = [alpha, beta, gamma].every(Number.isFinite)
      ? { x: alpha, y: beta, z: gamma, time } : null;
  }

  function point({ alpha, beta, gamma }, angle, time) {
    if (![alpha, beta, gamma, angle, time].every(Number.isFinite)) return;
    const sx = Math.sin(angle * rad), sy = Math.cos(angle * rad);
    const sb = Math.sin(beta * rad), cb = Math.cos(beta * rad);
    const sg = Math.sin(gamma * rad), cg = Math.cos(gamma * rad);
    // Rotate the screen's top edge into the horizontal frame. When it points
    // straight up its heading is undefined.
    const east = sx * cg, north = sx * sb * sg + sy * cb;
    const up = -sx * cb * sg + sy * sb;
    const horizontal = Math.hypot(east, north);
    if (horizontal < .15) return;
    const heading = Math.atan2(east, north) - alpha * rad;
    const pitch = Math.atan2(up, horizontal);
    if (!origin || origin.angle !== angle) {
      origin = { heading, pitch, angle };
      last = rate = null;
    }
    const delta = heading - origin.heading;
    const u = clamp(.5 + Math.atan2(Math.sin(delta), Math.cos(delta)) / (width * rad));
    const v = clamp(.5 - (pitch - origin.pitch) / (height * rad));
    const dt = last ? (time - last.time) / 1000 : Infinity;
    if (dt <= 0) return;
    if (dt > .125) {
      last = { u, v, time };
      vx = vy = 0;
      x = u; y = v;
      return { x, y };
    }

    // A two-dimensional One Euro filter. Smooth the derivative first,
    // then use one speed-dependent cutoff for both axes to preserve curves.
    const dx = (u - last.u) / dt, dy = (v - last.v) / dt;
    last = { u, v, time };
    const d = gain(4, dt);
    vx += d * (dx - vx);
    vy += d * (dy - vy);
    const cutoff = Math.min(24, 1.6 + 32 * Math.hypot(vx, vy));
    const k = gain(cutoff, dt);
    let targetX = u, targetY = v;
    if (rate && time >= rate.time && time - rate.time <= 40) {
      // Resolve angular velocity about the screen's right axis and normal
      // into heading and elevation rates. Roll about the pointing axis drops
      // out. The two projections of world up account for the grip's roll.
      const right = sy * rate.x - sx * rate.y;
      const upRight = -sy * cb * sg - sx * sb, upNormal = cb * cg;
      const gx = -(right * upRight + rate.z * upNormal) / (horizontal * horizontal * width);
      const gy = -(right * upNormal - rate.z * upRight) / (horizontal * height);
      const speed = Math.hypot(gx, gy);
      const along = speed > .08 ? (dx * gx + dy * gy) / speed : 0;
      if (along > .7 * Math.hypot(dx, dy)) {
        // Forecast the filter input, never integrate rates into the position.
        // Compensate up to 85% of the filter's constant-speed lag. Keep a
        // margin for sudden stops and disagreement between the two sensors.
        const horizon = Math.min(.012, .85 / (2 * Math.PI * cutoff));
        const lead = Math.min(horizon * Math.min(speed, along), .018) * clamp((speed - .08) / .2);
        targetX += lead * gx / speed;
        targetY += lead * gy / speed;
      }
    }
    x = clamp(x + k * (targetX - x));
    y = clamp(y + k * (targetY - y));
    return { x, y };
  }

  return { motion, point };
}
