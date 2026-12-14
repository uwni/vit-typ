// A file: page cannot fetch the SVGs next to it. Ask for the compiled
// directory once, retaining only files explicitly referenced by the deck.
export function localFiles(paths) {
  if (window.name.startsWith("vit-mirror") && parent !== window) {
    return { files: new Promise(resolve => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = event => { port1.close(); resolve(event.data); };
      parent.opener.postMessage({ vit: "files" }, "*", [port2]);
    }) };
  }

  let resolve;
  const files = new Promise(done => { resolve = done; });
  function chooseFolder(input) {
    const selected = new Map();
    for (const file of input) {
      const path = file.webkitRelativePath.replace(/^[^/]+\//, "");
      if (paths.has(path)) selected.set(path, file);
    }
    for (const path of paths) if (!selected.has(path)) return path;
    resolve(selected);
  }
  return { files, chooseFolder };
}
