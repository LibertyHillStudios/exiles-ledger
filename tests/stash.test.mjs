// The stash inventory, the upgrade picks, the whole-set totals, the search strings and the
// pictures. The items are the copies in tests/fixtures/stash-items.jsonl and the ones below, all
// made up in the format the game copies; the saved picture answer is in the shape the reader
// gives for a stash picture (tests/fixtures/snap-answer-tab2.txt).
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { request } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { totals, normalizeCharacter } from '../companion/lib/character.mjs';
import { parseItemText } from '../companion/lib/itemtext.mjs';
import { parseAnswer } from '../companion/lib/snapreader.mjs';
import { inventory, itemKey, keep, loadStash, notePicture, placeOf, STALE_MS, stashView, tidy, upgradePicks, wholeSet, trimWaiting } from '../companion/lib/stash.mjs';
import { operatorsOf, searchStrings, vendorString } from '../companion/lib/stashsearch.mjs';
import { startTestServer } from '../tools/test-server.mjs';
import { inTown, syncTownFlag } from '../companion/lib/townflag.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const json = (f) => JSON.parse(readFileSync(join(root, f), 'utf8'));
const build = json('tests/fixtures/guides/test-fixture-mercenary/build.json');
const notes = json('tests/fixtures/guides/test-fixture-mercenary/notes.json');
const tree = json('companion/data/tree.json');
const character = () => normalizeCharacter(json('tests/fixtures/character.json'), tree, '2026-11-20T19:45:00.000Z');
const REAL = readFileSync(join(root, 'tests/fixtures/stash-items.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((i) => ({ ...i, parsed: parseItemText(i.text) }));
const copy = (text, at = '2026-12-02T23:00:00.000Z') => ({ text, parsed: parseItemText(text), at, via: 'copied in game' });

const BOOTS = 'Item Class: Boots\nRarity: Rare\nStorm Trail\nBronze Greaves\n--------\nArmour: 74\n--------\nRequires: Level 22, 30 Str\n--------\nItem Level: 24\n--------\n20% increased Movement Speed\n+48 to maximum Life\n+21% to Lightning Resistance\n';
const SLOW_BOOTS = 'Item Class: Boots\nRarity: Rare\nGale Tread\nBronze Greaves\n--------\nArmour: 70\n--------\nRequires: Level 20\n--------\nItem Level: 22\n--------\n+90 to maximum Life\n+30% to Fire Resistance\n';
const HIGH_BOOTS = 'Item Class: Boots\nRarity: Rare\nDoom Stride\nBronze Greaves\n--------\nArmour: 80\n--------\nRequires: Level 60\n--------\nItem Level: 64\n--------\n30% increased Movement Speed\n+99 to maximum Life\n';
const RING = (name, mods) => `Item Class: Rings\nRarity: Rare\n${name}\nIron Ring\n--------\nRequires: Level 10\n--------\nItem Level: 20\n--------\n${mods.join('\n')}\n`;
const GOOD_RING = RING('Blood Loop', ['+40 to maximum Life', '+20% to Fire Resistance']);
const FAIR_RING = RING('Frost Coil', ['+30 to maximum Life', '+10% to Cold Resistance']);
const POOR_RING = RING('Dull Hoop', ['+5 to maximum Life']);
// Gale Whorl as worn by the fixture character, copied in the game's detailed format.
const WORN_RING = 'Item Class: Rings\nRarity: Rare\nGale Whorl\nSapphire Ring\n--------\nRequires: Level 12\n--------\nItem Level: 18\n--------\n{ Implicit Modifier \u2014 Elemental, Cold, Resistance }\n+25(20-30)% to Cold Resistance\n--------\n{ Prefix Modifier "Azure" \u2014 Mana }\n+18(15-24) to maximum Mana\n{ Suffix Modifier "of the Mongoose" \u2014 Attribute }\n+9(9-12) to Dexterity\n{ Suffix Modifier "of the Newt" \u2014 Life }\n2.4(2-4) Life Regeneration per second\n';

test('copies become one kept entry each, a repeat is not a second entry, a worn item is marked worn', () => {
  const stash = loadStash(null, REAL);
  assert.equal(stash.entries.length, 5, 'each of the five copies is kept');
  assert.equal(keep(stash, copy(REAL[0].text, '2026-12-02T23:10:00.000Z')).added, false, 'the same amulet copied again');
  assert.equal(stash.entries.length, 5);
  const amulet = stash.entries.find((e) => e.parsed.base === 'Azure Amulet');
  assert.equal(amulet.copies, 2);
  assert.equal(amulet.firstSeen, REAL[0].at);
  assert.equal(amulet.lastSeen, '2026-12-02T23:10:00.000Z');
  // A stack that has grown is the same stack.
  const orbs = REAL.find((i) => /Orb of Augmentation/.test(i.text)).text;
  assert.equal(itemKey(orbs), itemKey(orbs.replace('Stack Size: 1/30', 'Stack Size: 3/30')));
  assert.equal(keep(stash, copy(orbs.replace('Stack Size: 1/30', 'Stack Size: 3/30'))).added, false);
  assert.equal(stash.entries.find((e) => e.parsed.base === 'Orb of Augmentation').parsed.stackSize.have, 3, 'the newest copy is kept');

  keep(stash, copy(WORN_RING));
  keep(stash, copy(GOOD_RING));
  const inv = inventory(stash, character());
  assert.equal(inv.length, 7);
  assert.equal(inv.find((e) => e.parsed.name === 'Gale Whorl').worn, 'ringRight', 'the copy of the worn ring is marked worn');
  assert.equal(inv.find((e) => e.parsed.name === 'Blood Loop').worn, null);
  assert.equal(inv.find((e) => e.parsed.base === 'Azure Amulet').worn, null, 'a white amulet of a base the player does not wear');
  const twin = RING('Gale Whorl', ['+25% to Fire Resistance']).replace('Iron Ring', 'Sapphire Ring');
  assert.equal(inventory({ entries: [{ ...copy(twin), key: 'x' }], pictures: [] }, character())[0].worn, null, 'a same-named ring with other modifiers is not the worn one');
});

function pickStash() {
  const stash = loadStash(null, REAL);
  for (const t of [SLOW_BOOTS, BOOTS, HIGH_BOOTS, POOR_RING, FAIR_RING, GOOD_RING, WORN_RING]) keep(stash, copy(t));
  return stash;
}

test('the picks for a slot rank by the guide\'s rules', () => {
  const c = character();
  const entries = inventory(pickStash(), c);
  const picks = upgradePicks(entries, c, build, notes);
  const by = Object.fromEntries(picks.map((g) => [g.id, g]));

  // Boots: the guide never wears boots without movement speed, so the boots with the most Life
  // rank below the ones it calls an upgrade, and a pair above the player's level is not worn yet.
  const boots = by.boots;
  assert.equal(boots.action, 'Wear this');
  assert.deepEqual(boots.wear.map((w) => w.slot), ['boots']);
  const order = boots.candidates.map((x) => x.name);
  assert.equal(boots.candidates[0].name, 'Storm Trail', order.join(', '));
  assert.equal(boots.candidates[0].wear, 'boots');
  assert.deepEqual(boots.candidates[0].differences, ['+48 maximum Life', '+21% Lightning Resistance', '+20% movement speed']);
  assert.deepEqual(boots.candidates[0].requirements, { level: 22, str: 30 });
  const slow = boots.candidates.find((x) => x.name === 'Gale Tread');
  assert.equal(slow.verdict, 'skip');
  assert.equal(slow.source, 'Guide');
  assert.ok(order.indexOf('Gale Tread') > order.indexOf('Storm Trail'));
  const high = boots.candidates.find((x) => x.name === 'Doom Stride');
  assert.equal(high.needsLevel, 60);
  assert.equal(high.wear, null, 'needs level 60; the character is 25');

  // Rings: the best kept ring replaces the weakest worn one, the next replaces the other, and
  // a ring worse than both is not worn. The copy of the worn ring is not a candidate.
  const rings = by.rings;
  assert.deepEqual(rings.wear.map((w) => [w.slot, entries.find((e) => e.key === w.key).parsed.name]), [['ringLeft', 'Blood Loop'], ['ringRight', 'Frost Coil']]);
  assert.equal(rings.candidates.find((x) => x.name === 'Dull Hoop').wear, null);
  assert.ok(!rings.candidates.some((x) => x.name === 'Gale Whorl'));
  assert.equal(rings.candidates.find((x) => x.name === 'Frost Coil').comparedWith, 'Gale Whorl');

  // The fixture copies: the white amulet is about the same as the worn one, the mana flask recovers more.
  assert.equal(by.amulet.action, 'Keep what you wear');
  assert.equal(by.amulet.candidates[0].verdict, 'sidegrade');
  assert.equal(by.flaskMana.action, 'Wear this');
  assert.match(by.flaskMana.candidates[0].headline, /better than your Greater Mana Flask/);
  assert.equal(by.helmet.candidates.length, 0);
  assert.equal(by.helmet.action, 'Keep what you wear');
});

test('the whole-set totals equal the worn totals with the picked items swapped in', () => {
  const c = character();
  const entries = inventory(pickStash(), c);
  const picks = upgradePicks(entries, c, build, notes);
  const set = wholeSet(c, picks, entries);
  assert.equal(set.swaps, 4, 'boots, two rings and the mana flask');
  assert.deepEqual(set.now, totals(c));

  // Swapped by hand: each picked item's modifiers take the place of the piece in its slot.
  const swapped = structuredClone(c);
  for (const [slot, text] of [['boots', BOOTS], ['ringLeft', GOOD_RING], ['ringRight', FAIR_RING], ['flaskMana', REAL[4].text]]) {
    const p = parseItemText(text);
    swapped.equipment = swapped.equipment.filter((i) => i.slot !== slot).concat({ slot, implicit: p.implicit, explicit: p.explicit, rune: p.rune, enchant: p.enchant });
  }
  assert.deepEqual(set.after, totals(swapped));
  // Read off the items themselves: Life +48 +40 +30; Fire +20 against the Ruby Ring's 23; Cold +10
  // against Gale Whorl's 25; Lightning +21; movement +20. Two swaps lower a resistance.
  assert.deepEqual(set.change, { life: 118, fire: -3, cold: -15, lightning: 21, chaos: 0, movementSpeed: 20 });
  assert.deepEqual(set.drops, ['fire', 'cold']);
});

// The characters the guide's vendor string treats as operators, read straight from the string.
const SPECIAL = '"!|()[]^$.*+?{}';
function onlyGuideSyntax(text, guide) {
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') { assert.ok(guide.includes(text.slice(i, i + 2)), `${text} uses ${text.slice(i, i + 2)}, which the guide's string does not`); i++; continue; }
    if (SPECIAL.includes(text[i])) assert.ok(guide.includes(text[i]), `${text} uses ${text[i]}, which the guide's string does not`);
  }
  if (/\[[^\]]*-[^\]]*\]/.test(text)) assert.match(guide, /\[[^\]]*-[^\]]*\]/);
}

