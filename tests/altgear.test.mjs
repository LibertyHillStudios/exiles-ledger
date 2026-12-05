// The alt gear box (companion/lib/altgear.mjs): which kept pieces have a reason to be handed down,
// how a piece's level and numbers are known, what is outclassed, and what fits one stash tab. Every item here is made up;
// the bases and modifier tiers are the game's (companion/data/wording.json).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { altBox, arrange, boxList, classOf, needsLevel, numbers, reasonText, STEP_MARGIN, TAB_CELLS } from '../companion/lib/altgear.mjs';
import { wordingIndex } from '../companion/lib/hoverreader.mjs';
import { parseReadText, slotFor } from '../companion/lib/itemtext.mjs';
import { baseOf } from '../companion/lib/tooltip.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const index = wordingIndex(join(root, 'companion/data/wording.json'));
const RULE = '--------';

// An item as a read gives it. `needs` is its "Requires" line, `props` its property lines; with
// neither and `partial`, it is a picture read with a line it was not sure of, which may be
// missing its numbers.
function item({ cls, rarity = 'Rare', name = '', base, props = [], needs = null, mods = [], partial = false, unidentified = false, tab = 1, cell = null, at = '2026-12-03T06:00:00.000Z' }) {
  const blocks = [[`Item Class: ${cls}`, `Rarity: ${rarity}`, ...[name, base].filter(Boolean)]];
  if (props.length) blocks.push(props);
  if (needs) blocks.push([`Requires: ${needs}`]);
  blocks.push(['Item Level: 30']);
  if (mods.length) blocks.push(mods);
  if (unidentified) blocks.push(['Unidentified']);
  const text = blocks.map((b) => b.join('\n')).join(`\n${RULE}\n`);
  const parsed = parseReadText(text);
  if (partial) { parsed.properties = {}; parsed.requirements = {}; }
  return {
    key: `${name}|${base}|${mods.join('|')}|${at}`, text, parsed, slot: slotFor(parsed.itemClass), worn: null, lastSeen: at, via: partial ? 'seen with Ctrl' : 'copy',
    picture: partial ? { at, method: 'text reader', notSure: [{ text: 'a line that could not be read' }] } : undefined, place: { kind: 'tab', tab, sure: true, label: `in stash tab ${tab}`, cell },
  };
}
const baseFor = (e) => baseOf([e.parsed.name, e.parsed.base].filter(Boolean), e.parsed.rarity, index);
const level = (e) => needsLevel(e.parsed, baseFor(e), index, { full: !e.picture?.notSure?.length });

test('a piece\'s level is the tooltip\'s where it was read, worked out from its modifier tiers where it was not, and only its base\'s for a unique', () => {
  // Read: the tooltip's own number, whatever the modifiers would suggest.
  assert.deepEqual(level(item({ cls: 'Rings', name: 'Dusk Loop', base: 'Iron Ring', needs: 'Level 30', mods: ['+45 to maximum Life'] })), { level: 30, how: 'read' });
  // A full read with no level line needs none beyond its base's.
  assert.deepEqual(level(item({ cls: 'Bows', name: 'Dawn String', base: 'Crude Bow', props: ['Physical Damage: 6-9', 'Attacks per Second: 1.20'], mods: ['Adds 2 to 3 Fire Damage'] })), { level: 0, how: 'read' });
  // A read without its numbers: +45 life is the tier of level 24, and four fifths of that is 19.
  assert.deepEqual(level(item({ cls: 'Rings', name: 'Dusk Loop', base: 'Iron Ring', mods: ['+45 to maximum Life'], partial: true })), { level: 19, how: 'worked out' });
  // The base's own level is the floor: a level 1 tier on a level 12 ring still needs 12.
  assert.deepEqual(level(item({ cls: 'Rings', rarity: 'Magic', base: 'Sapphire Ring', mods: ['+15 to maximum Life'], partial: true })), { level: 12, how: 'worked out' });
  // A tier is looked up for the kind of base: +33 mana is a level 16 tier on an amulet (12), though
  // other gear rolls the same number from a level 6 tier (which would give 4).
  assert.deepEqual(level(item({ cls: 'Amulets', rarity: 'Magic', base: 'Crimson Amulet', mods: ['+33 to maximum Mana'], partial: true })), { level: 12, how: 'worked out' });
  // A unique's own lines are no tiers: only its base's level is known.
  assert.deepEqual(level(item({ cls: 'Boots', rarity: 'Unique', name: 'Legionstride', base: 'Rough Greaves', mods: ['+33 to maximum Mana'], partial: true })), { level: 0, how: 'base' });
});

