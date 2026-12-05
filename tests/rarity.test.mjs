// Rarity gear: a piece with "increased Rarity of Items found" is kept and comes first in the alt
// gear tab, and is never marked "Sell". Two magic pieces stand for it here, in the format the game
// copies: a mask with two rarity lines (10% and 8%, level 8) and a ring with one (6%, level 2).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { altBox, boxList, rarityList, reasonText } from '../companion/lib/altgear.mjs';
import { judgeItem } from '../companion/lib/advisor.mjs';
import { normalizeCharacter, rarityOf } from '../companion/lib/character.mjs';
import { wordingIndex } from '../companion/lib/hoverreader.mjs';
import { parseItemText, slotFor } from '../companion/lib/itemtext.mjs';
import { glance, upgradePicks } from '../companion/lib/stash.mjs';
import { upgradesView } from '../companion/lib/upgrades.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const json = (f) => JSON.parse(readFileSync(join(root, f), 'utf8'));
const read = (f) => readFileSync(join(root, f), 'utf8');
const index = wordingIndex(join(root, 'companion/data/wording.json'));
const build = json('tests/fixtures/guides/test-fixture-mercenary/build.json');
const notes = json('tests/fixtures/guides/test-fixture-mercenary/notes.json');
const tree = json('companion/data/tree.json');
const character = () => normalizeCharacter(structuredClone(json('tests/fixtures/character.json')), tree, '2026-11-20T19:45:00.000Z');

const MASK = 'Item Class: Helmets\nRarity: Magic\nMagpie\'s Hewn Mask of Plunder\n--------\nEvasion Rating: 20\nEnergy Shield: 13\n--------\nRequires: Level 8\n--------\nItem Level: 11\n--------\n{ Prefix Modifier "Magpie\'s" (Tier: 3) }\n10(8-11)% increased Rarity of Items found\n{ Suffix Modifier "of Plunder" (Tier: 3) }\n8(6-10)% increased Rarity of Items found';
const RING = 'Item Class: Rings\nRarity: Magic\nGlinting Lazuli Ring of Plunder\n--------\nRequires: Level 2\n--------\nItem Level: 7\n--------\n{ Implicit Modifier \u2014 Mana }\n+23(20-30) to maximum Mana\n--------\n{ Prefix Modifier "Glinting" (Tier: 9) \u2014 Damage, Physical, Attack }\nAdds 1(1-2) to 3 Physical Damage to Attacks\n{ Suffix Modifier "of Plunder" (Tier: 3) }\n6(6-10)% increased Rarity of Items found';
// Made up, to stand beside them: a helmet with more of everything the guide ranks and no rarity, boots with movement speed, and a helmet nobody has identified.
const PLAIN = 'Item Class: Helmets\nRarity: Rare\nGrim Crest\nHewn Mask\n--------\nEvasion Rating: 20\nEnergy Shield: 13\n--------\nRequires: Level 8\n--------\nItem Level: 11\n--------\n+30 to maximum Life\n+20% to Fire Resistance';
const BOOTS = 'Item Class: Boots\nRarity: Rare\nGale Step\nStraw Sandals\n--------\nEnergy Shield: 10\n--------\nRequires: Level 5\n--------\nItem Level: 11\n--------\n15% increased Movement Speed\n+20 to maximum Life';
const UNKNOWN = 'Item Class: Helmets\nRarity: Magic\nHewn Mask\n--------\nEvasion Rating: 20\nEnergy Shield: 13\n--------\nRequires: Level 8\n--------\nItem Level: 11\n--------\nUnidentified';
const entry = (key, text, tab = 3) => { const parsed = parseItemText(text); return { key, text, parsed, slot: slotFor(parsed.itemClass), worn: null, lastSeen: '2026-12-04T19:00:00.000Z', via: 'copy', place: { kind: 'tab', tab, sure: true, label: `in stash tab ${tab}`, cell: null } }; };
const entries = () => [entry('boots', BOOTS, 1), entry('plain', PLAIN, 1), entry('mask', MASK), entry('ring', RING), entry('unknown', UNKNOWN)];

