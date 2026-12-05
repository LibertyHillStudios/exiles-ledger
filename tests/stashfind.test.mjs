// Finding things in the stash (web/stashfind.js): the search across every tab and the report of
// one item type. The rules are plain functions with no page in them, so they are run here as the
// page runs them. Every item below is made up.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { find, gameSearch, indexItems, insideOf, ordered, split, statsOf, typesOf, words } from '../web/stashfind.js';
import { emptyStash, groupOf, keep, typeOf } from '../companion/lib/stash.mjs';
import { parseItemText } from '../companion/lib/itemtext.mjs';
import { wordingIndex } from '../companion/lib/hoverreader.mjs';
import { startTestServer } from '../tools/test-server.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const entry = (key, o) => ({ key, worn: null, name: '', rarity: 'Rare', type: o.itemClass, group: 'Weapons', requirements: {}, lines: [], place: { kind: 'tab', tab: 1, cell: { col: 0, row: 0, w: 1, h: 1 } }, ...o });
const ENTRIES = [
  entry('staff1', { name: 'Gale Song', base: 'Ashen Staff', itemClass: 'Staves', requirements: { level: 12 }, lines: ['+30% to Fire Resistance', '+12 to maximum Mana'], place: { kind: 'tab', tab: 2, cell: { col: 4, row: 2, w: 2, h: 4 } } }),
  entry('staff2', { name: 'Brood Call', base: 'Gelid Staff', itemClass: 'Staves', requirements: { level: 4 }, lines: ['+18% to Fire Resistance', 'Adds 3 to 9 Cold Damage'] }),
  entry('staff3', { name: '', base: 'Voltaic Staff', itemClass: 'Staves', rarity: 'Normal', requirements: { level: 4 } }),
  entry('boots', { name: 'Dusk Stride', base: 'Lizardscale Boots', itemClass: 'Boots', group: 'Armour and off-hand', requirements: { level: 33 }, lines: ['20% increased Movement Speed', '+41% to Fire Resistance'], place: { kind: 'bag', tab: null, cell: { col: 1, row: 0, w: 2, h: 2 } } }),
  entry('orb', { base: 'Orb of Transmutation', rarity: 'Currency', itemClass: 'Stackable Currency', type: 'Currency', group: 'Currency and augments', stackSize: { have: 37, max: 40 }, place: { kind: 'unknown', label: 'place not known' } }),
  entry('copied', { name: 'Hate Loop', base: 'Iron Ring', itemClass: 'Rings', group: 'Jewellery', lines: ['+25 to Spirit'], place: { kind: 'unknown', label: 'place not known' } }),
  entry('short', { name: 'Old Hat', base: 'Brimmed Helm', itemClass: 'Helmets', group: 'Armour and off-hand', lines: ['+9 to Spirit'] }),
  entry('odd', { base: 'Strange Thing', rarity: 'Normal', itemClass: null, type: 'Other', group: 'Other' }),
  { ...entry('worn', { name: 'Worn Band', base: 'Iron Ring', itemClass: 'Rings', group: 'Jewellery' }), worn: 'ring' },
];
const placeOf = (e) => ({ areaId: e.place.kind === 'tab' ? `tab ${e.place.tab}` : e.place.kind === 'bag' ? 'bag' : null, text: e.place.kind === 'tab' ? `Tab ${e.place.tab}` : e.place.kind });
const items = () => indexItems(ENTRIES, placeOf);
const keys = (r) => r.found.map((f) => f.item.key);

test('what the player types is taken as words that must all be found, and a phrase in quotes as one', () => {
  assert.deepEqual(words('  Fire   RES '), ['fire', 'res']);
  assert.deepEqual(words('"fire resistance" staff'), ['fire resistance', 'staff']);
  assert.deepEqual(words('"unclosed phrase'), ['unclosed phrase']);
  assert.deepEqual(words(''), []);
});