test('a base\'s own line is no rolled tier: a short record\'s level leaves it out', () => {
  // A Topaz Ring's own "+29% to Lightning Resistance" would be a level 49 tier if it had been
  // rolled (four fifths: 39). The ring needs its base's 16.
  assert.deepEqual(level(item({ cls: 'Rings', rarity: 'Magic', base: 'Topaz Ring', mods: ['+29% to Lightning Resistance', '+15 to maximum Life'], partial: true })), { level: 16, how: 'worked out' });
  // A plain ring has nothing but its base's line, and needs the base's level exactly.
  assert.deepEqual(level(item({ cls: 'Rings', rarity: 'Normal', base: 'Sapphire Ring', mods: ['+26% to Cold Resistance'], partial: true })), { level: 12, how: 'plain' });
  // Only one line is the base's: a second line in the same words was rolled, and counts (+27% cold
  // resistance is the level 50 tier, four fifths of it 40).
  assert.deepEqual(level(item({ cls: 'Rings', rarity: 'Magic', base: 'Sapphire Ring', mods: ['+28% to Cold Resistance', '+27% to Cold Resistance'], partial: true })), { level: 40, how: 'worked out' });
  // A number the base cannot give is a rolled line, whatever its words: +35% is past a Sapphire
  // Ring's own 20 to 30, and is the level 60 tier.
  assert.deepEqual(level(item({ cls: 'Rings', rarity: 'Magic', base: 'Sapphire Ring', mods: ['+35% to Cold Resistance'], partial: true })), { level: 48, how: 'worked out' });
});

const value = (e, id) => numbers(e.parsed, baseFor(e), slotFor(e.parsed.itemClass)).values.get(id);
const sized = (w, h) => ({ col: 0, row: 0, w, h });
const piecesOf = (alt, label) => alt.classes.find((c) => c.label === label).pieces;
const reasons = (alt, label) => Object.fromEntries(piecesOf(alt, label).map((p) => [p.title, p.reasons.map((r) => reasonText(r, label))]));

test('a class is a slot: each attack weapon type by itself, and one each for the rest', () => {
  const cls = (e) => classOf(e.parsed).label;
  assert.equal(cls(item({ cls: 'Bows', base: 'Crude Bow' })), 'Bows');
  assert.equal(cls(item({ cls: 'One Hand Maces', base: 'Spiked Club' })), 'One Hand Maces');
  // What a piece of armour defends with, a ring's base and the skill a staff grants are no longer
  // classes: they are reasons inside one.
  assert.equal(cls(item({ cls: 'Boots', base: 'Mail Sabatons' })), 'Boots');
  assert.equal(cls(item({ cls: 'Boots', base: 'Straw Sandals' })), 'Boots');
  assert.equal(cls(item({ cls: 'Rings', base: 'Ruby Ring' })), 'Rings');
  assert.equal(cls(item({ cls: 'Staves', base: 'Ashen Staff' })), 'Staves');
  // A jewel, a flask and a charm are not gear an alt levels through.
  assert.equal(classOf(item({ cls: 'Jewels', base: 'Ruby' }).parsed), null);
});

test('a weapon\'s damage and a piece\'s defences are the tooltip\'s, or worked out the way Path of Building does', () => {
  const mods = ['Adds 2 to 3 Fire Damage', 'Adds 1 to 4 Lightning Damage'];
  const read = item({ cls: 'Bows', name: 'Dawn String', base: 'Crude Bow', props: ['Physical Damage: 6-9', 'Elemental Damage: 2-3, 1-4', 'Attacks per Second: 1.20'], mods });
  const short = item({ cls: 'Bows', name: 'Dawn String', base: 'Crude Bow', mods, partial: true });
  // (7.5 + 2.5 + 2.5) a hit, 1.2 hits a second; the physical part is 7.5 x 1.2.
  assert.deepEqual([value(read, 'dps'), value(read, 'physDps')], [{ value: 15, about: false }, { value: 9, about: false }]);
  assert.deepEqual([value(short, 'dps'), value(short, 'physDps')], [{ value: 15, about: true }, { value: 9, about: true }]);
  // Added physical damage joins the base's before "increased Physical Damage" raises both, and the
  // attack rate is rounded to two places: (10.5 + 4) x 1.4 a hit, 1.25 x 1.1 = 1.38 hits a second.
  const quick = item({ cls: 'Bows', name: 'Reed Song', base: 'Shortbow', mods: ['40% increased Physical Damage', 'Adds 3 to 5 Physical Damage', '10% increased Attack Speed'], partial: true });
  assert.equal(value(quick, 'dps').value, 28);
  // Added fire damage is not raised by increased physical damage: 10.5 x 1.4 + 4, 1.25 hits a second.
  const fiery = item({ cls: 'Bows', name: 'Ember Song', base: 'Shortbow', mods: ['40% increased Physical Damage', 'Adds 3 to 5 Fire Damage'], partial: true });
  assert.deepEqual([value(fiery, 'dps').value, value(fiery, 'physDps').value], [23.4, 18.4]);
  // A read that lost the tooltip's elemental damage line still has the modifier that makes it:
  // (19.5 + 3) x 1.45, marked as worked out.
  const lost = item({ cls: 'One Hand Maces', name: 'Dusk Crusher', base: 'Spiked Club', props: ['Physical Damage: 15-24', 'Attacks per Second: 1.45'], mods: ['Adds 2 to 4 Fire Damage'] });
  assert.deepEqual(value(lost, 'dps'), { value: 32.6, about: true });
  // Defences: (49 + 13) x 1.26 evasion. A piece with one defence says "increased Evasion Rating";
  // a mixed one "increased Armour and Evasion".
  const vest = item({ cls: 'Body Armours', name: 'Moss Salvation', base: 'Quilted Vest', mods: ['+11 to Evasion Rating', '22% increased Evasion Rating'], partial: true });
  assert.deepEqual(value(vest, 'evasion'), { value: 73, about: true });
  const mixed = item({ cls: 'Boots', name: 'Grim Track', base: 'Mail Sabatons', mods: ['50% increased Armour and Evasion'], partial: true });
  assert.deepEqual([value(mixed, 'armour').value, value(mixed, 'evasion').value], [Math.round(22 * 1.5), Math.round(17 * 1.5)]);
});

