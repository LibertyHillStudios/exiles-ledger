// The upgrade view (companion/lib/upgrades.mjs): the ledger of a swap, the attribute check, what the player
// holds that improves a worn piece, and which skill an uncut gem can raise.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { normalizeCharacter } from '../companion/lib/character.mjs';
import { parseItemText, slotFor } from '../companion/lib/itemtext.mjs';
import { upgradePicks } from '../companion/lib/stash.mjs';
import { attributeTotals, attributesOf, compare, gemPlan, itemNumbers, upgradesView } from '../companion/lib/upgrades.mjs';
import { parseSkills } from '../tools/build-gemlevels.mjs';

const json = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));
const build = json('./fixtures/guides/test-fixture-mercenary/build.json');
const notes = json('./fixtures/guides/test-fixture-mercenary/notes.json');
const tree = json('../companion/data/tree.json');
const gemLevels = json('../companion/data/gemlevels.json');
const character = () => normalizeCharacter(structuredClone(json('./fixtures/character.json')), tree, '2026-11-20T19:45:00.000Z');
const bracket = (c) => build.brackets.filter((b) => b.levels && b.levels.from <= c.level).pop();

// A kept item as the inventory hands it over: its parsed text, its key and where it lies.
const item = (text) => parseItemText(text);
const entry = (key, text, more = {}) => ({ key, parsed: item(text), slot: slotFor(item(text).itemClass), place: { kind: 'tab', tab: 3, sure: true, label: 'in stash tab 3' }, lastSeen: '2026-12-03T08:00:00.000Z', via: 'copied in game', worn: null, count: 1, ...more });
const gloves = (lines, needs = 'Level: 12') => `Item Class: Gloves\nRarity: Rare\nGrim Grasp\nRiveted Mitts\n--------\nArmour: 55\n--------\nRequirements:\n${needs}\n--------\nItem Level: 20\n--------\n${lines.join('\n')}\n`;
const stack = (cls, name) => `Item Class: ${cls}\nRarity: Currency\n${name}\n--------\nStack Size: 1/10\n`;

test('a line gives the attributes it names, and "any Attribute" only with the choice made on it', () => {
  assert.deepEqual(attributesOf('+11 to Strength'), { str: 11 });
  assert.deepEqual(attributesOf('+5 to Strength and Dexterity'), { str: 5, dex: 5 });
  assert.deepEqual(attributesOf('+7 to all Attributes'), { str: 7, dex: 7, int: 7 });
  assert.deepEqual(attributesOf('+5 to any Attribute', 'Intelligence'), { int: 5 });
  assert.deepEqual(attributesOf('+5 to any Attribute'), { unknown: 5 });
  assert.equal(attributesOf('+30 to maximum Mana'), null);
});

test('attributes are the class start, the passives taken and the gear, added up', () => {
  const c = character();
  const a = attributeTotals(c, tree);
  assert.deepEqual(a.parts.start, { str: 11, dex: 11, int: 7 }, 'a Mercenary starts with 11, 11 and 7 (the tree data)');
  // Each part by hand from the fixture: every taken node's own lines, and the worn gear's.
  const want = { str: 0, dex: 0, int: 0 };
  for (const id of c.passives.allocated) for (const line of tree.nodes[id]?.[4] || []) { const g = attributesOf(line, c.passives.attributeChoices[id]) || {}; for (const k of ['str', 'dex', 'int']) want[k] += g[k] || 0; }
  assert.deepEqual(a.parts.tree, want);
  assert.ok(a.parts.tree.str + a.parts.tree.dex + a.parts.tree.int > 0, 'the fixture took attribute passives');
  for (const k of ['str', 'dex', 'int']) assert.equal(a[k], a.parts.start[k] + a.parts.tree[k] + a.parts.gear[k]);
  assert.equal(a.unchosen, 0);
  assert.equal(attributeTotals({ ...c, class: 'Nobody' }, tree), null, 'a class the tree data does not hold gives no totals, not a guess');
  // A line that names an attribute in a way that is not added up is reported, not dropped.
  const odd = structuredClone(c);
  odd.equipment.find((i) => i.slot === 'belt').explicit.push('6% increased Strength');
  assert.deepEqual(attributeTotals(odd, tree).unread, ['6% increased Strength']);
});