test('a search looks at every item the player holds (not what the player wears) by name, base, type, rarity and its modifier lines', () => {
  const all = items();
  assert.equal(all.length, ENTRIES.length - 1, 'the worn ring is not in the stash');
  assert.deepEqual(keys(find(all, { q: 'gale' })), ['staff1'], 'by name');
  assert.deepEqual(keys(find(all, { q: 'STAFF' })), ['staff1', 'staff2', 'staff3'], 'by base, whatever the capitals');
  assert.deepEqual(keys(find(all, { q: 'staves' })), ['staff1', 'staff2', 'staff3'], 'by type');
  assert.deepEqual(keys(find(all, { q: 'currency' })), ['orb'], 'by type as the page names it');
  assert.deepEqual(keys(find(all, { q: 'normal' })), ['staff3', 'odd'], 'by rarity');
  assert.deepEqual(keys(find(all, { q: 'fire resistance' })), ['staff1', 'staff2', 'boots'], 'by the words of a modifier line');
  assert.deepEqual(keys(find(all, { q: 'spirit' })), ['copied', 'short'], 'an item the player copied and one known by name and modifiers only are searched on what is known');
  assert.deepEqual(keys(find(all, { q: 'fire staff' })), ['staff1', 'staff2'], 'every word must be found, each wherever it is');
  assert.deepEqual(keys(find(all, { q: '"fire staff"' })), [], 'a phrase is found only whole');
  assert.deepEqual(keys(find(all, { q: 'zzz' })), []);
  assert.deepEqual(keys(find(all, { q: 'istance' })), [], 'a word is found where a word begins: "res" finds Resistance, not Presence');
  assert.deepEqual(keys(find(all, { q: '+30' })), ['staff1'], 'a number with its sign');
  assert.deepEqual(keys(find(all, { q: '' })), [], 'nothing typed and no type chosen finds nothing');
  // The line that made an item match is shown with it; an item found by its name shows none.
  const fire = find(all, { q: 'fire res' });
  assert.equal(fire.found[0].line, '+30% to Fire Resistance');
  assert.equal(find(all, { q: 'gale' }).found[0].line, null);
  // Each word the player typed is shown where it was found: two words found in two different lines show both lines.
  assert.deepEqual(find(all, { q: 'fire mana' }).found[0].lines, ['+30% to Fire Resistance', '+12 to maximum Mana']);
  assert.deepEqual(find(all, { q: 'fire res' }).found[0].lines, ['+30% to Fire Resistance'], 'one line that holds both words is shown once');
  assert.deepEqual(find(all, { q: 'gale' }).found[0].lines, []);
  // A match in the name comes before one only in a line.
  assert.deepEqual(keys(find(all, { q: 'song' })), ['staff1']);
  const named = indexItems([entry('ward', { name: 'Spirit Ward', base: 'Iron Ring', itemClass: 'Rings' })], placeOf)[0];
  assert.deepEqual(keys(find([...all, named], { q: 'spirit' })), ['ward', 'copied', 'short'], 'given last, found by its name, shown first');
});

test('one type gives every item of it, a search can be narrowed to it, and the types offered are the ones the player holds', () => {
  const all = items();
  assert.deepEqual(keys(find(all, { type: 'Staves' })), ['staff2', 'staff3', 'staff1'], 'by the level it can be worn at, then by name');
  assert.deepEqual(keys(find(all, { type: 'Staves', q: 'fire' })), ['staff1', 'staff2']);
  assert.deepEqual(typesOf(all), [
    { group: 'Weapons', types: [{ type: 'Staves', count: 3 }] },
    { group: 'Armour and off-hand', types: [{ type: 'Boots', count: 1 }, { type: 'Helmets', count: 1 }] },
    { group: 'Jewellery', types: [{ type: 'Rings', count: 1 }] },
    { group: 'Currency and augments', types: [{ type: 'Currency', count: 1 }] },
    { group: 'Other', types: [{ type: 'Other', count: 1 }] },
  ], 'only what the player holds, each with its count; what the data cannot name is under Other, last');
});