test('the search strings use only operators present in the guide vendor string', () => {
  const c = character();
  const { strings, vendor } = searchStrings(c, build);
  const guide = vendorString(build, null).text;
  assert.equal(vendor.text, guide);
  assert.match(guide, /^"!Item.Class/);
  assert.ok(strings.length >= 1 && strings.length <= 3);
  for (const s of strings) {
    onlyGuideSyntax(s.text, guide);
    assert.ok([...operatorsOf(s.text)].every((op) => operatorsOf(guide).has(op)));
    assert.ok(s.description.length > 20);
  }
  // For a level 25 character with 13 Life on the helmet and none on the belt, and boots
  // with no movement speed, against the guide's lvl 15-32 gear.
  assert.deepEqual(strings.map((s) => s.id), ['resistance', 'life', 'movement']);
  assert.match(strings[1].text, /\(Helmets\|Belts\)/);
  assert.equal(operatorsOf('"a+b?"').has('+'), true, 'the reader of operators sees a bare + and ?');
  assert.equal(operatorsOf('"a+b?"').has('?'), true);

  const fixtureGuide = json('tests/fixtures/guides/test-fixture-sorceress/build.json');
  const none = searchStrings(c, fixtureGuide);
  assert.deepEqual(none.strings, []);
  assert.match(none.why, /no vendor search string/);
  assert.deepEqual(searchStrings(c, null).strings, []);
});

const ANSWER = readFileSync(join(root, 'tests/fixtures/snap-answer-tab2.txt'), 'utf8');
const snapName = (ms) => `snap-${new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.(\d{3})Z$/, '-$1Z')}.png`;

test('a picture answer (saved) sets the tab of items copied within 60 seconds of it', async () => {
  const answer = parseAnswer(ANSWER);
  assert.equal(answer.stashOpen, true);
  assert.equal(answer.tab, 2);
  assert.equal(answer.gold, 18250);
  assert.throws(() => parseAnswer('I could not read it.'), /no JSON/);
  assert.equal(parseAnswer('{"stashOpen": false, "tab": 4, "itemCount": 9, "gold": 5}').tab, null, 'no stash open, no tab');

  // The rule, at its edges.
  const T = Date.parse('2026-12-03T00:58:02.330Z');
  const at = (ms) => new Date(T + ms).toISOString();
  const stash = { entries: [], pictures: [] };
  const two = notePicture(stash, snapName(T));
  assert.equal(two.at, at(0));
  assert.equal(placeOf(at(10_000), stash.pictures).kind, 'pending', 'the picture is not read yet');
  Object.assign(two, { status: 'read', answer });
  assert.deepEqual([placeOf(at(0), stash.pictures).tab, placeOf(at(30_000), stash.pictures).tab, placeOf(at(60_000), stash.pictures).tab], [2, 2, 2]);
  assert.equal(placeOf(at(60_001), stash.pictures).label, 'place not known', 'more than a minute after the picture');
  assert.equal(placeOf(at(-1), stash.pictures).label, 'place not known', 'copied before the picture was taken');
  Object.assign(notePicture(stash, snapName(T + 40_000)), { status: 'read', answer: { ...answer, tab: 4 } });
  assert.equal(placeOf(at(50_000), stash.pictures).tab, 4, 'the newer picture wins');
  Object.assign(notePicture(stash, snapName(T + 70_000)), { status: 'read', answer: parseAnswer('{"stashOpen": false}') });
  assert.equal(placeOf(at(80_000), stash.pictures).label, 'place not known', 'a picture with no stash open');
});

// ---- the list tidies itself ----------------------------------------------------------------------
// An item the player copied or pressed Ctrl over leaves the list by itself once a later whole check of its
// place does not find it. Nothing asks the player to say a tab was emptied.
const T = Date.parse('2026-12-03T00:58:02.330Z');
const names = (stash) => stash.entries.map((e) => e.parsed.name).sort();
const inTab2 = (extra = []) => {
  const stash = loadStash(null, []);
  Object.assign(notePicture(stash, snapName(T)), { status: 'read', answer: { stashOpen: true, tab: 2, itemCount: 2, stackables: [], gold: null } });
  keep(stash, copy(BOOTS, new Date(T + 5000).toISOString()));
  keep(stash, copy(GOOD_RING, new Date(T + 6000).toISOString()));
  for (const x of extra) keep(stash, x);
  return stash;
};
const look = (ms, rows, bag = ['...']) => ({ file: snapName(ms), at: new Date(ms).toISOString(), status: 'read', answer: { stashOpen: true, tab: 2, itemCount: null, stackables: [], gold: null }, grid: { left: 'stash', tab: 2, stash: rows, bag } });

test('a later look at a tab that shows it empty drops what was listed there, and only then', () => {
  const now = T + 7_200_000;
  const part = inTab2();
  part.pictures.push(look(T + 60_000, ['i..', '...']));
  assert.deepEqual(tidy(part, character(), now), [], 'one item is still in the tab: which one is not known, so both stay');
  const hidden = inTab2();
  hidden.pictures.push(look(T + 60_000, ['#..', '...']));
  assert.deepEqual(tidy(hidden, character(), now), [], 'a square that could not be seen may hold it');
  const earlier = inTab2();
  earlier.pictures.push(look(T - 60_000, ['...', '...']));
  assert.deepEqual(tidy(earlier, character(), now), [], 'a look from before the copies says nothing of them');
  const other = inTab2();
  other.pictures.push({ ...look(T + 60_000, ['...', '...']), grid: { left: 'stash', tab: 4, stash: ['...', '...'], bag: ['...'] } });
  assert.deepEqual(tidy(other, character(), now), [], 'another tab seen empty says nothing of tab 2');

  const empty = inTab2();
  empty.pictures.push(look(T + 60_000, ['...', '...']));
  const dropped = tidy(empty, character(), now);
  assert.deepEqual(dropped.map((d) => [d.name, d.why]).sort(), [['Blood Loop', 'a later look at stash tab 2 showed it empty'], ['Storm Trail', 'a later look at stash tab 2 showed it empty']]);
  assert.deepEqual(names(empty), [], 'both are off the list');
  assert.deepEqual(tidy(empty, character(), now), [], 'and nothing is dropped twice');
  // The page says what went: nothing leaves the list without a word.
  const view = stashView(empty, character(), { build, notes }, now);
  assert.deepEqual(view.tidied.map((d) => d.name).sort(), ['Blood Loop', 'Storm Trail']);
  assert.deepEqual(stashView(empty, character(), { build, notes }, now + 25 * 3_600_000).tidied, [], 'said for a day');
  assert.equal(loadStash(JSON.parse(JSON.stringify(empty))).dropped.length, 2, 'and kept in the saved file');
});

test('an item the pictures show sold or gone is dropped; a worn one never is', () => {
  const now = T + 7_200_000;
  const stash = loadStash(null, []);
  const { entry } = keep(stash, copy(BOOTS, new Date(T + 1000).toISOString()));
  stash.hovers.push({ file: 'a', status: 'read', at: new Date(T).toISOString(), left: 'other', tab: null, stash: null, bag: ['h..'], hovered: { area: 'bag', cells: [{ row: 0, col: 0 }], tab: null, by: 'highlight' }, copyKey: entry.key });
  assert.deepEqual(tidy(stash, character(), now), [], 'still in the bag at the last look');
  stash.hovers.push({ file: 'b', status: 'read', at: new Date(T + 4000).toISOString(), left: 'other', tab: null, stash: null, bag: ['...'], hovered: null });
  assert.deepEqual(tidy(stash, character(), now).map((d) => d.why), ['it was sold']);

  const worn = loadStash(null, []);
  Object.assign(notePicture(worn, snapName(T)), { status: 'read', answer: { stashOpen: true, tab: 2, itemCount: 1, stackables: [], gold: null } });
  keep(worn, copy(WORN_RING, new Date(T + 5000).toISOString()));
  worn.pictures.push(look(T + 60_000, ['...', '...']));
  assert.deepEqual(tidy(worn, character(), now), [], 'the worn ring is on the character, whatever a later look at the tab shows');
});

const call = (url, method = 'GET', body = null) => new Promise((resolve, reject) => {
  const req = request(url, { method, headers: body ? { 'content-type': 'application/json' } : {} }, (res) => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', (d) => { text += d; });
    res.on('end', () => resolve({ status: res.statusCode, text, json: () => JSON.parse(text) }));
  });
  req.on('error', reject);
  req.end(body ? JSON.stringify(body) : undefined);
});
const keepCopy = (url, text) => call(`${url}api/item`, 'POST', { text });
const until = async (check, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) throw new Error('It never happened.');
    await new Promise((r) => setTimeout(r, 100));
  }
};