test('each stat is read from the piece by the game\'s own rules, and never added to another', () => {
  const ring = item({ cls: 'Rings', rarity: 'Rare', name: 'Storm Loop', base: 'Sapphire Ring', needs: 'Level 20', mods: ['+26% to Cold Resistance', '+10% to all Elemental Resistances', '+30 to maximum Life', '+12 to Strength', '+5 to all Attributes', '+20 to maximum Mana', 'Adds 3 to 6 Cold damage to Attacks', '+7% to Chaos Resistance'] });
  const v = Object.fromEntries([...numbers(ring.parsed, baseFor(ring), 'ring').values].map(([k, x]) => [k, x.value]));
  // "All elemental" counts for fire, cold and lightning, never chaos. Strength is two life a point,
  // Intelligence two mana (the game's rule).
  assert.deepEqual(v, { fire: 10, cold: 36, lightning: 10, chaos: 7, str: 17, dex: 5, int: 5, life: 30 + 2 * 17, mana: 20 + 2 * 5, added: 4.5 });
  // A sceptre's Spirit is its base's 100, raised by its own "increased Spirit".
  const sceptre = item({ cls: 'Sceptres', name: 'Oath Smasher', base: 'Stoic Sceptre', mods: ['14% increased Spirit', '+1 to Level of all Minion Skills', 'Allies in your Presence deal 33% increased Damage'], partial: true });
  const sv = numbers(sceptre.parsed, baseFor(sceptre), 'weapon').values;
  assert.deepEqual([sv.get('spirit').value, sv.get('levels:minion').value, sv.get("inc:allies' damage").value], [114, 1, 33]);
  // A staff: what it adds to spells, each under its own words.
  const staff = item({ cls: 'Staves', name: 'Thunder Roar', base: 'Voltaic Staff', mods: ['Grants Skill: Level 4 Lightning Bolt', '+1 to Level of all Lightning Spell Skills', '47% increased Lightning Damage', 'Gain 22% of Damage as Extra Cold Damage', 'Gain 25% of Damage as Extra Lightning Damage', '10% increased Cast Speed'], partial: true });
  const tv = Object.fromEntries([...numbers(staff.parsed, baseFor(staff), 'weapon').values].map(([k, x]) => [k, x.value]));
  assert.deepEqual(tv, { 'grants:Lightning Bolt': 4, 'levels:lightning spell': 1, 'inc:lightning damage': 47, extra: 47, cast: 10 });
});

const BOWS = () => [
  item({ cls: 'Bows', name: 'Dawn String', base: 'Crude Bow', props: ['Physical Damage: 6-9', 'Elemental Damage: 2-3, 1-4', 'Attacks per Second: 1.20'], mods: ['Adds 2 to 3 Fire Damage', 'Adds 1 to 4 Lightning Damage'] }), // any level, 15
  item({ cls: 'Bows', name: 'Reed Song', base: 'Shortbow', mods: ['40% increased Physical Damage', 'Adds 3 to 5 Physical Damage'], partial: true, cell: { col: 0, row: 0, w: 2, h: 4 } }), // level 5, 25.4
  item({ cls: 'Bows', name: 'Gale Cry', base: 'Warden Bow', props: ['Physical Damage: 12-20', 'Attacks per Second: 1.15'], needs: 'Level 11, 23 Dex', mods: ['+20 to Accuracy Rating'] }), // level 11, 18.4
  item({ cls: 'Bows', name: 'Storm Call', base: 'Recurve Bow', props: ['Physical Damage: 16-32', 'Attacks per Second: 1.10'], needs: 'Level 16, 31 Dex', mods: ['+20 to Accuracy Rating'] }), // level 16, 26.4
  item({ cls: 'Bows', name: 'Night Arc', base: 'Recurve Bow', props: ['Physical Damage: 30-50', 'Attacks per Second: 1.10'], needs: 'Level 20, 31 Dex', mods: ['60% increased Physical Damage'] }), // level 20, 44
];

