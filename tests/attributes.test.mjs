// Which attribute to pick on a "+5 to any Attribute" passive (companion/lib/attributes.mjs): what a
// skill gem needs, each step of the rule, the passives that change requirements, the replaced
// skill, the end of a "replaces" rule, and the guide's pick once its reason no longer holds.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { activeBracket, advise, replacedSkills, withDefaults } from '../companion/lib/advisor.mjs';
import { attributeLines, attributePlan, gemNeedsNow, gemRequirement, requirementRules, withAttributes } from '../companion/lib/attributes.mjs';
import { normalizeCharacter } from '../companion/lib/character.mjs';
import { compare } from '../companion/lib/upgrades.mjs';
import { parseShares, parseSupportColours } from '../tools/build-gemlevels.mjs';
import { startTestServer } from '../tools/test-server.mjs';

const json = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));
const build = json('./fixtures/guides/test-fixture-mercenary/build.json');
const notes = json('./fixtures/guides/test-fixture-mercenary/notes.json');
const tree = json('../companion/data/tree.json');
const gems = json('../companion/data/gemlevels.json');
const bases = json('../companion/data/wording.json').bases;
const fixture = () => normalizeCharacter(structuredClone(json('./fixtures/character.json')), tree, '2026-11-20T19:45:00.000Z');
const WORD = { str: 'Strength', dex: 'Dexterity', int: 'Intelligence' };

// A Mercenary (11 Strength, 11 Dexterity and 7 Intelligence to start) whose totals are topped up
// by quest rewards, so no worn piece carries them: `have` is what the player ends with before `gear` and
// `allocated` add theirs. `skills` are [name, gem level, supports].
const piece = (slot, name, more = {}) => ({ slot, slotName: slot, name, base: name, rarity: 'Rare', requirements: {}, implicit: [], explicit: [], rune: [], enchant: [], properties: [], ...more });
function mk({ level = 39, have = { str: 57, dex: 61, int: 42 }, skills = [], gear = [], allocated = [], choices = {} } = {}) {
  const start = { str: 11, dex: 11, int: 7 };
  return {
    name: 'test', class: 'Mercenary', level, equipment: gear, jewels: [],
    skills: skills.map(([name, lvl, supports = []]) => ({ name, level: lvl, group: 'SkillSlots', requiredLevel: gems.skills[name][lvl], sockets: 2, supports: supports.map((n) => ({ name: n })) })),
    passives: { allocated, attributeChoices: choices, questRewards: Object.keys(start).map((k) => `+${have[k] - start[k]} to ${WORD[k]}`), jewelSockets: 0 },
  };
}
const grenades = [['Siege Ballista', 10], ['Artillery Ballista', 9], ['Mortar Cannon', 10], ['Voltaic Grenade', 9]];
const guided = (c, more = {}) => attributePlan({ character: c, tree, gems, bases, build, notes, ...activeBracket(build, c), ...more });
const unguided = (c) => attributePlan({ character: c, tree, gems, bases });
const general = (p) => p.picks[p.general];
const row = (p, k) => p.ledger.find((r) => r.attr === k);

test('a skill gem needs what Path of Building\'s formula gives for its level and share', () => {
  // The player's level 8 Frost Wall asks character level 26: the game refused it at 42 Intelligence.
  assert.equal(gemRequirement(26, 100), 48);
  // A grenade (half Strength, half Dexterity) at gem levels 10 to 13.
  assert.deepEqual([36, 41, 46, 52].map((l) => gemRequirement(l, 50)), [37, 41, 46, 51]);
  assert.equal(gemRequirement(52, 100), 92, 'Comet at gem level 13');
  assert.equal(gemRequirement(52, 0), 0, 'no share, no requirement');
  assert.equal(gemRequirement(52, 100, true), 0, 'a support gem has none of its own');
  assert.equal(gemRequirement(3, 50), 0, 'under 8 the game asks nothing');
});

