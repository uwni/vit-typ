// The two speaker frames replay the main window's choice of deck and runtime.
// File origins can be opaque, so use a dedicated reply port in every mode.
export function requestPreview() {
  if (parent === window || !window.name.startsWith("vit-mirror")) return null;
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    const finish = (error, data) => {
      clearTimeout(timer);
      port1.close();
      if (error) reject(error);
      else resolve(data);
    };
    const timer = setTimeout(() => finish(new Error("Speaker preview timed out")), 5000);
    port1.onmessage = event => finish(null, event.data);
    port1.onmessageerror = () => finish(new Error("Invalid speaker preview"));
    try {
      const origin = location.protocol === "file:" ? "*" : location.origin;
      parent.opener.postMessage({ vit: "preview" }, origin, [port2]);
    } catch (error) { finish(error); }
  });
}

export function servePreviews(frames) {
  const send = async event => {
    if (event.data?.vit !== "preview" || !event.ports[0]) return;
    if (event.origin !== location.origin &&
        !(location.protocol === "file:" && (event.origin === "null" || event.origin === "file://"))) return;
    if (!frames.some(frame => frame.contentWindow === event.source)) return;
    const { source } = window.vitFrames;
    const port = event.ports[0];
    try {
      port.postMessage({
        player: document.getElementById("vit-player").dataset.playerRoot,
        base: source.baseURL?.href, credentials: source.credentials,
        files: await source.localFiles,
      });
    } finally { port.close(); }
  };
  window.addEventListener("message", send);
  return () => window.removeEventListener("message", send);
}