test('a type can be put in order by one stat compared only with itself', () => {
  const staves = find(items(), { type: 'Staves' });
  const stats = statsOf(staves.found);
  assert.deepEqual(stats, [{ key: '+#% to fire resistance', label: '+#% to Fire Resistance', count: 2 }], 'a stat is offered when two or more of the items have it');
  assert.deepEqual(ordered(staves.found, 'stat:+#% to fire resistance').map((f) => [f.item.key, f.value]), [['staff1', 30], ['staff2', 18], ['staff3', null]], 'most first, and the ones without it last');
  assert.deepEqual(ordered(staves.found, 'name').map((f) => f.item.key), ['staff2', 'staff1', 'staff3'], 'by name; one with no name by its base');
  assert.deepEqual(ordered(staves.found, 'level').map((f) => f.item.key), ['staff2', 'staff3', 'staff1']);
});

test('the words found are marked in what is shown', () => {
  assert.deepEqual(split('+30% to Fire Resistance', ['fire', 'res']), [['+30% to ', false], ['Fire', true], [' ', false], ['Res', true], ['istance', false]]);
  assert.deepEqual(split('Fire Res', ['fire', 'fire r']), [['Fire R', true], ['es', false]], 'marks that touch are one mark');
  assert.deepEqual(split('Allies in your Presence', ['res']), [['Allies in your Presence', false]], 'a word is found where a word begins');
  assert.deepEqual(split('Gale Song', []), [['Gale Song', false]]);
  assert.deepEqual(split('a <b>', ['<']), [['a ', false], ['<', true], ['b>', false]], 'the text is handed back as it is: the page escapes it');
});

test('the same search as a string for the game\'s own Highlight Items box, where the guide\'s syntax can say it', () => {
  // With nothing known of what was tried in the game, no string is called tried (tests/gamesearch.test.mjs holds the rest).
  const ops = ['"', '!', '(', '|', ')', '[', ']', '.', 'range', '\\d', '*', '^', '\\+', '$'];
  assert.deepEqual(gameSearch({ terms: ['fire res'], cls: null }, ops), { text: '"fire res"', tried: false });
  assert.deepEqual(gameSearch({ terms: ['fire', 'movem'], cls: 'Boots' }, ops), { text: '"s: Boots" "fire" "movem"', tried: false });
  assert.deepEqual(gameSearch({ terms: [], cls: 'Staves' }, ops), { text: '"s: Staves"', tried: false });
  assert.deepEqual(gameSearch({ terms: ['+30'], cls: null }, ops), { text: '"\\+30"', tried: false }, 'a character the game\'s search reads as a sign is written the way the guide writes it');
  assert.match(gameSearch({ terms: ['a{2}'], cls: null }, ops).why, /cannot/);
  assert.match(gameSearch({ terms: ['say "x"'], cls: null }, ops).why, /cannot/);
  assert.match(gameSearch({ terms: ['fire'], cls: null }, null).why, /No guide/);
  assert.match(gameSearch({ terms: ['fire'], cls: undefined, type: 'Essences' }, ops).why, /Essences/, 'a type the game has no word for is said, not guessed');
  assert.equal(gameSearch({ terms: [], cls: null }, ops), null);
});