test('the test server keeps copies, reads a picture from its saved answer and places the next copy in its tab', async () => {
  const taken = Date.now() - 5000;
  const art = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'poe2-stash-art-')); // empty: no art is needed
  const s = await startTestServer({
    art,
    prepare: (dir) => {
      copyFileSync(join(root, 'tests/fixtures/stash-items.jsonl'), join(dir, 'items.jsonl'));
      mkdirSync(join(dir, 'snaps'));
      writeFileSync(join(dir, 'snaps', snapName(taken)), '');
      writeFileSync(join(dir, 'snaps', snapName(taken).replace('.png', '.answer.txt')), ANSWER);
    },
  });
  try {
    const read = await until(async () => { const st = (await call(`${s.url}api/state`)).json(); return st.stash?.pictures.read === 1 && st; });
    assert.equal(read.stash.counts.total, 5, 'the five earlier copies were kept the first time');
    assert.equal(read.stash.gold.amount, 18250);
    assert.equal(read.stash.coverage[0].tab, 2);
    assert.equal(read.stash.coverage[0].copied, 0);

    assert.equal((await call(`${s.url}api/item`, 'POST', { text: BOOTS })).status, 200);
    const st = await until(async () => { const x = (await call(`${s.url}api/state`)).json(); return x.stash.counts.total === 6 && x; });
    const boots = st.stash.entries.find((e) => e.name === 'Storm Trail');
    assert.equal(boots.place.kind, 'tab');
    assert.equal(boots.place.tab, 2);
    assert.equal(boots.place.fromPicture, true);
    assert.deepEqual(st.stash.coverage.map((c) => [c.tab, c.copied, c.itemCount]), [[2, 1, 88]]);
    assert.equal(st.stash.picks.find((g) => g.id === 'boots').action, 'Wear this');
    const summary = (await call(`${s.url}api/summary.txt`)).text;
    assert.match(summary, /Stash list for Ashfall, as of .*: 6 items known/);
    assert.match(summary, /What is not known \(square counts come from screenshots; item counts marked "about" are estimates\): Tab 2: about 88 items \(an estimate\), 87 of them not known yet; 1 of its items is known\./);
    assert.match(summary, /WEAR THIS: Storm Trail, Bronze Greaves/);
    assert.match(summary, /stash tab 2 \(from a screenshot taken /);
    assert.match(summary, /Highlight Items box/);
    const saved = JSON.parse(readFileSync(join(s.dataDir, 'stash.json'), 'utf8'));
    assert.equal(saved.entries.length, 6, 'kept on disk');

    assert.equal((await call(`${s.url}api/stash/item?key=${boots.key}`)).json().text, BOOTS);
    assert.equal((await call(`${s.url}api/stash/clear-tab`, 'POST', { tab: 2 })).status, 404, 'no control empties a tab by hand any more');
    const amulet = st.stash.entries.find((e) => e.base === 'Azure Amulet');
    assert.equal((await call(`${s.url}api/stash/remove`, 'POST', { key: amulet.key })).json().removed, 1);
    assert.equal((await call(`${s.url}api/stash/remove`, 'POST', { key: amulet.key })).status, 404);
    const end = await until(async () => { const x = (await call(`${s.url}api/state`)).json(); return x.stash.counts.total === 5 && x; });

    // The player puts the boots on in game. The next sync rereads the character and the picks follow it.
    keepCopy(s.url, BOOTS);
    await until(async () => (await call(`${s.url}api/state`)).json().stash.counts.total === 5);
    const before = (await call(`${s.url}api/state`)).json().stash;
    assert.equal(before.picks.find((g) => g.id === 'boots').action, 'Wear this');
    const file = join(s.dataDir, 'character.json');
    const saved2 = JSON.parse(readFileSync(file, 'utf8'));
    const boots2 = saved2.raw.character.equipment.find((i) => i.inventoryId === 'Boots');
    Object.assign(boots2, { name: 'Storm Trail', typeLine: 'Bronze Greaves', rarity: 'Rare', implicitMods: [], runeMods: [], explicitMods: ['20% increased Movement Speed', '+48 to maximum Life', '+21% to Lightning Resistance'] });
    writeFileSync(file, JSON.stringify(saved2));
    assert.equal((await call(`${s.url}api/sync`, 'POST')).json().status, 'ok');
    const after = await until(async () => { const x = (await call(`${s.url}api/state`)).json().stash; return x.picks.find((g) => g.id === 'boots').action === 'Keep what you wear' && x; });
    assert.equal(after.entries.find((e) => e.name === 'Storm Trail').worn, 'boots', 'the worn pair left the candidates by itself');
    assert.equal(after.entries.find((e) => e.name === 'Storm Trail').glance.word, 'Worn');
    assert.ok(after.computedAt > before.computedAt);
    assert.deepEqual((await call(`${s.url}api/state`)).json().testMode.refused, [], 'nothing asked the outside door for anything');
  } finally { await s.stop(); rmSync(art, { recursive: true, force: true }); }
  assert.ok(!existsSync(s.temp));
});

