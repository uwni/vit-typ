/* A directory over HTTP, for a browser to open. A deck in the browser is a
   bundle (index.html and one SVG per frame), and its page reads the frames
   from the files beside it, which a browser allows only over HTTP(S): from
   file:// it refuses. Nothing here is specific to vit, and nothing is
   installed. Symbolic links are followed, so a page written into a directory
   of its own can be served beside a bundle's frames. */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".svg": "image/svg+xml", ".pdf": "application/pdf",
  ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png",
};

/* `url(path)` is where the browser finds `path` under the directory; close()
   stops serving. A path that leaves the directory is refused. */
export const serve = directory => new Promise((resolve, reject) => {
  const root = normalize(directory + sep);
  const server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    const file = normalize(join(root, path.endsWith("/") ? path + "index.html" : path));
    if (!file.startsWith(root)) { response.writeHead(403); response.end(); return; }
    try {
      const body = await readFile(file);
      response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
      response.end(body);
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
  server.on("error", reject);
  server.listen(0, "127.0.0.1", () => resolve({
    url: (path = "index.html") => `http://127.0.0.1:${server.address().port}/${path}`,
    close: () => new Promise(done => server.close(done)),
  }));
});
