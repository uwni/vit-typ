/* paths.js under Node: align() on a table of computed d values, each case the
   two (or three) inputs and what they must become. Every branch of merge()
   has a case: spellings (H/V against L, S against C, T against Q), a line
   against a curve (promotion, elevation), the empty subpath, the zero-length
   padding at Z / M / the end, and what cannot be aligned (an arc, a subpath
   count). Run: node tools/paths.mjs */
import { readFileSync } from 'node:fs';
const tweenPaths = new Function(readFileSync(new URL('../packages/tween/paths.js', import.meta.url), 'utf8') + '; return tweenPaths;')();
const path = commands => 'path("' + commands + '")';

const CASES = [
  ['same letters: untouched', [path('M 0 0 L 10 10'), path('M 0 0 L 20 5')], [path('M 0 0 L 10 10'), path('M 0 0 L 20 5')]],
  ['H against L: both L', [path('M 0 0 H 10'), path('M 0 0 L 10 5')], [path('M 0 0 L 10 0'), path('M 0 0 L 10 5')]],
  ['V against L: both L', [path('M 1 2 V 10'), path('M 1 2 L 3 4')], [path('M 1 2 L 1 10'), path('M 1 2 L 3 4')]],
  ['H against V: both L', [path('M 0 0 H 10'), path('M 0 0 V 10')], [path('M 0 0 L 10 0'), path('M 0 0 L 0 10')]],
  ['L against Q: the line as a quadratic with its control point at the middle', [path('M 0 0 L 10 20'), path('M 0 0 Q 1 1 10 20')], [path('M 0 0 Q 5 10 10 20'), path('M 0 0 Q 1 1 10 20')]],
  ['L against C: the line as a cubic with control points at a third and two thirds', [path('M 0 0 L 30 60'), path('M 0 0 C 1 1 2 2 30 60')], [path('M 0 0 C 10 20 20 40 30 60'), path('M 0 0 C 1 1 2 2 30 60')]],
  ['Q against C: the quadratic elevated', [path('M 0 0 Q 30 0 30 30'), path('M 0 0 C 1 1 2 2 30 30')], [path('M 0 0 C 20 0 30 10 30 30'), path('M 0 0 C 1 1 2 2 30 30')]],
  ['S against C: S written out with the reflected control point', [path('M 0 0 C 0 10 10 10 10 0 S 20 -10 20 0'), path('M 0 0 C 0 10 10 10 10 0 C 1 1 2 2 20 0')], [path('M 0 0 C 0 10 10 10 10 0 C 10 -10 20 -10 20 0'), path('M 0 0 C 0 10 10 10 10 0 C 1 1 2 2 20 0')]],
  ['S after a non-cubic: the reflection is the current point', [path('M 0 0 L 10 0 S 20 10 20 0'), path('M 0 0 L 10 0 C 1 1 2 2 20 0')], [path('M 0 0 L 10 0 C 10 0 20 10 20 0'), path('M 0 0 L 10 0 C 1 1 2 2 20 0')]],
  ['T against Q: T written out with the reflected control point', [path('M 0 0 Q 5 10 10 0 T 20 0'), path('M 0 0 Q 5 10 10 0 Q 1 1 20 0')], [path('M 0 0 Q 5 10 10 0 Q 15 -10 20 0'), path('M 0 0 Q 5 10 10 0 Q 1 1 20 0')]],
  ['T against L: the line as a quadratic, T written out', [path('M 0 0 Q 5 10 10 0 T 20 0'), path('M 0 0 Q 5 10 10 0 L 20 0')], [path('M 0 0 Q 5 10 10 0 Q 15 -10 20 0'), path('M 0 0 Q 5 10 10 0 Q 15 0 20 0')]],
  ['an empty subpath (typst-svg\'s M 0 0) dropped where the other side has none', [path('M 0 0 M 5 5 L 6 6'), path('M 5 5 L 7 7')], [path('M 5 5 L 6 6'), path('M 5 5 L 7 7')]],
  ['empty subpaths on both sides stay', [path('M 0 0 M 5 5 L 6 6'), path('M 0 0 M 5 5 L 7 7')], [path('M 0 0 M 5 5 L 6 6'), path('M 0 0 M 5 5 L 7 7')]],
  ['a segment more at the end: a zero-length copy at the other\'s current point', [path('M 0 0 L 1 1 L 2 2'), path('M 0 0 L 3 3')], [path('M 0 0 L 1 1 L 2 2'), path('M 0 0 L 3 3 L 3 3')]],
  ['a segment more before Z: padded before the close', [path('M 0 0 L 4 0 L 4 4 L 0 4 Z'), path('M 0 0 L 4 0 L 4 4 Z')], [path('M 0 0 L 4 0 L 4 4 L 0 4 Z'), path('M 0 0 L 4 0 L 4 4 L 4 4 Z')]],
  ['a segment more before the next subpath', [path('M 0 0 L 1 1 L 2 2 M 9 9 L 8 8'), path('M 0 0 L 1 1 M 9 9 L 8 8')], [path('M 0 0 L 1 1 L 2 2 M 9 9 L 8 8'), path('M 0 0 L 1 1 L 1 1 M 9 9 L 8 8')]],
  ['a curve more: the padding is a zero-length curve', [path('M 0 0 C 1 1 2 2 3 3 C 4 4 5 5 6 6'), path('M 0 0 C 1 1 2 2 3 3')], [path('M 0 0 C 1 1 2 2 3 3 C 4 4 5 5 6 6'), path('M 0 0 C 1 1 2 2 3 3 C 3 3 3 3 3 3')]],
  ['three states: the first absorbs, then all follow', [path('M 0 0 L 1 1'), path('M 0 0 H 1'), path('M 0 0 Q 1 1 2 2')], [path('M 0 0 Q 0.5 0.5 1 1'), path('M 0 0 Q 0.5 0 1 0'), path('M 0 0 Q 1 1 2 2')]],
  ['an arc against a line cannot be aligned', [path('M 0 0 A 5 5 0 0 1 10 0'), path('M 0 0 L 10 0')], null],
  ['a subpath count that differs cannot be aligned', [path('M 0 0 L 1 1 M 5 5 L 6 6'), path('M 0 0 L 1 1')], null],
  ['a value outside the grammar leaves every value as it is', [path('M 0 0 L 1 1'), 'none'], [path('M 0 0 L 1 1'), 'none']],
];

let bad = 0;
for (const [name, input, want] of CASES) {
  const got = tweenPaths.align(input);
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : '\n      got  ' + JSON.stringify(got) + '\n      want ' + JSON.stringify(want)));
}
console.log(bad ? bad + ' of ' + CASES.length + ' failed' : 'all ' + CASES.length + ' passed');
process.exit(bad ? 1 : 0);