test('the gem data holds each skill gem\'s shares and each support\'s colour, read from the game\'s tables', () => {
  const lua = '\t["Metadata/Items/Gems/SkillGemA"] = {\n\t\tname = "Alpha",\n\t\ttags = {\n\t\t\tgrenade = true,\n\t\t},\n\t\treqStr = 50,\n\t\treqDex = 50,\n\t\treqInt = 0,\n\t},\n\t["Metadata/Items/Gems/SupportGemB"] = {\n\t\tname = "Beta",\n\t\ttags = {\n\t\t\tsupport = true,\n\t\t},\n\t\treqStr = 0,\n\t\treqDex = 0,\n\t\treqInt = 100,\n\t},\n';
  assert.deepEqual(parseShares(lua), { Alpha: [50, 50, 0] }, 'a support is left out: it asks a flat 5');
  const sup = 'skills["SupportBetaPlayer"] = {\n\tname = "Beta",\n\tcolor = 3,\n\tsupport = true,\n\tlevels = {\n\t},\n}\nskills["SupportGammaPlayer"] = {\n\tname = "Gamma",\n\thidden = true,\n\tcolor = 1,\n\tsupport = true,\n}\nskills["SupportDeltaPlayer"] = {\n\tname = "Delta",\n\tcolor = 2,\n\tsupport = true,\n}\n';
  assert.deepEqual(parseSupportColours(sup), { Beta: 'int', Delta: 'dex' });
  assert.deepEqual([gems.shares['Voltaic Grenade'], gems.shares['Frost Wall'], gems.shares.Comet, gems.shares['Scavenged Plating'], gems.shares['Elemental Invocation']], [[50, 50, 0], [0, 0, 100], [0, 0, 100], [100, 0, 0], [0, 50, 50]]);
  assert.deepEqual([gems.supports['Ammo Conservation II'], gems.supports['Armour Break II'], gems.supports['Cold Exposure']], ['dex', 'str', 'int']);
  assert.equal(gems.skills['Voltaic Grenade'][12], 46, 'the level table is still there');
});

test('short now: the largest shortfall is picked, and a replaced skill is listed apart, not counted', () => {
  const gloves = piece('gloves', 'Tight Gloves', { requirements: { int: 30 } });
  const c = mk({ have: { str: 57, dex: 61, int: 17 }, skills: [...grenades, ['Frost Wall', 8]], gear: [gloves, piece('helmet', 'Tall Helm', { requirements: { dex: 70 } })] });
  const p = guided(c);
  const pick = general(p);
  assert.deepEqual([pick.attr, pick.tier, pick.headline], ['int', 1, 'Pick Intelligence']);
  assert.match(pick.why[0], /13 Intelligence short now: you have 17, and 30 is needed for your Tight Gloves/);
  assert.match(pick.why[1], /also short of 9 Dexterity \(70 is needed for your Tall Helm\)/, 'the smaller gap is named second');
  assert.equal(row(p, 'int').shortNow, 13);
  // Frost Wall needs 48 Intelligence, but Voltaic Grenade has replaced it: it is said, and not counted.
  assert.equal(p.needs.some((n) => /Frost Wall/.test(n.what)), false);
  assert.deepEqual(p.notCounted.map((n) => [n.skill, n.by, n.needs[0].need, n.needs[0].short]), [['Frost Wall', 'Voltaic Grenade', 48, 31]]);
  assert.match(p.notCounted[0].text, /not counted: Voltaic Grenade has taken its place\. It needs 48 Intelligence, and you are 31 Intelligence short/);
  // Without the gloves and the helmet nothing the player uses is short, whatever Frost Wall asks.
  const fine = guided(mk({ have: { str: 57, dex: 61, int: 17 }, skills: [...grenades, ['Frost Wall', 8]] }));
  assert.equal(general(fine).tier, 3);
});