test('every item is given the game\'s own class as its type, and what the data does not know is Other', () => {
  const wording = wordingIndex(join(root, 'companion/data/wording.json'));
  assert.deepEqual([typeOf({ base: 'Ashen Staff', itemClass: 'Staves' }), groupOf({ base: 'Ashen Staff', itemClass: 'Staves' }, wording)], ['Staves', 'Weapons']);
  assert.deepEqual([typeOf({ base: 'Iron Ring', itemClass: 'Rings' }), groupOf({ base: 'Iron Ring', itemClass: 'Rings' }, wording)], ['Rings', 'Jewellery']);
  assert.deepEqual([typeOf({ base: 'Rusted Cuirass', itemClass: 'Body Armours' }), groupOf({ base: 'Rusted Cuirass', itemClass: 'Body Armours' }, wording)], ['Body Armours', 'Armour and off-hand']);
  assert.deepEqual([typeOf({ base: 'Orb of Transmutation', itemClass: 'Stackable Currency' }), groupOf({ base: 'Orb of Transmutation', itemClass: 'Stackable Currency' }, wording)], ['Currency', 'Currency and augments']);
  assert.deepEqual([typeOf({ base: 'Lesser Essence of Insulation', itemClass: 'Stackable Currency' }), typeOf({ base: 'Lesser Body Rune', itemClass: 'Augment' })], ['Essences', 'Runes']);
  assert.deepEqual([typeOf({ base: 'Uncut Skill Gem', itemClass: 'Uncut Skill Gems' }), groupOf({ base: 'Uncut Skill Gem', itemClass: 'Uncut Skill Gems' }, wording)], ['Uncut Skill Gems', 'Gems']);
  assert.deepEqual([typeOf({ base: 'Silver Charm', itemClass: 'Charms' }), groupOf({ base: 'Silver Charm', itemClass: 'Charms' }, wording)], ['Charms', 'Flasks and charms']);
  assert.deepEqual([typeOf({ base: 'Strange Thing', itemClass: null }), groupOf({ base: 'Strange Thing', itemClass: null }, wording)], ['Other', 'Other']);
  assert.equal(groupOf({ base: 'Hale Lapis Amulet of the Narwhal', itemClass: 'Amulets' }, wording), 'Jewellery', 'a magic item whose base was not told from its name is still with its class');
});

const call = (url) => fetch(url).then((r) => r.json());
test('the server hands every item its type, its group and the lines a search reads', async () => {
  const copy = 'Item Class: Rings\nRarity: Rare\nHate Loop\nIron Ring\n--------\nRequires: Level 12\n--------\nItem Level: 18\n--------\n+25 to Spirit\n+11 to Strength\n';
  const stashFile = emptyStash();
  keep(stashFile, { text: copy, parsed: parseItemText(copy), at: new Date().toISOString(), via: 'copied in game' });
  const server = await startTestServer({ prepare: (dataDir) => writeFileSync(join(dataDir, 'stash.json'), JSON.stringify(stashFile)) });
  try {
    const { stash } = await call(`${server.url}api/state`);
    const ring = stash.entries.find((e) => e.name === 'Hate Loop');
    assert.ok(ring, 'the copied ring is in the stash');
    assert.deepEqual([ring.type, ring.group], ['Rings', 'Jewellery']);
    assert.deepEqual(ring.lines, ['+25 to Spirit', '+11 to Strength']);
    assert.ok(stash.entries.every((e) => typeof e.type === 'string' && typeof e.group === 'string'));
  } finally { await server.stop(); }
});

