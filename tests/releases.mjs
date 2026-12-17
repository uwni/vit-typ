import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderPlayerHtml } from "../web/build.mjs";
import { createRelease, restoreReleases, writeRelease } from "../web/releases.mjs";

const template = readFileSync(new URL("../web/player.html", import.meta.url), "utf8");
for (const eol of ["\n", "\r\n"]) {
  for (const head of ["", '<style id="vit-style">/* css */</style>']) {
    const html = renderPlayerHtml(head, "BODY", "omit", template.replace(/\r?\n/g, eol));
    assert.ok(html.includes(head) && html.includes("BODY") && html.includes('data-credentials="omit"'));
    assert.ok(!html.includes("__"));
  }
}

const scratch = mkdtempSync(join(tmpdir(), "vit-releases-"));
const repo = join(scratch, "source"), pkg = join(repo, "typst/web");
const out = join(scratch, "out");
mkdirSync(pkg, { recursive: true });
const git = (...args) => execFileSync("git", [
  "-c", "user.email=tests@localhost", "-c", "user.name=vit", "-c", "core.autocrlf=false",
  "-c", "commit.gpgsign=false", "-c", "core.hooksPath=" + scratch, ...args,
], { cwd: repo });
function build(value, legacy = false) {
  const files = { "player.css": "css\n", "player.js": value, "chrome.js": "chrome", "remote.js": "remote" };
  const release = createRelease(files);
  const { id, integrity } = release;
  rmSync(pkg, { recursive: true, force: true });
  writeRelease(pkg, release);
  if (legacy) writeFileSync(join(pkg, "release.txt"), id);
  else writeFileSync(join(pkg, "release.json"), JSON.stringify({ id, integrity }));
  return release;
}

try {
  git("init", "--quiet");
  const releases = [];
  for (const tag of ["legacy", "published"]) {
    releases.push(build(tag, tag === "legacy"));
    git("add", "typst/web");
    git("commit", "--quiet", "-m", tag);
  }
  const current = build("working");
  restoreReleases(out, repo);
  for (const { id, files } of [...releases, current]) {
    for (const [name, bytes] of Object.entries(files)) {
      assert.equal(readFileSync(join(out, "runtime", id, name), "utf8"), bytes);
    }
  }
  writeFileSync(join(pkg, "runtime", current.id, "player.css"), "css\r\n");
  assert.throws(() => restoreReleases(out, repo), /integrity mismatch/);
  writeFileSync(join(pkg, "release.json"), JSON.stringify({ id: current.id }));
  assert.throws(() => restoreReleases(out, repo), /Missing SRI/);
  const shallow = join(scratch, "shallow");
  git("clone", "--quiet", "--no-local", "--depth=1", repo, shallow);
  assert.throws(() => restoreReleases(out, shallow), /unshallow/);
  console.log("HTML line endings, clean release restore, byte integrity and shallow history checks passed.");
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
