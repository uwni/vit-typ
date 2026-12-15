// The tablet draft, stage and speaker use the same geometry. Work on the
// last vertex only, even when a long stroke spans several SVG polylines.
export const INK_SCALE = 1000;
export const INK_VIEWBOX = `0 0 ${INK_SCALE} ${INK_SCALE}`;

const chunkSize = 128;

function append(line, { x, y }) {
  const vertex = line.ownerSVGElement.createSVGPoint();
  vertex.x = x * INK_SCALE;
  vertex.y = y * INK_SCALE;
  line.points.appendItem(vertex);
}

function adjustTip(line, { x, y }) {
  const tip = line.points.getItem(line.points.numberOfItems - 1);
  tip.x = x * INK_SCALE;
  tip.y = y * INK_SCALE;
}

// Smooth the interior sample with its two neighbours. Limit the correction
// to 1.5 viewBox units so a sparse sample or a corner can't pull it far.
function smooth(a, b, c) {
  const dx = (a.x + c.x - 2 * b.x) / 4, dy = (a.y + c.y - 2 * b.y) / 4;
  const scale = Math.min(1, .0015 / Math.hypot(dx, dy));
  return { x: b.x + scale * dx, y: b.y + scale * dy };
}

export function strokeWriter(base, newLine, copies) {
  let line, previous, last, pressure, weight = 1;
  return point => {
    const stationary = last && last.x === point.x && last.y === point.y;
    if (stationary && last.pressure === point.pressure) return base * weight;
    const pen = Number.isFinite(point.pressure);
    let start = last ?? point;
    if (pen && previous && !stationary) {
      start = smooth(previous, last, point);
      adjustTip(line, start);
      const copy = copies?.get(line);
      if (copy) adjustTip(copy, start);
    }

    // Neutral pressure keeps the selected width. Filter small fluctuations
    // and use overlapping, round-ended runs instead of a node per sample.
    let next = weight;
    if (pen) {
      const p = Math.max(0, Math.min(1, point.pressure));
      pressure = pressure == null ? p : pressure + .4 * (p - pressure);
      const target = 1 + 1.25 * (pressure - .5);
      if (Math.abs(target - weight) > .05) next = Math.round(target * 16) / 16;
    }
    if (stationary && next === weight) {
      last = point;
      return base * weight;
    }
    if (!line || next !== weight || line.points.numberOfItems >= chunkSize) {
      weight = next;
      line = newLine(base * weight);
      append(line, start);
      const copy = copies?.get(line);
      if (copy) append(copy, start);
    }
    // A repeated first point gives a tap a round cap.
    append(line, point);
    const copy = copies?.get(line);
    if (copy) append(copy, point);
    previous = stationary ? null : last;
    last = point;
    return base * weight;
  };
}