test('a piece is kept for a reason: going up the levels, a tenth more of one stat than the best piece wearable sooner', () => {
  const ring = item({ cls: 'Rings', name: 'Main Band', base: 'Iron Ring', needs: 'Level 10', mods: ['+45 to maximum Life'] });
  const ringAgain = item({ cls: 'Rings', name: 'Main Band', base: 'Iron Ring', mods: ['+45 to maximum Life'], partial: true, at: '2026-12-03T06:05:00.000Z' });
  const unknown = item({ cls: 'Helmets', rarity: 'Magic', base: 'Felt Cap', unidentified: true });
  const worn = { ...item({ cls: 'Bows', name: 'In Hand', base: 'Recurve Bow', props: ['Physical Damage: 90-99', 'Attacks per Second: 1.10'], needs: 'Level 2' }), worn: 'weapon' };
  const picks = [{ candidates: [{ key: ring.key, wear: 'ringLeft' }] }];
  const alt = altBox([...BOWS(), ring, ringAgain, unknown, worn], picks, index, { character: { name: 'Ashfall' } });

  assert.deepEqual(reasons(alt, 'Bows'), {
    'Dawn String, Crude Bow': ['most damage per second of your bows: 15, from the start until level 5', 'most physical damage per second of your bows: 9, from the start until level 5'],
    'Reed Song, Shortbow': ['most damage per second of your bows: about 25.4, from level 5 until level 20', 'most physical damage per second of your bows: about 25.4, from level 5 until level 20'],
    'Night Arc, Recurve Bow': ['most damage per second of your bows: 44, from level 20', 'most physical damage per second of your bows: 44, from level 20'],
    // 18.4 is less than Reed Song's, and 26.4 is under a tenth more: neither is a step. Neither is
    // outclassed either, because each has a line (accuracy) the better bows lack.
    'Gale Cry, Warden Bow': [],
    'Storm Call, Recurve Bow': [],
  });
  assert.ok(26.4 > 25.4 && 26.4 < 25.4 * STEP_MARGIN);
  assert.deepEqual(piecesOf(alt, 'Bows').filter((p) => !p.reasons.length).map((p) => [p.name, p.status]), [['Gale Cry', 'mix'], ['Storm Call', 'mix']]);
  // The bow the player wears is not in the contest at all.
  assert.ok(!JSON.stringify(alt).includes('In Hand'));
  // What the player's main should wear stays with the player, and a second read of the same ring does not slip in.
  assert.equal(alt.classes.some((c) => c.slot === 'ring'), false);
  assert.deepEqual(alt.left.map((l) => [l.title, l.why]), [['Felt Cap', 'Not identified, so there is nothing to compare yet'], ['Main Band, Iron Ring', 'for Ashfall to wear now']]);
  assert.deepEqual([alt.counts.inBox, alt.counts.mix, alt.counts.outclassed], [3, 2, 0]);
});

test('outclassed means beaten on everything by a piece wearable no later that the same character could wear', () => {
  const boots = (name, needs, mods, extra = {}) => item({ cls: 'Boots', name, base: 'Rawhide Boots', needs, mods, ...extra });
  const best = boots('Grim Track', 'Level 4', ['+40 to maximum Life', '+20% to Fire Resistance']);
  const lesser = boots('Pale Track', 'Level 8', ['+30 to maximum Life', '+15% to Fire Resistance'], { at: '2026-12-03T06:01:00.000Z' });
  const other = boots('Frost Track', 'Level 8', ['+30 to maximum Life', '+10% to Cold Resistance'], { at: '2026-12-03T06:02:00.000Z' });
  const sooner = boots('Early Track', 'Level 2', ['+30 to maximum Life'], { at: '2026-12-03T06:03:00.000Z' });
  // Rough Greaves are armour boots, made for Strength; Rawhide Boots are evasion boots, for Dexterity.
  const heavy = item({ cls: 'Boots', name: 'Lead Track', base: 'Rough Greaves', needs: 'Level 1', mods: ['+60 to maximum Life', '+30% to Fire Resistance', '+20% to Cold Resistance'], at: '2026-12-03T06:04:00.000Z' });
  const between = boots('Mid Track', 'Level 3', ['+32 to maximum Life'], { at: '2026-12-03T06:05:00.000Z' });
  const unique = item({ cls: 'Boots', rarity: 'Unique', name: 'Legionstride', base: 'Rough Greaves', needs: 'Level 9', mods: ['+10 to maximum Life'] });
  const alt = altBox([best, lesser, other, sooner, heavy, between, unique], [], index);
  const by = Object.fromEntries(piecesOf(alt, 'Boots').map((p) => [p.name, [p.status, p.why || null]]));
  // Less of everything it has, and wearable later.
  assert.deepEqual(by['Pale Track'], ['outclassed', 'Grim Track, Rawhide Boots has at least as much of everything it has and can be worn sooner']);
  // Cold resistance is a thing the better boots lack: it has a reason of its own.
  assert.equal(by['Frost Track'][0], 'wanted');
  // Wearable sooner than the better boots: nothing wearable at its level beats it. It is the first
  // step for life.
  assert.equal(by['Early Track'][0], 'wanted');
  // The boots that beat everything on paper are made for Strength: they take no reason away from
  // boots a Dexterity character wears, and outclass none of them.
  assert.equal(by['Lead Track'][0], 'wanted');
  assert.deepEqual(piecesOf(alt, 'Boots').find((p) => p.name === 'Grim Track').reasons.map((r) => [r.purpose, r.value, r.from]), [['fire', 20, 4], ['life', 40, 4]]);
  assert.equal(by['Grim Track'][0], 'wanted');
  // Under a tenth more life than the boots before it, so no reason; and the boots that beat it on
  // everything can only be worn a level later, so it is not outclassed either.
  assert.deepEqual(by['Mid Track'], ['mix', 'It is not the best of your pieces at any one thing, and no single piece beats it on everything']);
  // A unique is never called outclassed: what its own lines do is not compared.
  assert.deepEqual(by.Legionstride, ['judge', 'A unique: its special effects are not compared here. Look at it yourself before letting it go']);
});