test('after the worn item in a slot changes, that slot\'s picks change with it', () => {
  const stash = pickStash();
  const c = character();
  const boots = (ch) => upgradePicks(inventory(stash, ch), ch, build, notes).find((g) => g.id === 'boots');
  assert.equal(boots(c).action, 'Wear this');
  assert.equal(boots(c).candidates[0].name, 'Storm Trail');
  // The player now wears faster boots with more Life: Storm Trail is no longer an upgrade.
  const swapped = structuredClone(c);
  const worn = swapped.equipment.find((i) => i.slot === 'boots');
  Object.assign(worn, { name: 'Swift Path', base: 'Bronze Greaves', rarity: 'Rare', implicit: [], rune: [], explicit: ['30% increased Movement Speed', '+80 to maximum Life', '+30% to Lightning Resistance'] });
  const now = boots(swapped);
  assert.equal(now.action, 'Keep what you wear');
  assert.equal(now.worn[0].name, 'Swift Path');
  assert.equal(now.candidates.find((x) => x.name === 'Storm Trail').glance.word, 'Sell');
  // The player wears Storm Trail itself: it leaves the candidates.
  const wearing = structuredClone(c);
  Object.assign(wearing.equipment.find((i) => i.slot === 'boots'), { name: 'Storm Trail', base: 'Bronze Greaves', rarity: 'Rare', implicit: [], rune: [], explicit: ['20% increased Movement Speed', '+48 to maximum Life', '+21% to Lightning Resistance'] });
  assert.ok(!boots(wearing).candidates.some((x) => x.name === 'Storm Trail'));
});

