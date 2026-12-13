// A file: page cannot fetch the SVGs next to it. Ask for the compiled
// directory once, retaining only files explicitly referenced by the deck.
export function localFiles(paths) {
  if (window.name.startsWith("vit-mirror") && parent !== window) {
    return new Promise(resolve => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = event => { port1.close(); resolve(event.data); };
      parent.opener.postMessage({ vit: "files" }, "*", [port2]);
    });
  }

  const folder = decodeURIComponent(location.pathname.split("/").at(-2) || "");
  const panel = document.body.appendChild(document.createElement("dialog"));
  panel.className = "vit-local";
  panel.innerHTML = `<b>vit</b>
    <h1>Open this deck</h1>
    <p>Choose the folder containing this page so the browser can read the slides locally.</p>
    <input type="file" webkitdirectory hidden>
    <button type="button"></button>
    <p role="status"></p>`;
  const input = panel.querySelector("input");
  const button = panel.querySelector("button");
  button.textContent = folder ? "Choose “" + folder + "”" : "Choose deck folder";
  button.onclick = () => input.click();
  panel.oncancel = event => event.preventDefault();
  panel.showModal();
  return new Promise(resolve => {
    input.onchange = () => {
      const selected = new Map();
      for (const file of input.files) {
        const path = file.webkitRelativePath.replace(/^[^/]+\//, "");
        if (paths.has(path)) selected.set(path, file);
      }
      input.value = "";
      if (selected.size !== paths.size) {
        panel.querySelector("[role=status]").textContent =
          "Missing " + [...paths].find(path => !selected.has(path)) + ". Choose the folder containing index.html.";
        return;
      }
      panel.close();
      panel.remove();
      resolve(selected);
    };
  });
}
