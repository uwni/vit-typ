// Frame links are relative to the SVG, note links to the bundle root.
// A virtual origin works across HTTP, local folders and speaker popups.
const origin = "https://vit.local";

// One model per build. The rail and the player share the same flattened
// positions, including the steps inside each frame.
export function createModel(manifest, notes) {
  const groups = [], groupOfFrame = [], positions = [], deckStart = [], steps = [];
  const frameOfFile = new Map();
  for (const page of manifest.pages) {
    const index = groups.length, from = groupOfFrame.length;
    const group = { index, title: page.title.trim(), from, to: from + page.frames.length, positions: [] };
    for (const frame of page.frames) {
      const number = groupOfFrame.length;
      frameOfFile.set(new URL(frame.src, origin).pathname, number);
      groupOfFrame.push(index);
      deckStart.push(positions.length);
      steps.push(frame.steps);
      for (let at = 0; at <= frame.steps; at++) {
        const position = { frame: number, at, index: positions.length };
        group.positions.push(position);
        positions.push(position);
      }
    }
    groups.push(group);
  }

  const frameForLink = (href, page) => {
    try {
      const target = new URL(href, page ? new URL(page, origin) : origin);
      if (target.origin === origin) return frameOfFile.get(target.pathname);
    } catch { /* Invalid URLs stay with the browser. */ }
  };
  const groupAt = frame => groups[groupOfFrame[frame]];
  const positionIndex = (frame, step) => deckStart[frame] + step;
  const label = (frame, step) => {
    const group = groupAt(frame);
    const offset = positionIndex(frame, step) - deckStart[group.from];
    return (group.index + 1) + (group.positions.length > 1 ? `.${offset + 1}` : "");
  };
  const progress = (frame, step) =>
    `${positions.length < 2 ? 100 : positionIndex(frame, step) / (positions.length - 1) * 100}%`;
  const noteOf = frame => notes.get(groupOfFrame[frame]) ?? "";
  const clamp = frame => Math.max(0, Math.min(frame, steps.length - 1));
  const stepCount = frame => steps[frame] || 0;

  return { manifest, groups, groupOfFrame, groupAt, positions, steps, positionIndex,
    label, progress, noteOf, clamp, stepCount, frameForLink };
}
