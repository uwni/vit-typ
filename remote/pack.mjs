/* Optional single-file export of an existing bundle for distribution.
   Typst already wrote both the presenter and the reusable controller. */
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

function embed(bundle) {
  const html = readFileSync(join(bundle, "index.html"), "utf8");
  const paths = new Set([...html.matchAll(/data-src="(frames\/[\d.]+\.svg)"/g)].map(match => match[1]));
  const pictures = html.match(/<script>const vitPictures = (.*?);<\/script>/);
  const loader = '<script id="vit-frames">';
  if (!paths.size || !pictures || !html.includes(loader))
    throw new Error("Recompile the deck with the vit package built from this branch.");
  for (const name of Object.values(JSON.parse(pictures[1])).flat()) {
    if (!/^[\w.-]+\.svg$/.test(name)) throw new Error("Invalid picture name");
    paths.add("assets/" + name);
  }
  const files = Object.fromEntries([...paths].map(path => [path, readFileSync(join(bundle, path), "utf8")]));
  const data = JSON.stringify(files).replaceAll("<", "\\u003c");

  return html.replace(loader, () => `<script id="vit-archive" type="application/json">${data}</script>${loader}`);
}

export async function pack(bundle = resolve(root, "examples/tutorial"), out = resolve(root, "dist/remote")) {
  const controller = join(out, "controller");
  mkdirSync(controller, { recursive: true });
  const app = readFileSync(join(bundle, "controller/app.js"), "utf8");
  const deck = embed(bundle).replace("</body>", () => `<script>${app}</script></body>`);
  writeFileSync(join(out, "deck.html"), deck);
  cpSync(join(bundle, "controller"), controller, { recursive: true });
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = await pack(process.argv[2] && resolve(process.argv[2]));
  console.log("Mac     ", join(out, "deck.html"));
  console.log("Remote  ", join(out, "controller/index.html"));
}