test('an item\'s numbers come from its lines and its own property lines', () => {
  const n = itemNumbers(item(gloves(['+31 to maximum Life', '+12% to Fire Resistance', '+9% to all Elemental Resistances', 'Adds 3 to 7 Cold damage to Attacks', '+10 to Dexterity', '7% increased Attack Speed'])));
  assert.deepEqual([n.life, n.fire, n.cold, n.lightning, n.dex, n.added, n.armour], [31, 21, 9, 9, 10, 5, 55]);
  assert.ok(!n.used.has('7% increased Attack Speed'), 'a line no number covers is left for the word-for-word lists');
  const bow = itemNumbers({ properties: [{ name: 'Crossbow', value: '' }, { name: 'Physical Damage', value: '20-59' }, { name: 'Cold Damage', value: '5-9' }, { name: 'Attacks per Second', value: '1.60' }], explicit: ['64% increased Physical Damage', 'Adds 5 to 9 Cold Damage', 'Gain 4 Life per enemy killed'], implicit: [], rune: [], enchant: [] });
  assert.deepEqual([bow.phys, bow.ele, bow.hit, bow.aps], [39.5, 7, 46.5, 1.6]);
  assert.ok(bow.used.has('64% increased Physical Damage') && bow.used.has('Adds 5 to 9 Cold Damage'), 'a weapon\'s damage lines are already in its damage');
  assert.ok(!bow.used.has('Gain 4 Life per enemy killed'));
});

test('a swap\'s ledger shows every gain and loss, with the character\'s total before and after', () => {
  const c = character();
  const worn = c.equipment.find((i) => i.slot === 'gloves');
  const a = attributeTotals(c, tree);
  const better = item(gloves([...worn.explicit, '+40 to maximum Life']));
  const clean = compare(better, worn, c, a, 'gloves');
  assert.equal(clean.clean, true);
  assert.equal(clean.blocked, false);
  const life = clean.ledger.find((r) => r.id === 'life');
  assert.equal(life.delta, 40);
  assert.equal(life.tone, 'gain');
  assert.equal(life.total.after - life.total.now, 40);
  assert.deepEqual(clean.loses, []);

  // The same swap with a worn line missing and a resistance traded away is a trade, and says what goes.
  const lost = worn.explicit.find((l) => !itemNumbers(worn).used.has(l));
  assert.ok(lost, 'the fixture\'s gloves carry a line no number covers');
  const trade = compare(item(gloves([...worn.explicit.filter((l) => l !== lost), '+40 to maximum Life'])), worn, c, a, 'gloves');
  assert.equal(trade.clean, false);
  assert.deepEqual(trade.loses, [lost]);
  assert.ok(trade.gains.length === 0);
});

test('a swap that drops a resistance shows it in the ledger, and one that breaks a requirement is blocked', () => {
  const c = character();
  const worn = c.equipment.find((i) => i.slot === 'boots');
  const a = attributeTotals(c, tree);
  // Give the worn boots lightning resistance and Dexterity the rest of the gear leans on.
  worn.explicit.push('+20% to Lightning Resistance', '+60 to Dexterity');
  const a2 = attributeTotals(c, tree);
  assert.equal(a2.dex, a.dex + 60);
  const helmet = c.equipment.find((i) => i.slot === 'helmet');
  helmet.requirements = { ...helmet.requirements, dex: a2.dex - 10 };
  const plain = item('Item Class: Boots\nRarity: Rare\nDust Trail\nMail Sabatons\n--------\nArmour: 40\n--------\nItem Level: 20\n--------\n10% increased Movement Speed\n+50 to maximum Life\n');
  const r = compare(plain, worn, c, a2, 'boots');
  // The fall is the ledger's own row, with the total before and after: it is not said a second time as a warning.
  const row = r.ledger.find((x) => x.id === 'lightning');
  assert.ok(row.tone === 'loss' && row.total.after < row.total.now, JSON.stringify(row));
  assert.equal(r.cautions.some((x) => /Lightning resistance/.test(x.text)), false, JSON.stringify(r.cautions));
  const block = r.cautions.find((x) => x.tone === 'block');
  assert.ok(block, 'the helmet would lose the Dexterity it needs');
  assert.match(block.text, new RegExp(`^Dexterity would fall to ${a2.dex - 60}, and your .+ needs ${a2.dex - 10}\\.$`));
  assert.equal(r.blocked, true);
  // The piece's own requirement counts too, and its level.
  const heavy = compare(item(gloves(['+40 to maximum Life'], `Level: ${c.level + 4}\nStr: ${a2.str + 50}`)), c.equipment.find((i) => i.slot === 'gloves'), c, a2, 'gloves');
  assert.ok(heavy.cautions.some((x) => x.tone === 'block' && x.text === `It needs level ${c.level + 4}. You are level ${c.level}.`));
  assert.ok(heavy.cautions.some((x) => x.tone === 'block' && /^It needs \d+ Strength\. You would have \d+\.$/.test(x.text)));
  // Resistance past what the game counts is said to be wasted.
  const over = compare(item(gloves(['+90% to Fire Resistance'])), c.equipment.find((i) => i.slot === 'gloves'), c, a2, 'gloves');
  assert.ok(over.cautions.some((x) => x.tone === 'note' && /The game counts 75% at most/.test(x.text)));
});

