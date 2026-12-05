// The strings the page offers for the game's Highlight Items box, held to what the game was seen
// to do (companion/data/search-tried.json): a string with a no-break space in it matched nothing, the
// same string with an ordinary space worked, and the game dims what does not match.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { searchStrings, triedForm, vendorString } from '../companion/lib/stashsearch.mjs';
import { gameSearch } from '../web/stashfind.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const json = (f) => JSON.parse(readFileSync(`${root}${f}`, 'utf8'));
const read = (f) => readFileSync(`${root}${f}`, 'utf8');
const build = json('tests/fixtures/guides/test-fixture-mercenary/build.json');
const tried = json('companion/data/search-tried.json');
const NBSP = ' ';
const character = () => ({ name: 'Ashfall', class: 'Mercenary', level: 25, equipment: [], passives: { questRewards: [] } });

test('no string the page offers for the game holds a no-break space, though the guide\'s own text does', () => {
  assert.ok(build.brackets.some((b) => (b.summary || '').includes(NBSP)), 'the guide as imported carries them');
  const vendor = vendorString(build, null);
  assert.ok(!vendor.text.includes(NBSP), 'the vendor string as the page shows and copies it');
  assert.match(vendor.text, /^"!Item Class: \(One Hand Maces\|/);
  const { strings } = searchStrings(character(), build);
  assert.ok(strings.length >= 1);
  for (const s of strings) assert.ok(!/[  -​ 　]/.test(s.text), s.text);
  // The guide's pages show the same text, and its Copy button copies what is shown.
  assert.match(read('web/app.js'), /const regex = plainSpaces\(/);
});

test('what was tried in the game is written down, and a string is called tried only when its form was seen to work', () => {
  assert.ok(tried.worked.length >= 5);
  assert.ok(tried.worked.every((s) => !s.includes(NBSP)), 'a string with a no-break space matches nothing in game');
  for (const s of tried.worked) assert.equal(triedForm(s, tried), true, s);
  // One quoted term in a form that worked: a name, an item class, the guide's resistance term.
  assert.equal(triedForm('"Victory Charm"', tried), true);
  assert.equal(triedForm('"s: Boots"', tried), true);
  // Two terms together, an alternation in brackets and the anchors were each seen to leave the
  // right items undimmed.
  assert.equal(triedForm('"s: Boots" "movem"', tried), true);
  assert.equal(triedForm('"^\\+.*maximum Life$"', tried), true);
  assert.equal(triedForm('"s: (Helmets|Belts|Amulets)"', tried), true);
  // Still not seen: three terms together, and a sign no working string used.
  assert.equal(triedForm('"s: Rings" "mana" "life"', tried), false);
  assert.equal(triedForm('"a{2}"', tried), false);
  assert.equal(triedForm('"colou?r"', tried), false);
  assert.equal(triedForm('s: Rings', tried), false, 'a term with no quotes was never tried');
  const { strings } = searchStrings(character(), build);
  assert.deepEqual(strings.map((s) => [s.id, s.tried]), [['resistance', true], ['life', true], ['movement', true]]);
  assert.match(tried.notTried, /Three terms together/);
});

test('the search box\'s own string says whether its form was tried', () => {
  const ops = ['"', '!', '|', '(', ')', '[', ']', 'range', '\\d', '.', '*', '^', '$', '\\+'];
  const tried = searchStrings(character(), build).tried;
  assert.match(tried.effect, /dims every item that does not match/);
  assert.deepEqual(gameSearch({ terms: ['doom', 'whorl'] }, ops, tried), { text: '"doom" "whorl"', tried: true });
  assert.deepEqual(gameSearch({ terms: ['doom', 'whorl', 'ring'] }, ops, tried), { text: '"doom" "whorl" "ring"', tried: false });
  assert.deepEqual(gameSearch({ terms: ['whorl'] }, ops, tried), { text: '"whorl"', tried: true });
  assert.deepEqual(gameSearch({ cls: 'Rings', type: 'Rings' }, ops, tried), { text: '"s: Rings"', tried: true });
  assert.deepEqual(gameSearch({ terms: ['mana'], cls: 'Staves', type: 'Staves' }, ops, tried), { text: '"s: Staves" "mana"', tried: true });
  assert.equal(gameSearch({ terms: ['+5'] }, ops, tried).tried, true, 'an escaped plus was in a string that worked');
  assert.equal(gameSearch({ terms: ['a?'] }, [...ops, '\\?'], tried).tried, false, 'an escaped sign no working string used was not tried');
});

test('the page says what the game does with a string: it dims what does not match, and only an untried form carries a warning', () => {
  const page = read('web/stash.js');
  assert.doesNotMatch(page, /lights up every item/);
  assert.doesNotMatch(page, /It has not been tried in the game yet\./);
  assert.match(page, /dims every item/);
  assert.match(page, /has not been tried in the game yet/);
  assert.doesNotMatch(read('companion/lib/stashsearch.mjs').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n'), /Lights up/);
});