test('short before the bracket ends: the attribute that comes up short soonest', () => {
  // 42 Strength carries level 11 grenades (41, character level 41) but not level 12 (46, level 46).
  const p = guided(mk({ have: { str: 42, dex: 61, int: 42 }, skills: grenades }));
  const pick = general(p);
  assert.deepEqual([pick.attr, pick.tier], ['str', 2]);
  assert.match(pick.why[0], /Strength runs short first: you have 42, and 46 is needed for Siege Ballista, Artillery Ballista, Mortar Cannon and Voltaic Grenade at gem level 12 at character level 46/);
  assert.deepEqual([row(p, 'str').firstShort.at, row(p, 'str').firstShort.need, row(p, 'str').shortNow], [46, 46, 0]);
  assert.equal(p.needs.some((n) => n.at > 51), false, 'nothing past the bracket\'s last level is counted here');
  // Both short at the same level: the larger gap goes first.
  assert.equal(general(guided(mk({ have: { str: 42, dex: 44, int: 42 }, skills: grenades }))).attr, 'str');
  // Dexterity short sooner (level 41, for level 11 grenades) beats a larger Strength gap at 46.
  const sooner = general(guided(mk({ have: { str: 41, dex: 40, int: 42 }, skills: grenades })));
  assert.deepEqual([sooner.attr, sooner.tier], ['dex', 2]);
  assert.match(sooner.why[1], /After that: Strength/);
  // The guide's weapon for the player's level, when the player does not wear that base yet (a Bombard Crossbow: 34 and 34).
  const weapon = guided(mk({ level: 33, have: { str: 30, dex: 61, int: 42 }, skills: [] }));
  assert.deepEqual([general(weapon).attr, general(weapon).tier], ['str', 2]);
  assert.match(general(weapon).why[0], /34 is needed for a Bombard Crossbow \(the guide's weapon from level 33\)/);
  const worn = guided(mk({ level: 33, have: { str: 30, dex: 61, int: 42 }, skills: [], gear: [piece('weapon', 'Old Bow', { base: 'Bombard Crossbow' })] }));
  assert.equal(worn.needs.some((n) => n.kind === 'weapon'), false, 'not asked for again once the player wears that base');
});

test('nothing short: the least to spare, with what is coming at the next bracket', () => {
  const ring = piece('ringLeft', 'Iron Loop', { explicit: ['+11 to Strength'] });
  // 52 Strength in all, 11 of it from one ring.
  const c = mk({ have: { str: 41, dex: 61, int: 42 }, skills: grenades, gear: [ring, piece('gloves', 'Vortex Hand', { requirements: { int: 17 } })] });
  const p = guided(c);
  const pick = general(p);
  assert.deepEqual([pick.attr, pick.tier, pick.headline], ['str', 3, 'Pick Strength']);
  assert.deepEqual(p.ledger.map((r) => [r.have, r.need, r.spare]), [[52, 46, 6], [61, 46, 15], [42, 17, 25]]);
  assert.equal(pick.why[0], 'Strength has the least to spare: 52, 46 needed.', 'the reason comes first, at a glance');
  assert.match(pick.why[1], /^46 is needed for .* at gem level 12 \(character level 46\), which leaves 6\. To spare on the others: Dexterity 15 and Intelligence 25\.$/);
  assert.ok(pick.why.includes('11 of your Strength comes from your Iron Loop: without it you would have 41.'), 'a piece the player leans on is named');
  assert.ok(pick.why.includes('5 Strength also gives 10 maximum Life.'));
  assert.match(pick.source, /Guide: attribute nodes are "whatever is short at the time"\. This page's own rule: the attribute/);
  // The level 52 swap: Comet at gem level 13, and the respec's attribute nodes against it.
  assert.deepEqual([p.later.level, p.later.needs.int.need, p.later.needs.str.need, p.later.needs.dex.need, p.later.nodes, p.later.covered], [52, 92, 51, 51, 34, true]);
  assert.match(p.later.text, /Coming at level 52 \(the guide's lvl 52 Swap setup\): 92 Intelligence is needed for Comet at gem level 13, and it needs 51 Strength and 51 Dexterity\. Its tree has 34 attribute nodes\./);
  assert.match(p.later.text, /of the 34 still to pick cover all of it, so nothing needs saving for it now\./);
  // The player's socketed support gems count 5 each, by colour (Path of Building's rule).
  const sup = guided(mk({ skills: [['Siege Ballista', 10, ['Ammo Conservation II', 'Armour Break II', 'Aftershock I']], ['Voltaic Grenade', 9, ['Cold Exposure']]] }));
  assert.deepEqual(sup.needs.filter((n) => n.kind === 'supports' && n.when === 'now').map((n) => [n.attr, n.need]).sort(), [['dex', 5], ['int', 5], ['str', 10]]);
});

test('a respec its tree cannot cover: a node that stays takes what will be short there, one that goes helps now', () => {
  // A made-up guide: its second setup needs 92 Intelligence and its tree keeps one attribute node.
  const [stays, goes] = [42350, 28370];
  const small = {
    brackets: [
      { id: 'a', title: 'early', levels: { from: 1, to: 51 }, skills: { gems: [{ skill: 'Siege Ballista', supports: [] }] }, passives: { main: [stays, goes], attributes: {} }, equipment: { slots: {} } },
      { id: 'b', title: 'late', levels: { from: 52, to: 60 }, skills: { gems: [{ skill: 'Comet', supports: [] }] }, passives: { main: [stays], attributes: {} }, equipment: { slots: {} } },
    ],
  };
  const c = mk({ have: { str: 57, dex: 61, int: 42 }, skills: [['Siege Ballista', 10]] });
  const p = attributePlan({ character: c, tree, gems, bases, build: small, notes: null, bracket: small.brackets[0], swapWaiting: null });
  assert.equal(p.later.covered, false);
  assert.match(p.later.text, /even all 1 cannot cover it/);
  const [a, b] = [p.picks[p.nodes[stays].pick], p.picks[p.nodes[goes].pick]];
  assert.deepEqual([p.nodes[stays].stays, a.attr, a.tier], [true, 'int', 3]);
  assert.match(a.why[1], /This node stays in the guide's late tree, and Intelligence is what that setup will be short of: 92 is needed for Comet at gem level 13/);
  assert.deepEqual([p.nodes[goes].stays, b.attr], [false, 'str'], 'the node the respec gives back takes the least to spare now');
  assert.ok(b.why.some((l) => /not in the guide's late tree, so the point comes back at that respec/.test(l)));
});

test('nothing the player uses asks for an attribute: it says so, and what a point of each gives', () => {
  const pick = general(unguided(mk({ skills: [] })));
  assert.deepEqual([pick.attr, pick.tier], [null, 4]);
  assert.match(pick.headline, /nothing you use asks for an attribute/);
  assert.match(pick.why[1], /Strength 2 maximum Life, Dexterity 6 Accuracy, Intelligence 2 maximum Mana/);
});

test('without a guide the skills the player holds are looked at one gem level ahead, and the page says whose choice that is', () => {
  const p = unguided(mk({ have: { str: 57, dex: 61, int: 50 }, skills: [['Frost Wall', 8]] }));
  // Level 8 needs 48 (met); level 9 (character level 31) needs 57; level 10 is not looked at.
  assert.deepEqual(p.needs.filter((n) => n.attr === 'int').map((n) => [n.when, n.need, n.at]), [['now', 48, 39], ['ahead', 57, 31]]);
  assert.deepEqual([general(p).attr, general(p).tier], ['int', 2]);
  assert.match(p.horizon, /one gem level ahead on each skill you hold \(how far to look is this project's own choice: there is no guide in use\)/);
  assert.equal(p.later, null);
});

test('"reduced Attribute Requirements" passives lower what a gem needs, rounded down', () => {
  const bomb = [['Frost Wall', 8]];
  const one = unguided(mk({ skills: bomb, allocated: [35688] }));
  assert.equal(one.rules.reducedBy, 4);
  assert.equal(one.needs.find((n) => n.when === 'now' && n.attr === 'int').need, 46, '48 less 4%, rounded down');
  const two = unguided(mk({ skills: bomb, allocated: [35688, 38138] }));
  assert.equal(two.needs.find((n) => n.when === 'now' && n.attr === 'int').need, 44, '48 less 8%, rounded down');
  assert.match(two.notes[0], /lower attribute requirements by 8%/);
  assert.equal(unguided(mk({ skills: bomb })).needs.find((n) => n.when === 'now' && n.attr === 'int').need, 48);
  assert.deepEqual(requirementRules(mk({ allocated: [35688] }), tree), { inc: -4, multiplier: 0.96, highest: false, other: [] });
});

test('Adaptive Capability: a gem is held against the highest attribute', () => {
  const c = { have: { str: 30, dex: 50, int: 20 }, skills: [['Frost Wall', 8]] };
  const without = unguided(mk(c));
  assert.deepEqual([general(without).attr, general(without).tier, row(without, 'int').shortNow], ['int', 1, 28]);
  const withIt = unguided(mk({ ...c, allocated: [53108] }));
  assert.equal(withIt.rules.highest, true);
  const need = withIt.needs.find((n) => n.when === 'now' && n.kind === 'gem');
  assert.deepEqual([need.attr, need.need, need.highest, need.asked], ['dex', 48, true, 'int'], 'counted against Dexterity, the player\'s highest');
  assert.equal(row(withIt, 'int').shortNow, 0);
  assert.equal(general(withIt).tier, 2, 'only the next gem level (57) is short, and of the player\'s highest attribute');
  assert.equal(general(withIt).attr, 'dex');
  assert.ok(withIt.notes.some((n) => /Adaptive Capability/.test(n)));
  assert.deepEqual(gemNeedsNow(withIt), [{ attr: 'highest', need: 48, what: 'Frost Wall (level 8)' }]);
});

test('a "replaces" rule ends with its untilLevel, held against the bracket in use', () => {
  const n = withDefaults(notes);
  assert.equal(n.skills['Voltaic Grenade'].untilLevel, 51, 'the guide\'s level 52 setup uses Frost Wall again');
  const by = (title) => build.brackets.find((b) => b.title === title);
  const c = mk({ level: 52, skills: [['Voltaic Grenade', 9], ['Frost Wall', 8], ['Comet', 13]] });
  const mine = new Map(c.skills.map((s) => [s.name, s]));
  assert.deepEqual([...replacedSkills(c, by('lvl 33-51'), n, mine).keys()], ['Frost Wall']);
  assert.deepEqual([...replacedSkills(c, by('lvl 52 Swap'), n, mine).keys()], [], 'past the rule\'s end');
  assert.deepEqual([...replacedSkills(c, by('Endgame'), n, mine).keys()], [], 'a bracket with no levels is past every end');
  // Level 55 and still on grenades: the bracket in use is the one before the swap, so it still holds.
  const waiting = mk({ level: 55, skills: [['Voltaic Grenade', 9], ['Frost Wall', 8]] });
  assert.equal(activeBracket(build, waiting).bracket.title, 'lvl 33-51');
  assert.equal(guided(waiting).notCounted[0]?.skill, 'Frost Wall');
  assert.match(general(guided(waiting)).why.join(' '), /at level 55, still on the guide's lvl 33-51 setup/);
  assert.match(guided(waiting).later.text, /^When you move to the guide's lvl 52 Swap setup: 92 Intelligence is needed for Comet at gem level 13/);
  // After the swap Frost Wall is counted again, and the advice says nothing of it being replaced.
  const after = guided(c);
  assert.deepEqual(after.notCounted, []);
  assert.ok(after.needs.some((x) => x.what === 'Frost Wall (level 8)'));
  const real = fixture();
  real.level = 52;
  for (const name of ['Voltaic Grenade', 'Comet']) real.skills.push({ ...real.skills.find((s) => s.name === 'Frost Wall'), name });
  assert.equal(advise(real, build, notes, tree).steps.some((s) => /has taken the place of Frost Wall/.test(s.title)), false);
});

test('the guide\'s pick on a node is raised only while its reason holds and the player is short', () => {
  const go = (c) => withAttributes(advise(c, build, notes, tree), { character: c, tree, gems, bases, build, notes, ...activeBracket(build, c) });
  // The fixture: level 25, Frost Wall in use, Strength picked where the guide picks Intelligence,
  // and 40 Intelligence against the 48 Frost Wall needs at gem level 8 (character level 26). Gem
  // level 9 asks character level 31, where the guide replaces Frost Wall: that is not looked at.
  const c = fixture();
  const a = go(c);
  assert.deepEqual(a.passives.attributeDiffs.map((d) => [d.id, d.have, d.guide, d.short]), [[42350, 'Strength', 'Intelligence', 8]]);
  assert.match(a.passives.attributeDiffs[0].text, /The guide picks Intelligence on this node and you picked Strength\. Guide: "Intelligence while Frost Wall is in use/);
  assert.deepEqual([a.attributes.nodes[42350].guide.holds, a.attributes.nodes[42350].guide.lapsed], [true, null]);
  // Enough Intelligence: the reason holds but nothing is short, so nothing is raised.
  const rich = fixture();
  rich.equipment.find((i) => i.slot === 'amulet').explicit.push('+40 to Intelligence');
  const b = go(rich);
  assert.deepEqual(b.passives.attributeDiffs, []);
  assert.match(b.attributes.nodes[42350].guide.text, /You have enough Intelligence for that without this node/);
  // A node not taken where the guide names a pick and its reason holds: the guide's pick leads.
  const open = fixture();
  open.equipment.find((i) => i.slot === 'amulet').explicit.push('+40 to Intelligence');
  open.passives.allocated = open.passives.allocated.filter((id) => id !== 28510);
  delete open.passives.attributeChoices[28510];
  const o = go(open).attributes;
  const led = o.picks[o.nodes[28510].pick];
  assert.deepEqual([led.attr, led.fromGuide, led.headline], ['int', true, 'Pick Intelligence']);
  assert.match(led.source, /^Guide: its pick for this node/);
  // Voltaic Grenade held: the guide's reason (keep Frost Wall levelled) no longer holds. Nothing raised.
  const swapped = fixture();
  swapped.level = 31;
  swapped.skills.push({ ...swapped.skills.find((s) => s.name === 'Mortar Cannon'), name: 'Voltaic Grenade' });
  const s = go(swapped);
  assert.deepEqual(s.passives.attributeDiffs, []);
  const g = s.attributes.nodes[42350].guide;
  assert.deepEqual([g.holds, g.lapsed], [false, 'Voltaic Grenade has taken the place of Frost Wall for you, so that reason no longer holds.']);
  assert.match(g.text, /^Guide: it picks Intelligence on this node\. Its reason: "Intelligence while Frost Wall is in use.*that reason no longer holds\.$/);
  assert.deepEqual(s.attributes.nodes[42350].lines, ['Nothing to change.']);
  assert.equal(s.attributes.nodes[61438].guide.text, 'Guide: it picks Strength on this node too.');
});

test('a taken node says what was picked, and when changing it would cover a shortfall', () => {
  const gloves = piece('gloves', 'Tight Gloves', { requirements: { int: 46 } });
  const c = mk({ have: { str: 57, dex: 61, int: 42 }, skills: grenades, gear: [gloves], allocated: [42350, 28510], choices: { 42350: 'Strength', 28510: 'Intelligence' } });
  // The two picks come on top: 62 Strength and 47 Intelligence, so 46 is met.
  assert.deepEqual(guided(c).nodes[42350].lines, ['Nothing to change.']);
  const tight = mk({ have: { str: 57, dex: 61, int: 38 }, skills: grenades, gear: [gloves], allocated: [42350, 28510], choices: { 42350: 'Strength', 28510: 'Intelligence' } });
  const p = guided(tight);
  assert.equal(row(p, 'int').shortNow, 3);
  assert.deepEqual(p.nodes[42350].change, { to: 'int', word: 'Intelligence' });
  assert.match(p.nodes[42350].lines[0], /Changing this pick to Intelligence would cover it: you are 3 Intelligence short for your Tight Gloves, and Strength has 16 to spare\. .* refunding a passive point costs gold\./);
  assert.deepEqual(p.nodes[28510].lines, ['Nothing to change.'], 'a node already on the short attribute has nothing to change');
  // No Strength to spare: changing the pick would only move the gap.
  const none = mk({ have: { str: 42, dex: 61, int: 38 }, skills: grenades, gear: [gloves], allocated: [42350], choices: { 42350: 'Strength' } });
  assert.deepEqual(guided(none).nodes[42350].lines, ['Nothing to change.']);
});

test('the advice carries the plan: a step for a shortfall, the pick on the next attribute node, and plain lines', () => {
  const c = fixture();
  c.equipment.find((i) => i.slot === 'gloves').requirements = { level: 24, int: 45 };
  const a = withAttributes(advise(c, build, notes, tree), { character: c, tree, gems, bases, build, notes, ...activeBracket(build, c) });
  const step = a.steps.find((s) => /^You are 5 Intelligence short for your /.test(s.title));
  assert.ok(step, 'a shortfall now is a step of its own');
  assert.deepEqual([step.source, step.area], ['Check', 'passives']);
  assert.match(step.detail, /45 Intelligence is needed and you have 40, so the game will not let you use it\. Take Intelligence on your next attribute node/);
  assert.deepEqual(a.steps.map((s) => s.id), a.steps.map((_, i) => i + 1), 'the steps are numbered again in order');
  assert.ok(a.steps.every((s, i) => i === 0 || a.steps[i - 1].weight >= s.weight));
  const lines = attributeLines(a.attributes);
  assert.match(lines[0], /^Attributes \(calculated; the game does not send them\): 77 Strength, 52 Dexterity, 40 Intelligence\.$/);
  assert.ok(lines.some((l) => /^Next attribute node.*: Pick Intelligence\. You are 5 Intelligence short now/.test(l)));
  assert.ok(lines.some((l) => /Intelligence: have 40; .*SHORT NOW by 5/.test(l)));
  // The next attribute node on the player's way is named from the passive plan's own path.
  const on = a.passives.order.find((o) => o.path.some((p) => p.kind === 'attribute'));
  if (on) assert.deepEqual([a.attributes.next.toward, a.attributes.next.id], [on.target, on.path.find((p) => p.kind === 'attribute').id]);
  // A class the tree data has no starting attributes for gets no guess.
  assert.deepEqual(attributePlan({ character: { ...mk(), class: 'Nobody' }, tree, gems, bases }).known, false);
});

test('the Armoury blocks a swap that would drop an attribute under what a skill gem needs', () => {
  const ring = piece('ringLeft', 'Iron Loop', { explicit: ['+11 to Strength'] });
  const c = mk({ have: { str: 41, dex: 61, int: 42 }, skills: grenades, gear: [ring] });
  const attributes = { str: 52, dex: 61, int: 42 };
  const needs = [{ attr: 'str', need: 46, what: 'Siege Ballista (level 12)' }, { attr: 'str', need: 37, what: 'Artillery Ballista (level 9)' }, { attr: 'int', need: 60, what: 'Frost Wall (level 9)' }];
  const plain = piece('ringLeft', 'Plain Band', { explicit: ['+20 to maximum Life'] });
  const swap = compare(plain, ring, c, attributes, 'ringLeft', 75, needs);
  assert.deepEqual(swap.cautions.filter((k) => k.tone === 'block').map((k) => k.text), ['Strength would fall to 41, and Siege Ballista (level 12) needs 46.'], 'the largest need it breaks, once; a need the player does not meet now is not the swap\'s doing');
  assert.equal(swap.blocked, true);
  // A swap that lowers Strength and still leaves enough for every gem is not blocked.
  assert.equal(compare(plain, ring, c, attributes, 'ringLeft', 75, needs.filter((n) => n.need !== 46)).blocked, false);
  const same = compare(piece('ringLeft', 'Other Loop', { explicit: ['+11 to Strength', '+20 to maximum Life'] }), ring, c, attributes, 'ringLeft', 75, needs);
  assert.equal(same.blocked, false);
  assert.equal(compare(plain, ring, c, attributes, 'ringLeft', 75).blocked, false, 'with no gem needs handed in, nothing is claimed');
  // With Adaptive Capability the highest attribute after the swap is what counts.
  const high = compare(plain, ring, c, attributes, 'ringLeft', 75, [{ attr: 'highest', need: 58, what: 'Frost Wall (level 9)' }]);
  assert.equal(high.blocked, false, 'Dexterity, the player\'s highest, does not move');
});

test('the server\'s state and its text summary carry the attribute advice', async () => {
  const s = await startTestServer();
  try {
    const st = await (await fetch(`${s.url}api/state`)).json();
    const a = st.advice.attributes;
    assert.equal(a.known, true);
    assert.deepEqual(a.ledger.map((r) => r.have), [77, 52, 40]);
    assert.equal(a.picks[a.general].headline, 'Pick Intelligence');
    assert.deepEqual(st.advice.passives.attributeDiffs.map((d) => d.id), [42350]);
    const text = await (await fetch(`${s.url}api/summary.txt`)).text();
    assert.match(text, /Attributes \(calculated; the game does not send them\): 77 Strength, 52 Dexterity, 40 Intelligence\./);
    assert.match(text, /Next attribute node[^\n]*: Pick Intelligence\./);
    assert.doesNotMatch(text, /the character read does not say how much/);
  } finally { await s.stop(); }
});