test('the page keeps the search bar out of what is drawn again, lights the tabs, and sends nothing the player types anywhere', () => {
  const js = readFileSync(join(root, 'web/stash.js'), 'utf8');
  // The bar is made once; a new state redraws only what is under it, so the words and the cursor stay.
  assert.match(js, /if \(!\$\('stFinder'\)\) body\.innerHTML = /);
  assert.match(js, /rest\.innerHTML = `\$\{tabsPanel\(s\)\}\$\{status\(s\)\}/);
  // Rows move in only when the list is a new one, never on each letter typed (a list that blinks out while the player types reads as broken).
  assert.match(js, /const sig = `\$\{finder\.type\}\|\$\{finder\.order\}`;/);
  // The found items stay lit in the tabs, and the rest dim.
  assert.match(js, /board\.classList\.toggle\('finding', on\)/);
  assert.match(js, /el\.classList\.toggle\('hit', on && keys\.has\(el\.dataset\.item\)\)/);
  // The keys: "/" to the box, the arrows and Enter through the found items, Escape clears.
  for (const key of ["e.key !== '/'", "e.key === 'ArrowDown'", "e.key === 'Enter'", "e.key === 'Escape'"]) assert.ok(js.includes(key), key);
  assert.match(js, /Nothing in your stash matches\./);
  // What is found is worked out on the page from what it already holds: the finder asks no address for anything.
  const rules = readFileSync(join(root, 'web/stashfind.js'), 'utf8');
  assert.doesNotMatch(rules, /fetch\(|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|document\.cookie/);
  const part = js.slice(js.indexOf('// ---- finding things'), js.indexOf('function render(state)'));
  assert.ok(part.length > 2000);
  assert.doesNotMatch(part, /fetch\(|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|document\.cookie/);
});

test('a found item always shows what made it match: a line, or its type, or its rarity', () => {
  const all = items();
  // "normal" is nowhere in Voltaic Staff's name or lines: it is its rarity, and the result says so.
  const normal = find(all, { q: 'normal' }).found.find((f) => f.item.key === 'staff3');
  assert.deepEqual([normal.lines, normal.shows], [[], ['rarity']]);
  // A word found in a modifier line shows the line, even when the rarity or type would match too.
  const magic = indexItems([entry('m1', { name: '', base: 'Ashen Staff of Magma', rarity: 'Magic', itemClass: 'Staves', lines: ['+147 to maximum Mana'] }), entry('m2', { name: '', base: 'Gelid Staff', rarity: 'Magic', itemClass: 'Staves', lines: ['Adds 1 to 4 Cold Damage'] })], placeOf);
  const ma = find(magic, { q: 'ma', type: 'Staves' });
  assert.deepEqual(ma.found.map((f) => [f.item.key, f.lines, f.shows]), [['m1', [], []], ['m2', [], ['rarity']]], 'named in the base; and the one found only by its rarity says rarity');
  const mana = find(magic, { q: 'maximum' }).found[0];
  assert.deepEqual([mana.lines, mana.shows], [['+147 to maximum Mana'], []]);
  // By type.
  const staves = find(all, { q: 'staves' }).found[0];
  assert.deepEqual(staves.shows, ['type']);
  // Nothing typed (a type's report): nothing to show.
  assert.deepEqual(find(all, { type: 'Staves' }).found[0].shows, []);
  // The page prints it: the rarity word when that is what matched, the type even inside one type's report.
  const page = readFileSync(`${root}web/stash.js`, 'utf8');
  assert.match(page, /f\.shows\.includes\('rarity'\) \? it\.rarity : null/);
  assert.match(page, /finder\.type && !f\.shows\.includes\('type'\) \? null : it\.type/);
});

test('the stats a type can be ordered by are named in the game\'s own words, a # where the number goes', () => {
  const found = find(indexItems([
    entry('a', { base: 'A', itemClass: 'Staves', lines: ['Gain 39% of Damage as Extra Lightning Damage', '+147 to maximum Mana', 'Adds 3 to 9 Cold Damage', '23% increased Cast Speed', 'Grants Skill: Level 10 Solar Orb'] }),
    entry('b', { base: 'B', itemClass: 'Staves', lines: ['Gain 18% of Damage as Extra Lightning Damage', '+114 to maximum Mana', 'Adds 1 to 4 Cold Damage', '(10-15)% increased Cast Speed', 'Grants Skill: Level 7 Solar Orb'] }),
  ], placeOf), { type: 'Staves' }).found;
  const labels = statsOf(found).map((x) => x.label).sort();
  assert.deepEqual(labels, ['#% increased Cast Speed', '+# to maximum Mana', 'Adds # to # Cold Damage', 'Gain #% of Damage as Extra Lightning Damage', 'Grants Skill: Level # Solar Orb']);
  for (const l of labels) assert.doesNotMatch(l, /\s%|^%|\s{2}|\(\)/, `a hole where a number was: ${l}`);
  // The order still works by the same stat.
  assert.deepEqual(ordered(found, `stat:${statsOf(found).find((x) => x.label === '+# to maximum Mana').key}`).map((f) => f.value), [147, 114]);
});

test('an item\'s panel says one thing about selling it, and where it is reads as a sentence', () => {
  const page = readFileSync(`${root}web/stash.js`, 'utf8');
  assert.doesNotMatch(page, /It is worth keeping, but the alt gear tab has no room for it/);
  assert.match(page, /It would suit a new character, but the alt gear tab has no room for it/);
  // "Tab 1, row 9, column 11 · seen there 3 hours ago", never "TAB 1 seen there".
  assert.match(page, /\$\{placeTag\(e\.place\)\}\$\{cell\}<span> · \$\{esc\(how\)\}<\/span>/);
});

test('one opened tab names what is in it, by type, in the order its picture reads', () => {
  const of = new Map(ENTRIES.map((e) => [e.key, e]));
  const entryOf = (k) => of.get(k);
  // A plain tab: read along each row, top row first. A type comes where its first item does.
  const tab = { items: [{ key: 'boots', col: 6, row: 0 }, { key: 'staff2', col: 0, row: 3 }, { key: 'staff1', col: 2, row: 0 }], loose: ['short'] };
  assert.deepEqual(insideOf(tab, entryOf).map((g) => [g.type, g.n, g.items.map((i) => i.key)]), [['Staves', 2, ['staff1', 'staff2']], ['Boots', 1, ['boots']], ['Helmets', 1, ['short']]]);
  // A key the list no longer holds is left out, and a tab with nothing known names nothing.
  assert.deepEqual(insideOf({ items: [{ key: 'gone', col: 0, row: 0 }], loose: [] }, entryOf), []);
  // The page draws the names only beside a tab opened by itself.
  const page = readFileSync(`${root}web/stash.js`, 'utf8');
  assert.match(page, /tabGrid\(a, byKey, s, shown\.length === 1\)/);
  assert.match(page, /\$\{alone \? inside\(a, byKey\) : ''\}/);
});

test('a comparison never lists a gain under "Against it", and a tab\'s line sits under its name', () => {
  const page = readFileSync(`${root}web/stash.js`, 'utf8');
  assert.doesNotMatch(readFileSync(`${root}companion/lib/advisor.mjs`, 'utf8'), /Against it/);
  assert.doesNotMatch(readFileSync(`${root}web/armoury.js`, 'utf8'), /Against it/);
  // The panel already says "Compared with what you wear (...)": the same numbers are not said twice.
  assert.match(page, /pick\.reasons\.filter\(\(r\) => !\(pick\.differences\.length && isComparison\(r\)\)\)/);
  const css = readFileSync(`${root}web/stash.css`, 'utf8');
  assert.match(css, /\.st-area header \{ display: block;/);
});

test('a found item is lit the same in its tab whether or not it may have moved', () => {
  // A tile that may have moved is drawn at 62%. Found, it kept that, so its border and glow were
  // duller than its neighbours' and a tab whose button said 7 looked as if it held 6.
  const css = readFileSync(join(root, 'web/stash.css'), 'utf8');
  const stale = css.indexOf('.st-tile.stale {');
  const hit = css.match(/\.st-board\.finding \.st-tile\.hit[^{]*\{([^}]*)\}/);
  assert.ok(stale > 0 && hit, 'both rules are there');
  assert.match(hit[1], /opacity:\s*1\b/, 'a found tile is at full strength');
  assert.match(hit[1], /filter:\s*none/, 'and in full colour');
  assert.ok(css.indexOf(hit[0]) > stale, 'the found rule comes after the may-have-moved rule');
});