test('the view names a clean upgrade, a trade and a blocked pick apart, slot by slot', () => {
  const c = character();
  const worn = c.equipment.find((i) => i.slot === 'gloves');
  const entries = [entry('clean', gloves([...worn.explicit, '+60 to maximum Life']))];
  const picks = upgradePicks(entries, c, build, notes);
  const v = upgradesView({ character: c, entries, picks, notes, bracket: bracket(c), tree, gemLevels });
  const slot = v.slots.find((s) => s.slot === 'gloves');
  assert.equal(slot.state, 'swap');
  assert.equal(slot.swap.key, 'clean');
  assert.equal(slot.swap.wear, true);
  assert.equal(v.summary.clean, 1);
  assert.equal(v.summary.trades, 0);
  assert.ok(v.summary.all.rows.some((r) => r.id === 'life' && r.delta > 0));

  // More life but a worn line gone: the guide's ranking still picks it, and the view calls it a trade.
  const lost = worn.explicit.find((l) => !itemNumbers(worn).used.has(l));
  const e2 = [entry('trade', gloves([...worn.explicit.filter((l) => l !== lost), '+60 to maximum Life']))];
  const v2 = upgradesView({ character: c, entries: e2, picks: upgradePicks(e2, c, build, notes), notes, bracket: bracket(c), tree, gemLevels });
  assert.equal(v2.slots.find((s) => s.slot === 'gloves').state, 'trade');
  assert.deepEqual([v2.summary.clean, v2.summary.trades], [0, 1]);

  // Nothing kept for a slot leaves it fine, and an empty slot empty.
  assert.equal(v.slots.find((s) => s.slot === 'helmet').state, 'fine');
  assert.equal(v.slots.find((s) => s.slot === 'offHand').state, 'empty');
  // An item sold or gone is no pick.
  const gone = [entry('gone', gloves([...worn.explicit, '+60 to maximum Life']), { place: { kind: 'sold', label: 'sold, likely' } })];
  assert.equal(upgradesView({ character: c, entries: gone, picks: upgradePicks(gone, c, build, notes), notes, bracket: bracket(c), tree, gemLevels }).slots.find((s) => s.slot === 'gloves').swap, null);
});

test('a worn piece is offered the runes and the currency that fit it, and only those', () => {
  const c = character();
  const weapon = c.equipment.find((i) => i.slot === 'weapon');
  const held = [entry('exalt', stack('Stackable Currency', 'Exalted Orb')), entry('art', stack('Stackable Currency', "Artificer's Orb")), entry('regal', stack('Stackable Currency', 'Regal Orb')), entry('whet', stack('Stackable Currency', "Blacksmith's Whetstone")), entry('rune', stack('Augment', 'Lesser Storm Rune'))];
  const view = (ch) => upgradesView({ character: ch, entries: held, picks: upgradePicks(held, ch, build, notes), notes, bracket: bracket(ch), tree, gemLevels }).slots.find((s) => s.slot === 'weapon');
  // The fixture's crossbow is rare with both sockets filled: an Exalted Orb fits (a rare with room),
  // an Artificer's Orb does not (the guide's two sockets are there), a Regal Orb does not (not magic),
  // a Whetstone does not (the guide keeps it for the Bombard), and no rune has a socket to go in.
  assert.deepEqual(view(c).improve.map((i) => i.title), ['Exalted Orb: you hold 1']);
  assert.equal(view(c).state, 'improve');
  // With a socket empty the rune is offered, with the game's line for a weapon and none for armour.
  const open = structuredClone(c);
  open.equipment.find((i) => i.slot === 'weapon').socketed = ['Lesser Iron Rune'];
  const socket = view(open).improve.find((i) => i.kind === 'socket');
  assert.equal(socket.title, '1 empty socket');
  assert.deepEqual(socket.items.map((r) => [r.name, r.does[0]]), [['Lesser Storm Rune', 'Adds 1 to 10 Lightning Damage']]);
  // A magic crossbow with one socket: the Regal Orb and the Artificer's Orb fit, the Exalted Orb does not.
  const magic = structuredClone(c);
  Object.assign(magic.equipment.find((i) => i.slot === 'weapon'), { rarity: 'Magic', sockets: ['rune'], socketed: ['Lesser Iron Rune'] });
  assert.deepEqual(view(magic).improve.map((i) => i.title).sort(), ["Artificer's Orb: you hold 1", 'Regal Orb: you hold 1']);
  // Close to the guide's next weapon, the offer says the currency is better kept for it.
  const late = structuredClone(c);
  late.level = 31;
  assert.match(view(late).improve[0].wait, /^The guide moves you to a Bombard Crossbow at level 33/);
  assert.equal(view(c).improve[0].wait, null);
  assert.ok(weapon.explicit.length < 6);
});