test('rings keep the best two, a weapon is not kept for the life it carries, and attributes are a reason on jewellery only', () => {
  const ring = (cold, at, extra = {}) => item({ cls: 'Rings', rarity: 'Normal', base: 'Sapphire Ring', needs: 'Level 12', mods: [`+${cold}% to Cold Resistance`], at, ...extra });
  const mace = item({ cls: 'One Hand Maces', name: 'Dusk Crusher', base: 'Spiked Club', props: ['Physical Damage: 15-24', 'Attacks per Second: 1.45'], needs: 'Level 17, 31 Str', mods: ['+14 to Strength'] });
  const amulet = item({ cls: 'Amulets', rarity: 'Normal', base: 'Jade Amulet', needs: 'Level 8', mods: ['+13 to Dexterity'] });
  const helmet = item({ cls: 'Helmets', name: 'Deft Cap', base: 'Felt Cap', needs: 'Level 8', mods: ['+13 to Dexterity'] });
  const alt = altBox([ring(26, '2026-12-03T06:00:00.000Z'), ring(24, '2026-12-03T06:01:00.000Z'), ring(21, '2026-12-03T06:02:00.000Z'), mace, amulet, helmet], [], index);
  assert.deepEqual(piecesOf(alt, 'Rings').map((p) => [p.status, p.reasons.map((r) => reasonText(r, 'Rings'))]), [
    ['wanted', ['one of your two best rings for cold resistance: 26%, from level 12']],
    ['wanted', ['one of your two best rings for cold resistance: 24%, from level 12']],
    // Two rings have at least as much: with both worn there is no use for a third.
    ['outclassed', []],
  ]);
  // The mace is kept for its damage. Its Strength (28 life) is no reason to keep a mace.
  assert.deepEqual(piecesOf(alt, 'One Hand Maces')[0].reasons.map((r) => r.purpose), ['dps', 'physDps']);
  assert.deepEqual(piecesOf(alt, 'Amulets')[0].reasons.map((r) => r.purpose), ['dex']);
  // The helmet has a defence to be kept for, and its Dexterity is not a reason.
  assert.ok(!piecesOf(alt, 'Helmets')[0].reasons.some((r) => r.purpose === 'dex'));

  // One magic or plain piece read twice is one piece; two seen lying in different cells are two.
  const again = altBox([ring(26, '2026-12-03T06:00:00.000Z'), ring(26, '2026-12-03T06:05:00.000Z', { partial: true })], [], index);
  assert.equal(piecesOf(again, 'Rings').length, 1);
  const two = altBox([ring(26, '2026-12-03T06:00:00.000Z', { cell: { col: 0, row: 0, w: 1, h: 1 } }), ring(26, '2026-12-03T06:05:00.000Z', { cell: { col: 3, row: 0, w: 1, h: 1 } })], [], index);
  assert.equal(piecesOf(two, 'Rings').length, 2);
});

test('a base the game data does not have is left out, and the data says which version of the game it is for', () => {
  const odd = item({ cls: 'Rings', rarity: 'Magic', base: 'Zzyzx Band', needs: 'Level 12', mods: ['+24% to Cold Resistance'] });
  const alt = altBox([odd], [], index);
  assert.deepEqual(alt.left.map((l) => [l.title, l.why]), [['Zzyzx Band', 'Its base type is not in the game data this page has, so it is not compared']]);
  assert.equal(alt.classes.length, 0);
  assert.match(alt.version.game, /^\d+\.\d+$/);
  assert.match(alt.version.pathOfBuilding, /^\d+\.\d+/);
});

test('the tab is 12 by 12 and pieces are placed as shapes: enough cells is not yet a place', () => {
  // Thirty-six helmets fill it exactly.
  const full = arrange(Array.from({ length: 36 }, () => ({ w: 2, h: 2 })));
  assert.equal(new Set(full.map((c) => `${c.col},${c.row}`)).size, 36);
  assert.ok(full.every((c) => c.col % 2 === 0 && c.row % 2 === 0 && c.col <= 10 && c.row <= 10));
  // 136 cells of 144, and still no place: one row is left and a helmet is two tall.
  assert.equal(arrange([{ w: 12, h: 11 }, { w: 2, h: 2 }]), null);
  assert.deepEqual(arrange([{ w: 12, h: 11 }, { w: 2, h: 1 }]), [{ col: 0, row: 0, w: 12, h: 11 }, { col: 0, row: 11, w: 2, h: 1 }]);
});

