// A release is identified by the ordered SRI table embedded in online decks.
// Keep this order stable for decks compiled before release.json was introduced.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const assets = ["player.css", "player.js", "chrome.js", "remote.js"];
export const hash12 = content => createHash("sha256").update(content).digest("hex").slice(0, 12);

export function createRelease(files) {
  const integrity = Object.fromEntries(assets.map(name =>
    [name, "sha384-" + createHash("sha384").update(files[name]).digest("base64")]));
  return { files, integrity, id: hash12(JSON.stringify(integrity)) };
}

export function writeRelease(dir, { id, files }) {
  const release = join(dir, "runtime", id);
  mkdirSync(release, { recursive: true });
  for (const name of assets) writeFileSync(join(release, name), files[name]);
}

// Restore the exact shipped bytes, independently of today's bundler and OS.
// The working package can be newer than HEAD. Older packages are read from
// first-parent history, one release at a time, even on an empty build machine.
export function restoreReleases(dir, repo) {
  const git = (...args) => execFileSync("git", args, { cwd: repo, maxBuffer: 16 << 20 });
  if (git("rev-parse", "--is-shallow-repository").toString().trim() !== "false") {
    throw new Error("Online assets need full Git history. Run git fetch --unshallow before building.");
  }
  const seen = new Set();
  function restore(read, id, integrity) {
    if (typeof id !== "string" || !/^[a-f0-9]{12}$/.test(id)) throw new Error("Invalid runtime id");
    if (seen.has(id)) return;
    const files = Object.fromEntries(assets.map(name => [name, read("runtime/" + id + "/" + name)]));
    const release = createRelease(files);
    if (release.id !== id || (integrity !== undefined && !isDeepStrictEqual(integrity, release.integrity))) {
      throw new Error("Runtime integrity mismatch for " + id);
    }
    writeRelease(dir, release);
    seen.add(id);
  }
  function restorePackage(read) {
    const { id, integrity } = JSON.parse(read("release.json"));
    if (!integrity) throw new Error("Missing SRI table for " + id);
    restore(read, id, integrity);
  }

  restorePackage(name => readFileSync(join(repo, "typst/web", name)));
  for (const name of ["release.json", "release.txt"]) {
    const revisions = git("log", "--first-parent", "--format=%H", "--diff-filter=AM",
      "--", "typst/web/" + name).toString().trim();
    if (!revisions) continue;
    for (const revision of revisions.split("\n")) {
      const read = file => git("show", revision + ":typst/web/" + file);
      if (name === "release.txt") restore(read, read(name).toString().trim());
      else restorePackage(read);
    }
  }
}