test('an uncut skill gem is offered to the skill it lifts the most, among those it can raise now', () => {
  const c = character();
  c.level = 32;
  const lv = Object.fromEntries(c.skills.map((s) => [s.name, s.level]));
  const held = [entry('g9', stack('Uncut Skill Gem', 'Uncut Skill Gem (Level 9)')), entry('g13', stack('Uncut Skill Gem', 'Uncut Skill Gem (Level 13)')), entry('sup', stack('Uncut Support Gems', 'Uncut Support Gem'))];
  const plan = gemPlan(c, bracket(c), notes, held, gemLevels);
  // Level 9 asks character level 31, level 13 asks 52: only the 9 can be used at 32.
  assert.deepEqual([gemLevels.skills['Siege Ballista'][9], gemLevels.skills['Siege Ballista'][13]], [31, 52]);
  assert.equal(plan.raise.length, 1);
  // The skill furthest behind among the guide's, the earlier in its order where two are level.
  const wanted = bracket(c).skills.gems.map((g) => g.skill).filter((n) => lv[n] && !(notes.skills[n] || {}).doNotInvest && !(notes.skills[n] || {}).optional && n !== 'Frost Wall');
  const lowest = wanted.filter((n) => lv[n] === Math.min(...wanted.map((x) => lv[x])))[0];
  assert.deepEqual([plan.raise[0].skill, plan.raise[0].from, plan.raise[0].to, plan.raise[0].needsLevel], [lowest, lv[lowest], 9, 31]);
  // A case to hold: Siege Ballista 9, Artillery Ballista 8, Mortar Cannon 6. The level 9 gem
  // goes to Mortar Cannon, not to Artillery Ballista, which the guide lists first.
  const own = structuredClone(c);
  for (const [n, l] of [['Siege Ballista', 9], ['Artillery Ballista', 8], ['Mortar Cannon', 6]]) own.skills.find((s) => s.name === n).level = l;
  const one = gemPlan(own, bracket(own), notes, [entry('g9', stack('Uncut Skill Gem', 'Uncut Skill Gem (Level 9)'))], gemLevels).raise;
  assert.deepEqual(one.map((r) => [r.skill, r.from, r.to]), [['Mortar Cannon', 6, 9]]);
  assert.deepEqual(plan.waiting, [{ gem: 'Uncut Skill Gem (Level 13)', level: 52 }]);
  assert.equal(plan.supports.count, 1);
  // The guide says not to invest in Scavenged Plating, and Frost Wall is replaced once Voltaic Grenade is in.
  const many = Array.from({ length: 8 }, (_, i) => entry(`m${i}`, stack('Uncut Skill Gem', 'Uncut Skill Gem (Level 9)')));
  const all = gemPlan(c, bracket(c), notes, many, gemLevels).raise.map((r) => r.skill);
  assert.ok(!all.includes('Scavenged Plating'), 'not a skill the guide says to leave');
  assert.ok(all.includes('Frost Wall') === false, 'not a skill another has replaced at this level');
  assert.ok(new Set(all).size === all.length, 'one gem a skill');
  // At level 30 a level 9 gem cannot be used yet.
  c.level = 30;
  assert.deepEqual(gemPlan(c, bracket(c), notes, held, gemLevels).raise, []);
});

test('the gem level data is read from the game\'s own skill tables', () => {
  const lua = 'skills["TestPlayer"] = {\n\tname = "Test Skill",\n\tlevels = {\n\t\t[1] = { levelRequirement = 0, cost = { Mana = 1, }, },\n\t\t[2] = { baseMultiplier = 1.1, levelRequirement = 3, },\n\t},\n}\nskills["OtherPlayer"] = {\n\tname = "No Levels",\n}\n';
  assert.deepEqual(parseSkills(lua), { 'Test Skill': [null, 0, 3] });
  assert.ok(Object.keys(gemLevels.skills).length > 200);
  assert.equal(gemLevels.version.game, json('../companion/data/wording.json').version.game);
});