test('the stash is shared: the picks are worked out for the character on screen', () => {
  const stash = pickStash();
  const main = character();
  const other = structuredClone(main);
  other.name = 'second_char';
  other.equipment = other.equipment.filter((i) => !i.slot.startsWith('ring'));
  const a = stashView(stash, main, { build, notes });
  const b = stashView(stash, other, { build, notes });
  assert.equal(a.entries.length, b.entries.length, 'one inventory for both');
  assert.equal(a.character, 'Ashfall');
  assert.equal(b.character, 'second_char');
  const rings = (v) => v.picks.find((g) => g.id === 'rings');
  assert.deepEqual(rings(a).wear.map((w) => w.slot), ['ringLeft', 'ringRight']);
  // With no rings on, the worn ring's copy is no longer worn: it is a candidate too.
  assert.ok(rings(b).candidates.some((x) => x.name === 'Gale Whorl'));
  assert.equal(a.entries.find((e) => e.name === 'Gale Whorl').glance.word, 'Worn');
  assert.notEqual(b.entries.find((e) => e.name === 'Gale Whorl').glance.word, 'Worn');
});

test('a kept item shows its age and place, and goes "may be gone" when not confirmed', () => {
  const T = Date.parse('2026-12-03T00:58:02.330Z');
  const at = (ms) => new Date(T + ms).toISOString();
  const stash = { entries: [], pictures: [] };
  Object.assign(notePicture(stash, snapName(T)), { status: 'read', answer: { stashOpen: true, tab: 2, itemCount: 3, stackables: [], gold: null } });
  keep(stash, copy(GOOD_RING, at(10_000)));
  keep(stash, copy(FAIR_RING, at(20_000)));
  keep(stash, copy(POOR_RING, at(30_000)));
  const fresh = inventory(stash, character(), T + 60_000);
  assert.ok(fresh.every((e) => e.mayBeGone === null && e.place.tab === 2 && e.lastSeen));
  // Over two hours with no copy: every one of them may be gone, and is still listed.
  const late = inventory(stash, character(), T + STALE_MS + 31_000);
  assert.equal(late.length, 3);
  assert.ok(late.every((e) => /over 2 hours/.test(e.mayBeGone)));
  // A newer picture of tab 2 shows fewer items than were copied from it.
  Object.assign(notePicture(stash, snapName(T + 90_000)), { status: 'read', answer: { stashOpen: true, tab: 2, itemCount: 2, stackables: [], gold: null } });
  const fewer = inventory(stash, character(), T + 100_000);
  assert.ok(fewer.every((e) => /shows 2 items, fewer than the 3 copied/.test(e.mayBeGone)));
  const view = stashView(stash, character(), { build, notes }, T + 100_000);
  assert.equal(view.counts.mayBeGone, 3);
  assert.equal(view.unknowns.tabs[0].notCopied, 0);
});

