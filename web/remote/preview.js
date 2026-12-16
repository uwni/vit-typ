// A static thumbnail, like the rail. Put each lifted region back in page
// coordinates and select the requested step on the copy, never on stage.
export async function preview(index, step) {
  const frames = window.vitFrames;
  await frames.need(index);
  if (frames.disposed) return;
  const page = window.vit.deck.querySelectorAll(".vit-page")[index];
  const svg = page.querySelector(":scope > svg").cloneNode(true);
  for (const mark of page.querySelectorAll("[data-vit-at]")) {
    const source = mark.querySelector(":scope > svg");
    if (!source) continue;
    const region = source.cloneNode(true);
    const [x, y] = mark.dataset.vitAt.split(" ");
    region.setAttribute("x", x);
    region.setAttribute("y", y);
    region.style.overflow = "visible";
    svg.append(region);
  }
  for (const box of window.tween.boxes(svg)) {
    const states = window.tween.states(box);
    const shown = window.tween.plays(box) ? 0 : Math.min(step, states.length - 1);
    states.forEach((state, i) => { state.style.display = i === shown ? "inline" : "none"; });
  }

  const { width, height } = svg.viewBox.baseVal;
  const scale = Math.min(960 / width, 800 / height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  svg.setAttribute("width", canvas.width);
  svg.setAttribute("height", canvas.height);
  const source = new XMLSerializer().serializeToString(svg);
  const image = new Image();
  image.src = URL.createObjectURL(new Blob([source], { type: "image/svg+xml" }));
  try {
    await image.decode();
    canvas.getContext("2d").drawImage(image, 0, 0);
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally { URL.revokeObjectURL(image.src); }
}