test('when the tab is short, what the guide puts first gets room first, then the piece that serves the most levels', () => {
  const body = item({ cls: 'Body Armours', name: 'Ember Coat', base: 'Quilted Vest', needs: 'Level 4', mods: ['+20% to Fire Resistance'], cell: sized(12, 9) });
  const boots = item({ cls: 'Boots', name: 'Swift Track', base: 'Rough Greaves', needs: 'Level 2', mods: ['10% increased Movement Speed'], cell: sized(12, 1) });
  const early = item({ cls: 'Bows', name: 'Dawn String', base: 'Crude Bow', props: ['Physical Damage: 6-9', 'Attacks per Second: 1.20'], cell: sized(12, 2), at: '2026-12-03T06:01:00.000Z' }); // from the start until 20
  const late = item({ cls: 'Bows', name: 'Night Arc', base: 'Recurve Bow', props: ['Physical Damage: 30-50', 'Attacks per Second: 1.10'], needs: 'Level 20, 31 Dex', cell: sized(12, 2), at: '2026-12-03T06:02:00.000Z' }); // from 20 on
  const alt = altBox([early, late, body, boots], [], index);
  // 168 cells wanted. Movement speed and resistance come before damage, and of the two bows the one
  // that serves from level 20 to 65 comes before the one that serves 19 levels.
  assert.equal(alt.counts.cellsWanted, 168);
  assert.deepEqual(alt.box.map((p) => [p.order, p.name, p.to]), [[1, 'Ember Coat', { col: 0, row: 0, w: 12, h: 9 }], [2, 'Night Arc', { col: 0, row: 9, w: 12, h: 2 }], [3, 'Swift Track', { col: 0, row: 11, w: 12, h: 1 }]]);
  assert.deepEqual(alt.waiting.map((p) => [p.name, p.fits]), [['Dawn String', false]]);
  assert.equal(alt.counts.cells, TAB_CELLS);
  // The guide's order comes before the levels served: a coat with resistance from level 30 gets
  // the room before a bow that serves from the start, when there is room for one.
  const lateCoat = item({ cls: 'Body Armours', name: 'Late Coat', base: 'Quilted Vest', needs: 'Level 30', mods: ['+20% to Fire Resistance'], cell: sized(12, 8) });
  const bigBow = item({ cls: 'Bows', name: 'Dawn String', base: 'Crude Bow', props: ['Physical Damage: 6-9', 'Attacks per Second: 1.20'], cell: sized(12, 8) });
  const one = altBox([bigBow, lateCoat], [], index);
  assert.deepEqual([one.box.map((p) => p.name), one.waiting.map((p) => p.name)], [['Late Coat'], ['Dawn String']]);
  // Among weapons, a type the player named comes first, whatever levels the others serve: with room for one
  // weapon, the crossbow that serves 35 levels gets it before the bow that serves 45. It changes
  // nothing ahead of weapons: the coat still comes first.
  const crossbow = item({ cls: 'Crossbows', name: 'Hollow Core', base: 'Tense Crossbow', props: ['Physical Damage: 10-18', 'Attacks per Second: 1.60'], needs: 'Level 30, 8 Str, 8 Dex', cell: sized(12, 2) });
  const pool = [late, body, boots, crossbow];
  assert.deepEqual(altBox(pool, [], index).box.map((p) => p.name).sort(), ['Ember Coat', 'Night Arc', 'Swift Track']);
  const chosen = altBox(pool, [], index, { tab: 4, weaponsFirst: ['Crossbows'] });
  assert.deepEqual(chosen.box.map((p) => p.name).sort(), ['Ember Coat', 'Hollow Core', 'Swift Track']);
  assert.deepEqual([chosen.tab, chosen.weaponsFirst, chosen.waiting.map((p) => p.name), chosen.box.find((p) => p.name === 'Hollow Core').favoured], [4, ['Crossbows'], ['Night Arc'], true]);
  assert.deepEqual([one.tab, one.weaponsFirst], [null, []]);
  // A named type comes first among weapons only: it takes no room from what any character can wear,
  // and naming something that is no weapon changes nothing.
  const wideBow = item({ cls: 'Crossbows', name: 'Wide Core', base: 'Tense Crossbow', props: ['Physical Damage: 10-18', 'Attacks per Second: 1.60'], needs: 'Level 6, 8 Str, 8 Dex', cell: sized(12, 8) });
  const kept = altBox([wideBow, lateCoat], [], index, { weaponsFirst: ['Crossbows', 'Body Armour'] });
  assert.deepEqual([kept.box.map((p) => p.name), kept.waiting.map((p) => p.name), kept.box[0].favoured], [['Late Coat'], ['Wide Core'], false]);
  // Enough cells is not room: a coat of 12 by 11 leaves 12 cells in one row, and a helmet two tall
  // waits though a ring fits.
  const coat = item({ cls: 'Body Armours', name: 'Ember Coat', base: 'Quilted Vest', needs: 'Level 4', mods: ['+20% to Fire Resistance'], cell: sized(12, 11) });
  const helmet = item({ cls: 'Helmets', name: 'Frost Cap', base: 'Felt Cap', needs: 'Level 4', mods: ['+20% to Cold Resistance'], cell: sized(2, 2) });
  const ring = item({ cls: 'Rings', rarity: 'Normal', base: 'Topaz Ring', needs: 'Level 16', mods: ['+25% to Lightning Resistance'], cell: sized(1, 1) });
  const tight = altBox([coat, helmet, ring], [], index);
  assert.deepEqual([tight.box.map((p) => p.title), tight.waiting.map((p) => p.title), tight.counts.cells], [['Ember Coat, Quilted Vest', 'Topaz Ring'], ['Frost Cap, Felt Cap'], 133]);
  // The short list: what the piece is, where it lies, where it goes and why.
  assert.deepEqual(boxList(alt)[1], { order: 2, name: 'Night Arc', base: 'Recurve Bow', rarity: 'Rare', itemClass: 'Bows', class: 'Bows', slot: 'weapon', level: 20, levelHow: 'read', rarityFound: null,
    why: ['most damage per second of your bows: 44, from level 20', 'most physical damage per second of your bows: 44, from level 20'], place: { kind: 'tab', tab: 1, cell: sized(12, 2), sure: true }, to: { col: 0, row: 9, w: 12, h: 2 } });
});

