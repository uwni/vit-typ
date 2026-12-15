// Local file helpers: normalize directory selections from <input webkitdirectory>,
// drag-and-drop DataTransferItem trees, File System Access API directory handles,
// and speaker-view mirror MessageChannel transfers.

export function normalizeRelPath(raw) {
  const cleaned = String(raw ?? "").replaceAll("\\", "/").replace(/^\/+/, "");
  const parts = cleaned.split("/").filter(Boolean);
  if (!parts.length || parts.some(part => part === "." || part === "..")) return null;
  return parts.join("/");
}

// Convert FileList from <input webkitdirectory> into Map<relativePath, File>,
// stripping the common top-level folder segment.
export function filesFromInput(fileList) {
  const map = new Map();
  for (const file of fileList ?? []) {
    const rel = (file.webkitRelativePath || file.name).replace(/^[^/\\]+[/\\]/, "");
    const path = normalizeRelPath(rel);
    if (path) map.set(path, file);
  }
  return map;
}

// Recursively read a FileSystemDirectoryHandle (Chrome/Edge showDirectoryPicker).
export async function filesFromDirectoryHandle(dirHandle) {
  const map = new Map();
  async function walk(handle, prefix) {
    for await (const [name, entry] of handle.entries()) {
      const next = prefix ? `${prefix}/${name}` : name;
      if (entry.kind === "file") {
        const path = normalizeRelPath(next);
        if (path) map.set(path, await entry.getFile());
      } else if (entry.kind === "directory") {
        await walk(entry, next);
      }
    }
  }
  await walk(dirHandle, "");
  return map;
}

// Recursively read a dropped DataTransferItemList using webkitGetAsEntry().
export async function filesFromDrop(dataTransfer) {
  const items = [...(dataTransfer?.items ?? [])];
  const entries = items.map(item => item.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return filesFromInput(dataTransfer?.files);
  const map = new Map();
  const readFile = entry => new Promise((resolve, reject) => entry.file(resolve, reject));
  const readBatch = reader => new Promise((resolve, reject) => reader.readEntries(resolve, reject));
  async function walk(entry, prefix) {
    if (entry.isFile) {
      const path = normalizeRelPath(prefix ? `${prefix}/${entry.name}` : entry.name);
      if (path) map.set(path, await readFile(entry));
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      let batch;
      while ((batch = await readBatch(reader)).length > 0) {
        const next = prefix ? `${prefix}/${entry.name}` : entry.name;
        for (const child of batch) await walk(child, next);
      }
    }
  }
  if (entries.length === 1 && entries[0].isDirectory) {
    // Strip the single dropped root folder name.
    const reader = entries[0].createReader();
    let batch;
    while ((batch = await readBatch(reader)).length > 0) {
      for (const child of batch) await walk(child, "");
    }
  } else {
    for (const entry of entries) await walk(entry, "");
  }
  return map;
}

export function requestMirrorFiles() {
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = event => { port1.close(); resolve(event.data); };
    parent.opener.postMessage({ vit: "files" }, "*", [port2]);
  });
}