test('unidentified, unusable and too-high items get their own plain verdicts', () => {
  const c = character();
  const stash = loadStash(null, REAL);
  // An unidentified jewel, then the same jewel identified: the second copy replaces it.
  const jewel = stashView(stash, c, { build, notes }).entries.find((e) => e.base === 'Sapphire');
  assert.equal(jewel.glance.word, 'Identify first');
  assert.match(jewel.glance.reason, /copy it again: the new copy replaces this one/);
  const identified = REAL[3].text.replace('Rarity: Rare\nSapphire', 'Rarity: Rare\nGloom Eye\nSapphire').replace('Unidentified\n--------\n', '+8% to Cold Resistance\n--------\n');
  const r = keep(stash, copy(identified, '2026-12-02T23:30:00.000Z'));
  assert.equal(r.replaced, jewel.key);
  assert.equal(stash.entries.filter((e) => e.parsed.base === 'Sapphire').length, 1);
  assert.equal(stash.entries.find((e) => e.parsed.base === 'Sapphire').firstSeen, REAL[3].at);
  // A requirement the copy marks "(unmet)" is never "Wear it"; a level above the player's is "keep until".
  const unmet = BOOTS.replace('Storm Trail', 'Ember Tread').replace('Requires: Level 22, 30 Str', 'Requires: Level 22, 30 Str (unmet)');
  keep(stash, copy(unmet));
  keep(stash, copy(HIGH_BOOTS));
  // Another class's item, and the guide's later weapons: a Bombard Crossbow (its weapon from
  // level 33, notes.json) and a fire staff (the level 52 swap bracket of build.json).
  keep(stash, copy('Item Class: Bows\nRarity: Magic\nShortbow of the Fox\n--------\nPhysical Damage: 10-20\n--------\nItem Level: 20\n--------\n+8 to Dexterity\n'));
  keep(stash, copy('Item Class: Crossbows\nRarity: Normal\nBombard Crossbow\n--------\nPhysical Damage: 5-9\n--------\nRequires: Level 20\n--------\nItem Level: 30\n'));
  keep(stash, copy('Item Class: Staves\nRarity: Magic\nAshen Staff of Embers\n--------\nRequires: Level 20\n--------\nItem Level: 30\n--------\n+3 to Level of all Cold Spell Skills\n'));
  const view = stashView(stash, c, { build, notes });
  const g = (name) => view.entries.find((e) => (e.name || e.base) === name).glance;
  assert.equal(g('Ember Tread').word, 'Keep');
  assert.match(g('Ember Tread').reason, /Strength requirement as not met/);
  assert.ok(!view.picks.find((x) => x.id === 'boots').wear.some((w) => view.entries.find((e) => e.key === w.key).name === 'Ember Tread'));
  assert.deepEqual(g('Doom Stride'), { word: 'Keep', reason: 'Until level 60: it needs level 60.' });
  assert.equal(g('Shortbow of the Fox').word, 'Sell');
  assert.equal(g('Bombard Crossbow').word, 'Keep');
  assert.match(g('Bombard Crossbow').reason, /^For level 33\. Guide: at 33 move to a Bombard Crossbow/);
  assert.equal(g('Ashen Staff of Embers').word, 'Keep');
  assert.match(g('Ashen Staff of Embers').reason, /^For level 52\. Guide: the swap wants the highest \+ level cold staff/);
  assert.equal(g('Gloom Eye').word, 'Use it');
});

