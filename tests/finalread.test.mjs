// Wording a first-time reader would trip on, each kept from coming back. The page's own code cannot be run here (it needs a page), so where a
// fault was in how the page words something, its code is read.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { slotWord } from '../companion/lib/advisor.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (f) => readFileSync(`${root}${f}`, 'utf8');
// What the code says to a reader: its lines that are not comments.
const said = (f) => read(f).split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

test('a time the page does not have is never worded "NaN days ago"', () => {
  for (const f of ['web/stash.js', 'web/app.js']) assert.match(read(f), /if \(!iso \|\| Number\.isNaN\(Date\.parse\(iso\)\)\) return 'some time ago';/, f);
  // When a stash picture was taken may be missing: the gold and the counts are then said without it.
  const page = read('web/stash.js');
  assert.match(page, /\$\{s\.gold\.pictureAt \? `, seen \$\{esc\(age\(s\.gold\.pictureAt\)\)\}` : ''\}/);
  assert.match(page, /Tab \$\{tab\}\$\{xs\[0\]\.pictureAt \? `, seen \$\{esc\(age\(xs\[0\]\.pictureAt\)\)\}` : ''\}:/);
});

test('a piece wearable from the start says "any level", never "level any"', () => {
  const page = said('web/stash.js');
  assert.doesNotMatch(page, /level \$\{[^}]*'any'\}/);
  assert.match(page, /'Wearable at any level'/);
  assert.match(page, /'any level'/);
});

test('the alt gear tab has one name on the page', () => {
  for (const f of ['web/stash.js', 'web/armoury.js', 'web/app.js', 'web/index.html']) {
    assert.doesNotMatch(said(f), /alt gear box/i, f);
    assert.doesNotMatch(said(f), /The box is for/, f);
  }
});

test('a slot is named as a person would say it', () => {
  assert.equal(slotWord('Ring (right)'), 'right ring');
  assert.equal(slotWord('Ring (left)'), 'left ring');
  assert.equal(slotWord('Body Armour'), 'body armour');
  assert.equal(slotWord('Mana flask'), 'mana flask');
});

test('the attribute totals are said in words, a line marked as the guide\'s does not also open "Guide:", and the rule is called the page\'s', () => {
  const armoury = read('web/armoury.js');
  assert.doesNotMatch(armoury, /Start \$\{a\.parts\.start\.str\}\//);
  assert.match(armoury, /Strength, Dexterity and Intelligence in that order/);
  assert.match(armoury, /const untag = \(source, text\) => \(source === 'Guide' \? String\(text\)\.replace\(\/\^Guide: \/, ''\) : text\);/);
  assert.doesNotMatch(read('companion/lib/attributes.mjs'), /this project's own working out/);
});