test('a piece\'s rarity is its lines added together, and a piece without the line has none', () => {
  assert.equal(rarityOf(parseItemText(MASK)), 18, 'the mask\'s 10% and 8%');
  assert.equal(rarityOf(parseItemText(RING)), 6);
  assert.equal(rarityOf(parseItemText(PLAIN)), 0);
  assert.equal(rarityOf(parseItemText(UNKNOWN)), 0, 'an unidentified piece has no lines to read');
  assert.equal(rarityOf(['12% increased Rarity of Items found', '+20 to maximum Life']), 12, 'lines alone are taken too');
});

test('rarity is a reason of its own in the alt gear tab, compared only with itself, and it gets room first', () => {
  const alt = altBox(entries(), [], index, { tab: 4, first: ['rarity'] });
  const all = alt.classes.flatMap((c) => c.pieces);
  const mask = all.find((p) => p.key === 'mask');
  const ring = all.find((p) => p.key === 'ring');
  const why = (p) => p.reasons.filter((r) => r.purpose === 'rarity').map((r) => reasonText(r, p.classLabel));
  assert.deepEqual(why(mask), ['most rarity of your helmets: 18%, from level 8']);
  assert.deepEqual(why(ring), ['one of your two best rings for rarity: 6%, from level 2']);
  assert.deepEqual([mask.rarityFound, ring.rarityFound, mask.fits, ring.fits], [18, 6, true, true]);
  // Room is given to the rarity pieces before anything else, the boots with movement speed included.
  assert.deepEqual(alt.roomOrder.slice(0, 2).sort(), ['mask', 'ring']);
  assert.ok(alt.roomOrder.indexOf('boots') > 1);
  // Seen together: every rarity piece, most first within a level's reach.
  assert.deepEqual(alt.rarity.map((r) => [r.key, r.value, r.level, r.fits]), [['ring', 6, 2, true], ['mask', 18, 8, true]]);
  // The list another program reads carries the number and the reason.
  const list = boxList(alt);
  assert.deepEqual(list.filter((x) => x.rarityFound).map((x) => [x.base, x.rarityFound, x.why.some((w) => /rarity/.test(w))]).sort(), [['Hewn Mask', 18, true], ['Lazuli Ring', 6, true]]);
  assert.equal(list.find((x) => x.name === 'Gale Step').rarityFound, null);
  assert.equal(list.find((x) => x.name === 'Gale Step').rarity, 'Rare', 'the list\'s `rarity` stays the item\'s own: Rare, Magic')
  // And every rarity piece on its own list, in the tab or not, with where it lies: none is to be sold.
  assert.deepEqual(rarityList(alt).map((x) => [x.base, x.rarity, x.rarityFound, x.level, x.inBox, x.place.tab]), [['Lazuli Ring', 'Magic', 6, 2, true, 3], ['Hewn Mask', 'Magic', 18, 8, true, 3]]);
  // A piece nobody has identified has nothing to compare: it is neither kept for rarity nor turned away for lacking it.
  assert.deepEqual(alt.left.map((l) => [l.key, l.why]), [['unknown', 'Not identified, so there is nothing to compare yet']]);
  assert.ok(!alt.rarity.some((r) => r.key === 'unknown'));

  // Without the player's word, rarity is still a reason; it is only not given room ahead of the rest.
  const plain = altBox(entries(), [], index, { tab: 4 });
  assert.equal(plain.classes.flatMap((c) => c.pieces).find((p) => p.key === 'mask').reasons.some((r) => r.purpose === 'rarity'), true);
  assert.equal(plain.roomOrder[0], 'boots', 'movement speed comes first in the levelling guide\'s order');
});

test('a second piece with rarity that is no step up is kept as a spare, never left with no reason', () => {
  const lesser = 'Item Class: Helmets\nRarity: Magic\nHewn Mask of Plunder\n--------\nEvasion Rating: 20\nEnergy Shield: 13\n--------\nRequires: Level 8\n--------\nItem Level: 11\n--------\n8(6-10)% increased Rarity of Items found';
  const alt = altBox([...entries(), entry('lesser', lesser)], [], index, { tab: 4, first: ['rarity'] });
  const p = alt.classes.flatMap((c) => c.pieces).find((x) => x.key === 'lesser');
  assert.equal(p.status, 'wanted');
  assert.deepEqual(p.reasons.map((r) => reasonText(r, p.classLabel)), ['a spare with rarity: 8%, from level 8']);
  assert.ok(alt.roomOrder.indexOf('lesser') < alt.roomOrder.indexOf('boots'), 'a spare still gets room before the rest');
  assert.ok(alt.roomOrder.indexOf('mask') < alt.roomOrder.indexOf('lesser'), 'after the pieces that are the most at their level');
});