test('the box is for every class: each kind of gear gets one piece before any kind gets a second', () => {
  const bow = (name, needs, damage, at) => item({ cls: 'Bows', name, base: needs ? 'Recurve Bow' : 'Crude Bow', props: [`Physical Damage: ${damage}`, 'Attacks per Second: 1.10'], needs, cell: sized(12, 6), at });
  const early = bow('Dawn String', null, '6-9', '2026-12-03T06:01:00.000Z'); // serves 19 levels
  const late = bow('Night Arc', 'Level 20, 31 Dex', '30-50', '2026-12-03T06:02:00.000Z'); // serves 45
  const crossbow = item({ cls: 'Crossbows', name: 'Late Core', base: 'Tense Crossbow', props: ['Physical Damage: 10-18', 'Attacks per Second: 1.60'], needs: 'Level 50, 8 Str, 8 Dex', cell: sized(12, 6) }); // serves 15
  // Room for two of the three. The second bow serves more levels than the crossbow, and still the
  // crossbow gets the room: a character who uses crossbows would otherwise find nothing.
  const alt = altBox([early, late, crossbow], [], index);
  assert.deepEqual([alt.box.map((p) => p.name).sort(), alt.waiting.map((p) => p.name)], [['Late Core', 'Night Arc'], ['Dawn String']]);
  assert.deepEqual([alt.counts.kinds, alt.counts.kindsInBox], [2, 2]);
  assert.deepEqual(alt.box.map((p) => p.covers), [true, true]);

  // Armour is a kind for each attribute its base is built for: armour boots get room before a
  // second pair of evasion boots, though that pair serves more levels.
  const boots = (name, base, needs, life, at) => item({ cls: 'Boots', name, base, needs, mods: [`+${life} to maximum Life`], cell: sized(12, 6), at });
  const worn = altBox([boots('Soft Step', 'Rawhide Boots', 'Level 2', 20, '2026-12-03T06:01:00.000Z'), boots('Sure Step', 'Rawhide Boots', 'Level 10', 40, '2026-12-03T06:02:00.000Z'), boots('Iron Step', 'Rough Greaves', 'Level 60', 30, '2026-12-03T06:03:00.000Z')], [], index);
  assert.deepEqual([worn.box.map((p) => p.name).sort(), worn.waiting.map((p) => p.name)], [['Iron Step', 'Sure Step'], ['Soft Step']]);
});

