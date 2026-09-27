/* the cetz layer against several CeTZ versions.

   tools/cetz.typ is two pages per case: the canvas drawn with plain
   CeTZ, then the same canvas drawn with states. The claim is that the pair is
   pixel-identical, so the test is a compare with no fuzz at all. An element
   that lands a hair off shows up as a few hundred pixels.

     node tools/cetz.mjs              the versions in `tested`, newest patch of each
     node tools/cetz.mjs 0.4.1 0.5.2  the ones named

   Needs poppler (pdftoppm) and ImageMagick (magick compare), like verify.mjs.  */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const PACKAGE = join(ROOT, 'packages', 'tween', 'compat');   // where `tested` is declared
const TEST = join(HERE, 'cetz.typ');
const source = readFileSync(TEST, 'utf8');

/* the cases, by the comment that heads each one, so the output reads like the file */
const cases = [...source.matchAll(/^\/\/ ── (\d+)\. (.+?) ─+$/gm)].map(match => match[2].trim());

/* which versions: the ones named on the command line, else `tested` from the
   package, resolved against what is installed. A minor is a range, and its
   newest patch is the one worth checking. */
const CACHE = [join(homedir(), 'Library', 'Caches', 'typst'), join(homedir(), '.cache', 'typst'),
process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'typst')]
  .filter(Boolean).map(directory => join(directory, 'packages', 'preview', 'cetz')).find(existsSync);

const installed = CACHE ? readdirSync(CACHE).filter(version => /^\d+\.\d+\.\d+$/.test(version)) : [];
const newest = minor => installed
  .filter(version => version.startsWith('0.' + minor + '.'))
  .sort((first, second) => +first.split('.')[2] - +second.split('.')[2]).pop();

const versions = process.argv.slice(2).length ? process.argv.slice(2) : (() => {
  const layer = readFileSync(join(PACKAGE, 'cetz.typ'), 'utf8');
  const tested = (layer.match(/#let tested = \(([^)]*)\)/) || [, ''])[1]
    .split(',').map(entry => entry.trim()).filter(Boolean);
  return tested.map(minor => newest(minor) || `0.${minor}.0`);
})();

const scratch = mkdtempSync(join(tmpdir(), 'tween-cetz-'));
let bad = 0;

for (const version of versions) {
  /* the import has to be rewritten in place: test.typ imports lib.typ beside it,
     so the copy under test has to live in the package too */
  const copy = join(HERE, `.cetz-${version}.typ`);
  const pdf = join(scratch, `${version}.pdf`);
  try {
    writeFileSync(copy, source.replace(/@preview\/cetz:\d+\.\d+\.\d+/g, `@preview/cetz:${version}`));
    try {
      execFileSync('typst', ['compile', '--root', ROOT, copy, pdf], { stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (error) {
      console.log(`cetz ${version}: ✗ does not compile\n${String(error.stderr).trim().split('\n').slice(0, 6).map(line => '   ' + line).join('\n')}`);
      bad++;
      continue;
    }
    execFileSync('pdftoppm', ['-png', '-r', '150', pdf, join(scratch, version)]);
    const pages = readdirSync(scratch).filter(file => file.startsWith(version + '-')).sort();
    console.log(`cetz ${version}:`);
    for (let pair = 0; pair < pages.length / 2; pair++) {
      const [plain, stated] = [pages[2 * pair], pages[2 * pair + 1]].map(file => join(scratch, file));
      let differing = 'n/a';
      try {
        execFileSync('magick', ['compare', '-metric', 'AE', plain, stated, 'null:'], { stdio: ['ignore', 'ignore', 'pipe'] });
        differing = '0';
      } catch (error) { differing = String(error.stderr).trim().split(' ')[0]; }
      const ok = differing === '0';
      if (!ok) bad++;
      console.log(`   ${ok ? '✓' : '✗'} ${cases[pair] ?? 'case ' + (pair + 1)}${ok ? '' : `: ${differing} pixels differ (${plain}, ${stated})`}`);
    }
  } finally {
    rmSync(copy, { force: true });
  }
}

if (!bad) rmSync(scratch, { recursive: true, force: true });
console.log(bad
  ? `\n${bad} failure${bad > 1 ? 's' : ''}; the renders are in ${scratch}`
  : `\npixel-identical on ${versions.join(', ')}`);
process.exit(bad ? 1 : 0);