test('the stash section starts with what is not known', () => {
  const c = character();
  const none = stashView(loadStash(null, REAL), c, { build, notes });
  assert.match(none.unknowns.lines[0], /No stash tab has been checked yet/);
  const stash = loadStash(null, []);
  Object.assign(notePicture(stash, snapName(Date.parse('2026-12-03T00:58:02.330Z'))), { status: 'read', answer: parseAnswer(ANSWER) });
  Object.assign(notePicture(stash, snapName(Date.parse('2026-12-03T00:58:12.129Z'))), { status: 'read', answer: parseAnswer('{"stashOpen": true, "tab": 3, "itemCount": 19, "stackables": []}') });
  notePicture(stash, snapName(Date.parse('2026-12-03T00:59:00.000Z')));
  keep(stash, copy(BOOTS, '2026-12-03T00:58:20.000Z'));
  const v = stashView(stash, c, { build, notes }, Date.parse('2026-12-03T01:08:12.129Z'));
  assert.deepEqual(v.unknowns.lines, ['Tab 2: about 88 items (an estimate), 88 of them not known yet; 0 of its items are known.', 'Tab 3: about 19 items (an estimate), 18 of them not known yet; 1 of its items is known.']);
  assert.equal(v.unknowns.tabs[1].pictureAgeMs, 600_000);
  assert.equal(v.unknowns.pending, 1);
  assert.equal(v.unknowns.countsAreEstimates, true);
});

