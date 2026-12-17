import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderPlayerHtml } from "../web/build.mjs";
import { createRelease, restoreReleases, writeRelease } from "../web/releases.mjs";

const template = readFileSync(new URL("../web/player.html", import.meta.url), "utf8");
const loader = 'if (a < b && c) log("</script>", "$&", "{{credentials}}");';
for (const eol of ["\n", "\r\n"]) {
  const render = mode => renderPlayerHtml(mode, { loader, template: template.replace(/\r?\n/g, eol) });
  const standalone = render("standalone");
  const online = render("online");
  const hosted = render("hosted");
  for (const html of [standalone, online]) {
    assert.ok(html.includes('data-credentials="__VIT_CREDENTIALS__"'));
    assert.doesNotMatch(html, /data-app|src=/);
  }
  assert.deepEqual(standalone.match(/__VIT_\w+__/g),
    ["__VIT_CSS__", "__VIT_CREDENTIALS__", "__VIT_PLAYER__", "__VIT_CHROME__"]);
  assert.deepEqual(online.match(/__VIT_\w+__/g), ["__VIT_CREDENTIALS__", "__VIT_PLAYER_URL__"]);
  assert.ok(online.includes(loader.replace("</script>", "<\\/script>")));
  assert.equal(online.match(/<\/script>/gi).length, 1);
  assert.ok(hosted.includes('data-credentials="same-origin"') && hosted.includes("data-app"));
  for (const file of ["player.css", "player.js", "chrome.js"]) assert.ok(hosted.includes(file));
  assert.doesNotMatch(hosted, /__VIT_|<style|data-player-url/);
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
  console.log("Player templates, line endings, clean release restore, byte integrity and shallow history checks passed.");
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