test('the uniques the levelling guide ranks as the best are kept first, and one it warns against earns nothing by it', () => {
  // A list shaped like the one tools/import-levelling-uniques.mjs writes, with made-up sections.
  const special = {
    source: { address: 'https://example.invalid/levelling-uniques', title: 'A made-up list of levelling uniques', gameVersion: '0.5.4' },
    uniques: { Wanderlust: [{ section: 'The Best Mobility Uniques', place: '#1' }], Gamblesprint: [{ section: 'Uniques To Leave Alone', place: null, poor: true }] },
  };
  assert.deepEqual(Object.keys(special.uniques).filter((n) => !index.uniques.has(n.toLowerCase())), [], 'only uniques the game data has');

  const unique = (name, base, needs, mods, cell) => item({ cls: 'Boots', rarity: 'Unique', name, base, needs, mods, cell });
  const wander = unique('Wanderlust', 'Wrapped Sandals', 'Level 11', ['Your speed is unaffected by Slows'], sized(12, 6));
  const gamble = unique('Gamblesprint', 'Embossed Boots', 'Level 16', ['Your speed is unaffected by Slows'], sized(2, 2));
  const plainUnique = unique('Legionstride', 'Rough Greaves', 'Level 9', ['Your speed is unaffected by Slows'], sized(2, 2));
  const rare = item({ cls: 'Boots', name: 'Swift Track', base: 'Rawhide Boots', needs: 'Level 2', mods: ['10% increased Movement Speed'], cell: sized(12, 6), at: '2026-12-03T06:01:00.000Z' });
  const rareToo = item({ cls: 'Helmets', name: 'Deft Cap', base: 'Felt Cap', needs: 'Level 2', mods: ['+20% to Fire Resistance'], cell: sized(12, 6), at: '2026-12-03T06:02:00.000Z' });
  const alt = altBox([rare, rareToo, wander, gamble, plainUnique], [], index, { special });
  const by = Object.fromEntries(piecesOf(alt, 'Boots').map((p) => [p.name, p]));
  // Wanderlust has no number this page compares, and is kept before everything, for the guide's reason.
  assert.deepEqual([by.Wanderlust.status, by.Wanderlust.fits, reasonText(by.Wanderlust.reasons[0], 'Boots')], ['wanted', true, '#1 in the levelling guide\'s "The Best Mobility Uniques"']);
  // After it there is room for one more large piece: the boots, which the guide's order puts
  // ahead of the helmet. The helmet and the two small uniques wait.
  assert.deepEqual([alt.box.map((p) => p.name).sort(), alt.waiting.map((p) => p.name).sort()], [['Swift Track', 'Wanderlust'], ['Deft Cap', 'Gamblesprint', 'Legionstride']]);
  // The one the guide warns against is no better off than any other unique: it gets no reason from
  // the guide, and carries the warning.
  const guided = (p) => p.reasons.some((r) => r.purpose === 'guide');
  assert.deepEqual([guided(by.Gamblesprint), by.Gamblesprint.warned], [false, 'The levelling guide names it in "Uniques To Leave Alone": a unique it warns against']);
  assert.deepEqual([guided(by.Legionstride), by.Legionstride.warned], [false, undefined]);
  assert.equal(alt.special.gameVersion, special.source.gameVersion);
  // It comes before the one piece each kind is owed: with two other boots that each stand for a
  // kind and room for two pieces, the guide's unique is one of the two.
  const sandals = item({ cls: 'Boots', name: 'Quick Sole', base: 'Straw Sandals', needs: 'Level 2', mods: ['10% increased Movement Speed'], cell: sized(12, 6), at: '2026-12-03T06:03:00.000Z' });
  const first = altBox([rare, sandals, wander], [], index, { special });
  assert.ok(first.box.some((p) => p.name === 'Wanderlust') && first.box.length === 2 && first.waiting.length === 1);
  assert.ok(altBox([rare, sandals, wander], [], index).waiting.some((p) => p.name === 'Wanderlust'));
  // Without the list, the same unique has nothing from the guide.
  assert.equal(guided(piecesOf(altBox([wander], [], index), 'Boots')[0]), false);
});

test('the page shows the box, each reason, the tab\'s layout, and says how it is worked out', () => {
  const js = readFileSync(join(root, 'web/stash.js'), 'utf8');
  assert.match(js, /\$\{altBox\(s, state\)\}/);
  assert.match(js, /Alt gear tab: best in class for the level/);
  assert.match(js, /There is no score\./);
  assert.match(js, /x\.reasons\.map\(\(r\) => `<li>\$\{altReason\(r, of\)\}<\/li>`\)/);
  assert.match(js, /data-item="\$\{esc\(x\.key\)\}" style="\$\{tileAt\(x\.to\)\}"/);
  assert.match(js, /const tileAt = \(c\) => `grid-column:\$\{c\.col \+ 1\} \/ span \$\{c\.w \|\| 1\};grid-row:\$\{c\.row \+ 1\} \/ span \$\{c\.h \|\| 1\}`;/);
  assert.match(js, /x\.favoured \? `a weapon type you asked to have room first` : null/);
  // When the game has moved past the data the reasons were built from, the page says so.
  assert.match(js, /const stale = built && playing && !String\(playing\)\.startsWith\(built\)/);
});

test('a reason about a granted skill\'s level or about added levels reads as plain words', async () => {
  const { purposeOf } = await import('../companion/lib/altgear.mjs');
  const say = (id, value, from) => { const p = purposeOf(id); return reasonText({ purpose: p.id, label: p.label, most: p.most, unit: p.unit, value, from, worn: 1 }, 'Staves'); };
  assert.equal(say('grants:Firebolt', 10, 26), 'highest Firebolt level of your staves: 10, from level 26');
  assert.equal(say('levels:cold spell', 2, 12), 'most levels added to cold spell skills of your staves: 2, from level 12');
  assert.equal(say('life', 58, 19), 'most life of your staves: 58, from level 19', 'the rest read as before');
  // The page's own two wordings take the same word.
  const root = fileURLToPath(new URL('..', import.meta.url));
  assert.match(readFileSync(join(root, 'web/itemcardmodel.js'), 'utf8'), /`\$\{r\.most \|\| 'most'\} \$\{r\.label\} of your \$\{cls\}`/);
  assert.match(readFileSync(join(root, 'web/stash.js'), 'utf8'), /cap\(r\.most \|\| 'most'\)\} \$\{esc\(r\.label\)\} of your \$\{of\}/);
  // And where a reason ends it says "until level 11", not "until 11".
  assert.match(readFileSync(join(root, 'web/stash.js'), 'utf8'), /until level \$\{r\.until\}/);
  assert.equal(reasonText({ purpose: 'life', label: 'life', unit: '', value: 58, from: 1, until: 11, worn: 1 }, 'Body Armours'), 'most life of your body armours: 58, from the start until level 11');
});