test('a piece with rarity is never "Sell": kept for rarity and not for the player\'s build, said in one sentence', () => {
  const c = character();
  for (const [text, n] of [[MASK, 18], [RING, 6]]) {
    const parsed = parseItemText(text);
    const v = judgeItem(parsed, c, build, notes);
    const g = glance({ parsed, v });
    assert.equal(g.word, 'Keep', `${parsed.base}: ${g.reason}`);
    if (v.verdict === 'skip') assert.match(g.reason, new RegExp(`^Kept for its ${n}% increased Rarity of Items found, not for your build: `));
    assert.doesNotMatch([g.reason, ...v.reasons].join(' '), /Sell it/);
  }
  // The same piece without the line is judged as before.
  const bare = parseItemText(MASK.replace(/\{ Prefix[^\n]*\n[^\n]*\n\{ Suffix[^\n]*\n[^\n]*$/, '+3 to maximum Mana'));
  assert.equal(rarityOf(bare), 0);
  assert.equal(glance({ parsed: bare, v: judgeItem(bare, c, build, notes) }).word, 'Sell');
  // A kind of gear the guide does not use at all, with rarity on it, is not told to be sold either.
  const quiver = parseItemText('Item Class: Quivers\nRarity: Magic\nBroadhead Quiver of Plunder\n--------\nRequires: Level 2\n--------\nItem Level: 7\n--------\n9(6-10)% increased Rarity of Items found');
  const vq = judgeItem(quiver, c, build, notes);
  assert.equal(vq.verdict, 'skip');
  assert.doesNotMatch(vq.reasons.join(' '), /Sell it/);
  assert.equal(glance({ parsed: quiver, v: vq }).word, 'Keep');
  // Unidentified: nothing is known of it, so rarity decides nothing either way.
  const unknown = parseItemText(UNKNOWN);
  assert.equal(glance({ parsed: unknown, v: judgeItem(unknown, c, build, notes) }).word, 'Identify first');
  // The picks for a slot carry the same word.
  const picks = upgradePicks(entries(), c, build, notes);
  const cand = picks.flatMap((g) => g.candidates).find((x) => x.key === 'mask');
  assert.equal(cand.glance.word, 'Keep');
});

test('the Armoury says how much rarity the player wears and what the player\'s stash could add, each with what the swap loses', () => {
  const c = character();
  const es = entries();
  const picks = upgradePicks(es, c, build, notes);
  const view = upgradesView({ character: c, entries: es, picks, notes, tree });
  assert.equal(view.rarity.worn, rarityOf(c.equipment.filter((i) => !/^(flask|charm)/.test(i.slot)).flatMap((i) => [...i.implicit, ...i.explicit, ...i.rune, ...i.enchant])));
  const helmet = view.rarity.slots.find((s) => s.slot === 'helmet');
  assert.deepEqual([helmet.key, helmet.gain], ['mask', 18]);
  assert.ok(Array.isArray(helmet.loses) && Array.isArray(helmet.gains), 'what the swap changes besides, from the same ledger the Armoury shows');
  assert.equal(view.rarity.slots.find((s) => s.key === 'ring').gain, 6);
  assert.equal(view.rarity.most, view.rarity.slots.reduce((n, s) => n + s.gain, 0));
  assert.ok(!view.rarity.slots.some((s) => s.key === 'unknown' || s.key === 'plain'));
});

test('the page shows rarity as a tag and a list, and the settings hold what gets room first', () => {
  const page = read('web/stash.js');
  assert.match(page, /st-rarity/);
  assert.match(page, /Rarity gear/);
  assert.match(read('web/armoury.js'), /Rarity gear: /);
  assert.match(page, /rarityTag\(e\.rarityFound\)/);
  assert.match(read('companion/lib/config.mjs'), /first: \[\]/);
});