test('only the newest few pictures wait to be read', () => {
  const stash = { pictures: [] };
  for (let i = 10; i < 22; i++) notePicture(stash, `snap-20261203T0100${i}-000Z.png`);
  stash.pictures[0].status = 'read';
  assert.equal(trimWaiting(stash, 8), 3, 'eleven were waiting, three are passed over');
  const waiting = stash.pictures.filter((p) => p.status === 'pending');
  assert.equal(waiting.length, 8);
  assert.equal(waiting[0].file, 'snap-20261203T010014-000Z.png', 'the newest eight stay');
  assert.equal(stash.pictures[0].status, 'read', 'a picture already read is left alone');
  assert.match(stash.pictures[1].error, /more than 8 pictures were waiting/);
  assert.equal(trimWaiting(stash, 8), 0, 'nothing more to pass over');
});

test('a kept item remembers where and at what level it was first copied', () => {
  const copies = readFileSync(new URL('./fixtures/stash-items.jsonl', import.meta.url), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const one = { text: copies[0].text, parsed: parseItemText(copies[0].text), via: 'copied in game' };
  const stash = loadStash(null, []);
  const first = keep(stash, { ...one, at: '2026-12-03T01:00:00.000Z', foundAt: { area: 'Deshar', act: 2, town: false, level: 28, character: 'Ashfall' } });
  assert.deepEqual(first.entry.foundAt, { area: 'Deshar', act: 2, town: false, level: 28, character: 'Ashfall' });
  const again = keep(stash, { ...one, at: '2026-12-03T02:00:00.000Z', foundAt: { area: 'The Ardura Caravan', act: 2, town: true, level: 29, character: 'Ashfall' } });
  assert.equal(again.added, false);
  assert.equal(again.entry.foundAt.area, 'Deshar', 'a later copy in town does not move where it was first copied');
  assert.equal(keep(loadStash(null, []), { ...one, at: '2026-12-03T01:00:00.000Z' }).entry.foundAt, null, 'no area known is said as nothing, never guessed');
});

test('gear, gem and passive changes are still on the page after the companion restarts', async () => {
  const gear = { at: '2026-12-03T00:08:07.019Z', type: 'gear', text: 'Helmet: now Stern Peak' };
  const s = await startTestServer({ prepare: (dir) => {
    writeFileSync(join(dir, 'events.jsonl'), [gear, gear, { at: '2026-12-03T00:09:00.000Z', type: 'area', text: 'An area from an old run' }].map((e) => JSON.stringify(e)).join('\n') + '\n');
  } });
  try {
    const state = await (await fetch(`${s.url.replace(/\/$/, '')}/api/state`)).json();
    assert.equal(state.events.filter((e) => e.type === 'gear' && e.text === gear.text).length, 1, 'the gear change is back, once');
    assert.equal(state.events.some((e) => e.text === 'An area from an old run'), false, 'what the game log replays is not read twice');
  } finally { await s.stop(); }
});

test('the town flag exists only while the game runs and the player is in a town', () => {
  const dir = mkdtempSync(join(tmpdir(), 'poe2-town-'));
  try {
    const flag = join(dir, 'in-town');
    assert.equal(syncTownFlag(flag, { gameRunning: true, town: true }), true);
    assert.equal(existsSync(flag), true);
    for (const live of [{ gameRunning: true, town: false }, { gameRunning: false, town: true }, {}, null]) {
      assert.equal(inTown(live), false);
      assert.equal(syncTownFlag(flag, live), false);
      assert.equal(existsSync(flag), false, `no flag for ${JSON.stringify(live)}`);
      syncTownFlag(flag, { gameRunning: true, town: true });
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
