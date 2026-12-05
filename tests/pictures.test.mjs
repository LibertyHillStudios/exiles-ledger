// The Ctrl-press pictures: finding the grids, the hovered item and its tooltip in a picture
// (companion/lib/screen.mjs), turning what was read into an item checked against the game's own
// wording (companion/lib/tooltip.mjs), following each item between stash, bag and vendor from one
// picture to the next (companion/lib/moves.mjs), and keeping it in the stash inventory.
//
// No picture of the game is kept in the repository (the art is Grinding Gear Games' and a picture
// can show other players' chat). The logic is tested on made-up pictures and grids, and on what the
// text reader makes of two tooltips (tests/fixtures/tooltip-reads.json). The tests on real
// pictures run only when POE2_TEST_PICTURES names a folder holding them, and are skipped otherwise.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../companion/lib/config.mjs';
import { judgeItem } from '../companion/lib/advisor.mjs';
import { centred, cutTooltip, readHover } from '../companion/lib/hoverreader.mjs';
import { parseItemText, parseReadText } from '../companion/lib/itemtext.mjs';
import { fateOf, framesOf, seenPlacesByKey, unreadMoves } from '../companion/lib/moves.mjs';
import { analyse, classify, findTooltips, GEOMETRY, gridsOf, horizontalEdges, lumaPlane, openTab, readGrid } from '../companion/lib/screen.mjs';
import { checkAgainstCopy, inventory, keep, loadStash, noteHover, sameItem, stashView, upgradePicks } from '../companion/lib/stash.mjs';
import { checkLine, indexWording, itemFromRead } from '../companion/lib/tooltip.mjs';
import { normalizeCharacter } from '../companion/lib/character.mjs';
import { startTestServer } from '../tools/test-server.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const json = (f) => JSON.parse(readFileSync(join(root, f), 'utf8'));
const wording = indexWording(json('companion/data/wording.json'), json('companion/data/stackables.json').items);
const reads = json('tests/fixtures/tooltip-reads.json');
const scratch = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'poe2-pictures-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
const emptyArt = () => mkdtempSync(join(scratch, 'art-'));

// ---- made-up pictures ----------------------------------------------------------------------------
const picture = (w = 2560, h = 1440) => ({ w, h, rgb: new Uint8Array(w * h * 3) });
function paint(img, x0, y0, x1, y1, [r, g, b]) {
  for (let y = Math.max(0, Math.round(y0)); y < Math.min(img.h, Math.round(y1)); y++) for (let x = Math.max(0, Math.round(x0)); x < Math.min(img.w, Math.round(x1)); x++) {
    const i = (y * img.w + x) * 3;
    img.rgb[i] = r; img.rgb[i + 1] = g; img.rgb[i + 2] = b;
  }
}
// A scene with texture, so it has no long straight edges of its own.
function scene(img) {
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const v = 110 + ((x * 7 + y * 13) % 23);
    const i = (y * img.w + x) * 3;
    img.rgb[i] = v; img.rgb[i + 1] = v - 10; img.rgb[i + 2] = v - 30;
  }
}

test('a cell\'s colour says what it holds: blue or red an item, green the hovered item, black empty', () => {
  assert.equal(classify([3, 3, 28]), 'i');
  assert.equal(classify([40, 4, 6]), 'i');
  assert.equal(classify([3, 29, 2]), 'h');
  assert.equal(classify([3, 3, 3]), '.');
  assert.equal(classify([13, 13, 14]), '?');
});

test('a grid reads cell by cell, and cells under the tooltip are hidden, not empty', () => {
  const img = picture();
  const g = gridsOf(img).stash;
  // Row 0: item, item, empty, hovered; the rest empty.
  const colour = { i: [3, 3, 28], h: [3, 29, 2], '.': [3, 3, 3] };
  'ii.h'.split('').forEach((ch, c) => paint(img, g.x + c * g.cell, g.y, g.x + (c + 1) * g.cell, g.y + g.cell, colour[ch]));
  const rows = readGrid(img, g, [{ x0: g.x + 1.5 * g.cell, x1: g.x + 2.5 * g.cell, y0: g.y, y1: g.y + g.cell }]);
  assert.equal(rows[0].slice(0, 4), 'i##h');
  assert.equal(rows.length, 12);
  assert.equal(rows[0].length, 12);
});

test('cells under a tooltip the game is still opening are hidden, never empty', () => {
  const img = picture();
  const g = gridsOf(img).stash;
  const fill = (r, c, colour) => paint(img, g.x + c * g.cell, g.y + r * g.cell, g.x + (c + 1) * g.cell, g.y + (r + 1) * g.cell, colour);
  // The whole grid in plain view: empty cells (3, 3, 3), with items in rows 4 to 7.
  for (let r = 0; r < 12; r++) for (let c = 0; c < 12; c++) fill(r, c, r >= 4 && r <= 7 ? [3, 3, 28] : [3, 3, 3]);
  assert.equal(readGrid(img, g).join('|'), [...Array(4).fill('............'), ...Array(4).fill('iiiiiiiiiiii'), ...Array(4).fill('............')].join('|'));
  // A tooltip opening over rows 5 to 8, columns 2 to 8, with no frame drawn yet: its items read as
  // black, as real pictures of the player's stash showed ((0, 0, 2), and a few cells a little lighter).
  for (let r = 5; r <= 8; r++) for (let c = 2; c <= 8; c++) fill(r, c, r === 6 && c === 4 ? [3, 3, 4] : [0, 0, 2]);
  const rows = readGrid(img, g);
  assert.equal(rows[4], 'iiiiiiiiiiii');
  assert.equal(rows[5], 'ii#######iii');
  assert.equal(rows[6], 'ii#######iii', 'a cell under it that reads as a plain empty one is hidden too');
  assert.equal(rows[8], '.#########..', 'and one cell around the block');
  assert.equal(rows[9], '.#########..');
  assert.equal(rows[10], '............');
  // One odd dark cell alone is not a tooltip.
  const one = picture();
  for (let r = 0; r < 12; r++) for (let c = 0; c < 12; c++) paint(one, g.x + c * g.cell, g.y + r * g.cell, g.x + (c + 1) * g.cell, g.y + (r + 1) * g.cell, [3, 3, 3]);
  paint(one, g.x, g.y, g.x + g.cell, g.y + g.cell, [0, 0, 0]);
  assert.equal(readGrid(one, g)[0], '............');
});

test('the open stash tab is the button drawn brighter than the others', () => {
  const img = picture();
  const t = GEOMETRY.tabs;
  for (let i = 0; i < 4; i++) paint(img, t.left + i * t.step, t.top, t.left + i * t.step + t.width, t.top + t.height, i === 2 ? [55, 55, 55] : [42, 42, 42]);
  assert.equal(openTab(img), 3);
  // All alike: no tab stands out, so none is named.
  paint(img, t.left + 2 * t.step, t.top, t.left + 2 * t.step + t.width, t.top + t.height, [42, 42, 42]);
  assert.equal(openTab(img), null);
});

test('a tooltip is found by its header\'s two lines and ends where the dimmed body ends', () => {
  const img = picture();
  scene(img);
  // The header: two bright lines 44 px apart, dark between; the body: the scene dimmed to a third,
  // with lines of bright text in the middle; under it the scene at full strength.
  const [x0, x1, top, headBottom, bottom] = [600, 1300, 300, 344, 700];
  paint(img, x0, top, x1, headBottom, [12, 12, 12]);
  paint(img, x0, top, x1, top + 2, [200, 200, 200]);
  paint(img, x0, headBottom - 2, x1, headBottom, [200, 200, 200]);
  for (let y = headBottom; y < bottom; y++) for (let x = x0; x < x1; x++) { const i = (y * img.w + x) * 3; for (let k = 0; k < 3; k++) img.rgb[i + k] = Math.round(img.rgb[i + k] * 0.3); }
  for (let y = headBottom + 30; y < bottom - 30; y += 30) paint(img, 760, y, 1140, y + 14, [220, 220, 220]);
  const L = lumaPlane(img);
  const tips = findTooltips(img, horizontalEdges(img, 200, L), L);
  assert.equal(tips.length, 1);
  const t = tips[0];
  assert.ok(Math.abs(t.x0 - x0) <= 2 && Math.abs(t.x1 - x1) <= 2, `sides ${t.x0}, ${t.x1}`);
  assert.ok(Math.abs(t.y0 - top) <= 3, `top ${t.y0}`);
  assert.ok(Math.abs(t.y1 - bottom) <= 3, `bottom ${t.y1}`);
  assert.equal(t.bottomBy, 'edge');
});

// The stash open on tab 2 in a made-up picture: the panel's frame, the tab strip, and the grid's
// top and bottom borders, with the bottom border cut where `gap` says ([x0, x1]).
function stashScene(gap = null) {
  const img = picture();
  const g = gridsOf(img).stash;
  const t = GEOMETRY.tabs;
  const line = (y, x0, x1) => paint(img, x0, y - 1, x1, y + 1, [150, 150, 150]);
  line(GEOMETRY.leftPanel.top, 2, GEOMETRY.leftPanel.right);
  for (let i = 0; i < 4; i++) paint(img, t.left + i * t.step, t.top, t.left + i * t.step + t.width, t.top + t.height, i === 1 ? [55, 55, 55] : [42, 42, 42]);
  line(g.y - 2, g.x, g.x + g.cols * g.cell);
  const bottom = g.y + g.rows * g.cell + 3;
  if (gap) { line(bottom, g.x, gap[0]); line(bottom, gap[1], g.x + g.cols * g.cell); } else line(bottom, g.x, g.x + g.cols * g.cell);
  return { img, g };
}

test('the stash is still the stash when the game\'s key hints cut its bottom border, and not when most of that border is gone', () => {
  const whole = stashScene();
  assert.equal(analyse(whole.img).left, 'stash');
  assert.equal(analyse(whole.img).tab, 2);
  // Over an item in the bottom row the hints ("Ctrl: Quick Move") cover about 150 px of the border,
  // and what is left of it to the right is too short to count as a line: 30% of it is not seen.
  const { img, g } = stashScene([g0().x + 587, g0().x + 737]);
  const seen = analyse(img, { x: g.x + 7.5 * g.cell, y: g.y + 11.5 * g.cell });
  assert.equal(seen.left, 'stash');
  assert.deepEqual(seen.hovered, { area: 'stash', cells: [{ row: 11, col: 7 }], by: 'pointer', tab: 2 });
  // With no bottom border to speak of it is some other window, and nothing in it is the player's to keep.
  const other = stashScene([g0().x + 150, g0().x + 800]);
  assert.equal(analyse(other.img).left, 'other');
});
function g0() { return gridsOf(picture(8, 1440)).stash; }

// ---- the wording check -----------------------------------------------------------------------------
test('a modifier line is kept only in the game\'s own wording, with each number in its range', () => {
  assert.deepEqual(pick(checkLine('16% INCREASED STUN BUILDUP', wording)), { ok: true, text: '16% increased Stun Buildup' });
  // A few misread letters still find the one nearest wording; the number is the one read.
  assert.deepEqual(pick(checkLine('16% INCREASED STUN BulLDUP', wording)), { ok: true, text: '16% increased Stun Buildup' });
  // The letter O where a 0 belongs.
  assert.deepEqual(pick(checkLine('+3O TO MAXIMUM LIFE', wording)), { ok: true, text: '+30 to maximum Life' });
  // A letter stuck to a number is a misread digit, never a letter to drop: +3Q is not +3.
  assert.equal(checkLine('+3Q TO MAXIMUM LIFE', wording).ok, false);
  const far = checkLine('MINIONS HAVE 900% INCREASED MAXIMUM LIFE', wording);
  assert.equal(far.ok, false);
  assert.match(far.why, /outside what the game rolls for it \(1 to 50\)/);
  assert.equal(checkLine('MINIONS HAVE 9% INCREASED MAXIMUM LIFE AND MANA TOO', wording).ok, false);
});
const pick = (c) => ({ ok: c.ok, text: c.text });

test('the two tooltip reads become the items a Ctrl+C copy would give', () => {
  const charm = itemFromRead(reads.stoneCharm, wording);
  assert.equal(charm.notSure, 0);
  assert.equal(charm.text, 'Item Class: Charms\nRarity: Normal\nStone Charm\n--------\nLasts 3 Seconds\nConsumes 20 of 40 Charges on use\nCurrently has 0 Charges\nCannot be Stunned\n--------\nRequires: Level 8\n--------\nUsed when you become Stunned (implicit)');
  assert.equal(charm.parsed.itemClass, 'Charms');
  assert.deepEqual(charm.parsed.implicit, ['Used when you become Stunned']);
  assert.equal(charm.parsed.requirements.level, 8);
  const ruby = itemFromRead(reads.rareRuby, wording);
  assert.equal(ruby.notSure, 0);
  assert.equal(ruby.text, 'Item Class: Jewels\nRarity: Rare\nGloam Spark\nRuby\n--------\n12% increased Totem Life\n9% increased Projectile Speed\n6% increased Cooldown Recovery Rate\n14% increased Mana Regeneration Rate');
  assert.equal(ruby.parsed.name, 'Gloam Spark');
  assert.equal(ruby.parsed.base, 'Ruby');
  assert.equal(ruby.parsed.explicit.length, 4);
});

// ---- items told by their name alone ----------------------------------------------------------------
// What the text reader gives for tooltips of items told by name alone.
const grey = (text, numberConf = null) => ({ text, colour: 'grey', numberConf });
const simple = (title, sections = [], extra = {}) => ({ rarity: null, header: [title.replace(/\s*\(.*$/, '')], title, titleNumberConf: null, sections, ...extra });

test('an uncut gem is known by its title and level, and the text is the first lines of a Ctrl+C copy', () => {
  const gem = itemFromRead(simple('UNCUT SUPPORT GEM (LEVEL 2)', [[{ text: 'CREATES A SUPPORT GEM', colour: 'blue', numberConf: null }, grey('RICHT CLICK TO ENGRAVE A SUPPORT GEM.')]], { titleNumberConf: 91 }), wording);
  const copy = readFileSync(join(root, 'tests/fixtures/stash-items.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).text).find((t) => t.includes('Uncut Support Gem'));
  assert.equal(gem.text, copy.split('\n--------\n')[0]);
  assert.equal(gem.base, 'Uncut Support Gem (Level 2)');
  assert.equal(gem.notSure, 0);
  assert.equal(gem.parsed.itemClass, 'Uncut Support Gems');
  // The picture's read and the copy are the same item to the stash.
  assert.ok(sameItem(gem.parsed, parseItemText(copy), 0));
  // No free text of the tooltip is kept.
  assert.ok(!/engrave|creates/i.test(JSON.stringify(gem.lines) + gem.text));
  // The reader's usual digit mistake is put right; a level it was not sure of is not guessed.
  assert.equal(itemFromRead(simple('UNCUT SKILL GEM (LEVEL I0)'), wording).base, 'Uncut Skill Gem (Level 10)');
  const unsure = itemFromRead(simple('UNCUT SPIRIT GEM (LEVEL 8)', [], { titleNumberConf: 31 }), wording);
  assert.equal(unsure.base, null);
  assert.match(unsure.why, /level could not be read/);
  assert.equal(itemFromRead(simple('UNCUT SKILL GEM'), wording).base, null);
  assert.equal(itemFromRead(simple('UNCUT SKILL GEM (LEVEL 77)'), wording).base, null);
});

test('currency, shards, essences and runes are known by a name on the game\'s list, with the count checked against the largest stack', () => {
  const scrap = itemFromRead(simple("ARMOURER'S SCRAP", [[grey('STACK SIZE: 7/20', 17), { text: 'IMPROVES THE QUALITY OF AN ARMOUR', colour: 'blue', numberConf: null }, grey('RIGHT CLICK THIS ITEM THEN LEFT CLICK AN')]]), wording);
  assert.equal(scrap.text, "Item Class: Stackable Currency\nRarity: Currency\nArmourer's Scrap\n--------\nStack Size: 7/20");
  assert.deepEqual(scrap.parsed.stackSize, { have: 7, max: 20 });
  assert.equal(scrap.notSure, 0);
  assert.equal(scrap.kind, 'currency');
  assert.deepEqual(scrap.does, ['Improves the quality of an armour']);
  // A colon the reader missed.
  assert.equal(itemFromRead(simple('REGAL SHARD', [[grey('STACK SIZE 9/10', 58), grey('A STACK OF 10 SHARDS BECOMES A REGAL ORB.', 90)]]), wording).text.split('\n').pop(), 'Stack Size: 9/10');
  // A stack larger than the game allows was misread: the item is kept, its count is not.
  const wrong = itemFromRead(simple("ARMOURER'S SCRAP", [[grey('STACK SIZE: 7/29', 95)]]), wording);
  assert.equal(wrong.base, "Armourer's Scrap");
  assert.equal(wrong.notSure, 1);
  assert.ok(!wrong.text.includes('Stack Size'));
  assert.equal(wrong.parsed.base, "Armourer's Scrap");
  // A tooltip caught while opening has the name only: for these the name is the whole item.
  const etcher = itemFromRead(simple("ARCANIST'S ETCHER"), wording);
  assert.equal(etcher.text, "Item Class: Stackable Currency\nRarity: Currency\nArcanist's Etcher");
  assert.equal(etcher.parsed.base, "Arcanist's Etcher");
  assert.equal(itemFromRead(simple('LESSER ESSENCE OF ENHANCEMENT'), wording).kind, 'essence');
  const rune = itemFromRead(simple('LESSER DESERT RUNE', [[grey('STACK SIZE: 3/10', 71), grey('RUNE')], [{ text: 'MARTIAL WEAPON: ADDS 4 TO 6 FIRE DAMAGE', colour: 'blue', numberConf: 93 }]]), wording);
  assert.equal(rune.text, 'Item Class: Augment\nRarity: Currency\nLesser Desert Rune\n--------\nStack Size: 3/10');
  assert.equal(rune.kind, 'rune');
  assert.ok(rune.does.includes('Weapon: Adds 4 to 6 Fire Damage'));
  // Where the largest stack is not known (runes), a count read with little confidence is not kept.
  assert.equal(itemFromRead(simple('LESSER DESERT RUNE', [[grey('STACK SIZE: 3/10', 40)]]), wording).notSure, 1);
  // A letter or an apostrophe misread is still the one name it is nearest; a name on no list is not an item.
  assert.equal(itemFromRead(simple('ARCANISTS ETCHFR'), wording).base, "Arcanist's Etcher");
  const none = itemFromRead(simple('ORB OF NONSENSE', [[grey('STACK SIZE: 3/10', 95)]]), wording);
  assert.equal(none.base, null);
  assert.equal(none.why, 'The name is not an item the game has.');
});

test('the advice for a rune, a shard or an essence says what the game\'s data says it does, and makes up no rule', () => {
  const character = normalizeCharacter(json('tests/fixtures/character.json'), json('companion/data/tree.json'), '2026-11-20T19:45:00.000Z');
  const rune = judgeItem(parseReadText('Item Class: Augment\nRarity: Currency\nLesser Desert Rune\n--------\nStack Size: 3/10'), character, null, null);
  assert.equal(rune.verdict, 'keep');
  assert.equal(rune.headline, 'Lesser Desert Rune: keep it');
  assert.match(rune.reasons[0], /^What it does: In a weapon: Adds 4 to 6 Fire Damage\. In armour: \+10% to Fire Resistance\.$/);
  assert.match(rune.reasons.join(' '), /cannot be taken out again/);
  assert.match(rune.reasons.join(' '), /No guide is in use/);
  assert.equal(rune.source, 'Game data (Path of Building)');
  const scrap = judgeItem(parseReadText("Item Class: Stackable Currency\nRarity: Currency\nArmourer's Scrap"), character, null, null);
  assert.deepEqual([scrap.verdict, scrap.reasons[0], scrap.source], ['keep', 'What it does: Improves the quality of an armour.', 'Game data (poe2db.tw)']);
  // A name on no list gets no made-up advice.
  const odd = judgeItem(parseReadText('Item Class: Stackable Currency\nRarity: Currency\nOrb of Nonsense'), character, null, null);
  assert.equal(odd.verdict, 'info');
  assert.ok(!/What it does/.test(odd.reasons.join(' ')));
});

test('a gear tooltip caught while it was still opening is not an item: its name is kept and nothing is judged', () => {
  // Real reads: a magic ring and a normal ring with nothing under the name, and a magic charm with
  // its kind and half a line.
  const ring = itemFromRead({ rarity: 'Magic', header: ['TOPAZ RING OF EXCITEMENT'], sections: [] }, wording);
  assert.equal(ring.base, null);
  assert.equal(ring.cutShort, true);
  assert.equal(ring.name, 'Topaz Ring of Excitement');
  assert.match(ring.why, /still opening/);
  assert.equal(itemFromRead({ rarity: 'Normal', header: ['LAZULI RING'], sections: [] }, wording).cutShort, true);
  assert.equal(itemFromRead({ rarity: 'Magic', header: ['HERBAL SILVER CHARM OF THE PRACTITIONER'], sections: [[grey('CHARM'), grey('Il AT 9 Criammnime', 63)]] }, wording).cutShort, true);
  // A normal ring with its requirement but not yet its implicit modifier is cut short too.
  assert.equal(itemFromRead({ rarity: 'Normal', header: ['SAPPHIRE RING'], sections: [[grey('RING'), grey('REQUIRES: LEVEL 12', 96)]] }, wording).cutShort, true);
  // The same ring whole, an unidentified item, and a magic jewel whose one modifier was misread are items.
  const whole = itemFromRead({ rarity: 'Normal', header: ['SAPPHIRE RING'], sections: [[grey('RING'), grey('REQUIRES: LEVEL 12', 96)], [{ text: '+26% TO COLD RESISTANCE', colour: 'blue', numberConf: 92 }]] }, wording);
  assert.equal(whole.base, 'Sapphire Ring');
  assert.deepEqual(whole.parsed.implicit, ['+26% to Cold Resistance']);
  assert.equal(itemFromRead({ rarity: 'Magic', header: ['SAPPHIRE RING'], sections: [[grey('RING')], [grey('UNIDENTIFIED')]] }, wording).base, 'Sapphire Ring');
  const jewel = itemFromRead({ rarity: 'Magic', header: ['SHIMMERING SAPPHIRE OF ENCHANTING'], sections: [[{ text: '159% INCREASED MAYIMLUIM EFNERCY SHIFID', colour: 'blue', numberConf: 50 }]] }, wording);
  assert.equal(jewel.base, 'Sapphire');
  assert.equal(jewel.notSure, 1);
  // That jewel's text has no rule line: it is still an item to the stash (it crashed the page once).
  assert.equal(parseItemText(jewel.text), null);
  assert.equal(jewel.parsed.base, 'Shimmering Sapphire of Enchanting');
});

test('the stash never holds an item that was not parsed, and a saved one is dropped when it is loaded', () => {
  const stash = loadStash(null);
  assert.throws(() => keep(stash, { text: 'Item Class: Jewels\nRarity: Magic\nShimmering Sapphire of Enchanting', parsed: null, at: '2026-12-03T04:09:00.655Z', via: 'read from a picture', picture: { at: '2026-12-03T04:09:00.655Z', method: 'text reader', notSure: [] } }), /parsed/);
  const text = 'Item Class: Rings\nRarity: Normal\nSapphire Ring\n--------\n+26% to Cold Resistance (implicit)';
  const good = { key: 'a', text, parsed: parseReadText(text), firstSeen: '2026-12-03T04:00:00.000Z', lastSeen: '2026-12-03T04:00:00.000Z', copies: 1, via: 'copied in game', foundAt: null };
  const saved = { version: 1, entries: [good, { ...good, key: 'b', text: 'Item Class: Jewels\nRarity: Magic\nShimmering Sapphire of Enchanting', parsed: null }], pictures: [], hovers: [] };
  const loaded = loadStash(saved);
  assert.deepEqual(loaded.entries.map((e) => e.key), ['a']);
  // The view the page is built from is made without a fault.
  const character = normalizeCharacter(json('tests/fixtures/character.json'), json('companion/data/tree.json'), '2026-11-20T19:45:00.000Z');
  assert.equal(stashView(loaded, character, null, Date.parse('2026-12-03T04:10:00.000Z')).entries.length, 1);
});

test('a line that fails the check stays "not sure" and is left out of the item', () => {
  const read = structuredClone(reads.rareRuby);
  read.sections[1][0].text = '900% INCREASED TOTEM LIFE';
  // A number read with a confidence this low is not trusted; right numbers read 86 to 96.
  read.sections[1][1].numberConf = 74;
  const item = itemFromRead(read, wording);
  assert.equal(item.notSure, 2);
  assert.deepEqual(item.lines.filter((l) => !l.sure).map((l) => l.why), [
    'Its number 900 is outside what the game rolls for it (2 to 30).',
    'A number on it was read with low confidence.',
  ]);
  assert.deepEqual(item.parsed.explicit, ['6% increased Cooldown Recovery Rate', '14% increased Mana Regeneration Rate']);
  // A charm's numbers that are not its base's own are not trusted on a plain item.
  const charm = structuredClone(reads.stoneCharm);
  charm.sections[0][2].text = 'CONSUMES 70 OF 40 CHARGES ON USE';
  assert.equal(itemFromRead(charm, wording).notSure, 1);
  // A name that is no base the game has is no item at all.
  assert.equal(itemFromRead({ ...reads.stoneCharm, header: ['STONE CHURM'] }, wording).base, null);
});

test('a word or two misread in "Requires" or a property name is still known, and a line far from the game\'s wording is never written down', () => {
  const read = structuredClone(reads.stoneCharm);
  read.sections[1][0].text = 'REOQUIRES: LEVEL 8';
  assert.ok(itemFromRead(read, wording).lines.some((l) => l.text === 'Requires: Level 8' && l.sure));
  const bow = { rarity: 'Rare', header: ['FATE BRANCH', 'RECURVE BOW'], sections: [[{ text: 'BOW', colour: 'grey', numberConf: null }, { text: 'PHYSICAL DAMACGE: 26-55', colour: 'blue', numberConf: 92 }], [{ text: 'ADDS 3 TO 6 COLD DAMAGE TO ATTACKS', colour: 'blue', numberConf: 91 }], [{ text: 'NGL IT TOOK ME NEARLY 10 YEARS TO REALIZE', colour: 'grey', numberConf: 90 }]] };
  const item = itemFromRead(bow, wording);
  assert.ok(item.lines.some((l) => l.text === 'Physical Damage: 26-55' && l.sure));
  // Something read through the tooltip (here a chat line) is kept only as a line that could not be read.
  const odd = item.lines.find((l) => !l.sure);
  assert.equal(odd.text, 'a line that could not be read');
  assert.equal(JSON.stringify(item).includes('REALIZE'), false);
});

test('only lines centred in the tooltip are its own: one off the centre, and all after it, are not', () => {
  const line = (x0, x1) => ({ text: 'x', x0, x1, y0: 0, y1: 10 });
  // Boxes are on the twice-sized picture of a tooltip 400 px wide (centre 400 there).
  assert.equal(centred([line(300, 500), line(250, 550), line(20, 200), line(300, 500)], 400).length, 2);
});

test('red and blue text survive the cut-out; the dimmed picture behind the tooltip does not', () => {
  const img = picture(40, 10);
  paint(img, 0, 0, 10, 10, [200, 30, 20]); // fire damage red
  paint(img, 10, 0, 20, 10, [136, 136, 255]); // modifier blue
  paint(img, 20, 0, 30, 10, [70, 70, 70]); // white chat dimmed to a third
  const cut = cutTooltip(img, { x0: 0, x1: 40, y0: 0, y1: 10, headerBottom: 0 });
  const at = (x) => [...cut.rgb.slice((5 * cut.w + x) * 3, (5 * cut.w + x) * 3 + 3)];
  assert.deepEqual(at(5), [200, 30, 20]);
  assert.deepEqual(at(15), [136, 136, 255]);
  assert.deepEqual(at(25), [0, 0, 0]);
});

// ---- following an item -------------------------------------------------------------------------------
const frame = (at, f) => ({ at: `2026-12-03T03:${at}.000Z`, kind: 'press', key: null, hovered: null, ...f });
const hov = (area, cells, tab = null) => ({ area, cells: cells.map(([row, col]) => ({ row, col })), tab, by: 'highlight' });

test('an item is seen where its picture shows it, and stays seen while its cell is still full', () => {
  const frames = [
    frame('20:00', { left: 'stash', tab: 2, stash: ['ih.'], bag: ['...'], hovered: hov('stash', [[0, 1]], 2), key: 'a' }),
    frame('20:30', { left: 'stash', tab: 2, stash: ['ii.'], bag: ['...'] }),
  ];
  assert.deepEqual(fateOf(frames, 0), { kind: 'tab', tab: 2, sure: true, label: 'in stash tab 2', at: frames[0].at, how: 'seen', stillAt: frames[1].at });
});

test('an item that left its cells is placed by what was open at the press, and only as likely', () => {
  // From the stash into the bag.
  let frames = [
    frame('20:00', { left: 'stash', tab: 2, stash: ['ih.'], bag: ['...'], hovered: hov('stash', [[0, 1]], 2) }),
    frame('20:05', { left: 'stash', tab: 2, stash: ['i..'], bag: ['i..'] }),
  ];
  assert.deepEqual(pickFate(fateOf(frames, 0)), { kind: 'bag', sure: false, label: 'in the bag, likely' });
  // From the bag into the open stash tab.
  frames = [
    frame('20:00', { left: 'stash', tab: 3, stash: ['...'], bag: ['h..'], hovered: hov('bag', [[0, 0]]) }),
    frame('20:05', { left: 'stash', tab: 3, stash: ['i..'], bag: ['...'] }),
  ];
  assert.deepEqual(pickFate(fateOf(frames, 0)), { kind: 'tab', tab: 3, sure: false, label: 'in stash tab 3, likely' });
  // From the bag with another window open: a vendor.
  frames[0] = { ...frames[0], left: 'other', stash: null };
  frames[1] = { ...frames[1], left: 'other', stash: null };
  assert.deepEqual(pickFate(fateOf(frames, 0)), { kind: 'sold', sure: false, label: 'sold, likely' });
  // From the bag with nothing else open.
  frames[0] = { ...frames[0], left: 'none' };
  assert.deepEqual(pickFate(fateOf(frames, 0)), { kind: 'gone', sure: false, label: 'gone: dropped or destroyed' });
  // From the bag to the stash, but the stash shows nothing new: where it went is not known.
  frames = [
    frame('20:00', { left: 'stash', tab: 3, stash: ['...'], bag: ['h..'], hovered: hov('bag', [[0, 0]]) }),
    frame('20:05', { left: 'stash', tab: 3, stash: ['...'], bag: ['...'] }),
  ];
  assert.equal(fateOf(frames, 0).kind, 'moved');
});
const pickFate = (f) => Object.fromEntries(Object.entries(f).filter(([k]) => ['kind', 'sure', 'label', ...(f.kind === 'tab' ? ['tab'] : [])].includes(k)));

test('two alike items read in two places count as two, and a place stops counting when its item leaves or another is read there', () => {
  const full = Array(12).fill('iiiiiiiiiiii');
  const without = (row, col) => full.map((r, i) => (i === row ? `${r.slice(0, col)}.${r.slice(col + 1)}` : r));
  const base = { left: 'stash', tab: 2, stash: full, bag: Array(5).fill('............') };
  const press = (at, row, col, key, extra = {}) => frame(at, { ...base, hovered: hov('stash', [[row, col]], 2), key, ...extra });
  // The same uncut gem read at two cells, then one of the cells read again (still one place).
  let frames = [press('10:01', 10, 3, 'gem'), press('10:02', 11, 7, 'gem'), press('10:03', 10, 3, 'gem'), press('10:04', 0, 0, 'ring')];
  assert.equal(seenPlacesByKey(frames).get('gem').length, 2);
  assert.deepEqual(seenPlacesByKey(frames).get('gem').map((p) => p.cells[0]), [{ row: 11, col: 7 }, { row: 10, col: 3 }]);
  assert.equal(seenPlacesByKey(frames).get('ring').length, 1);
  // One of them leaves its cell: one is left in view.
  frames = [...frames, press('10:05', 0, 1, 'other', { stash: without(11, 7) })];
  assert.equal(seenPlacesByKey(frames).get('gem').length, 1);
  // Another item is read where the other gem was: that place is no longer a gem.
  frames = [...frames, press('10:06', 10, 3, 'rune', { stash: without(11, 7) })];
  assert.equal(seenPlacesByKey(frames).get('gem'), undefined);
  assert.equal(seenPlacesByKey(frames).get('rune').length, 1);
  // The newest clear look decides. The gem pressed at 10:02 was still there for two looks, then gone:
  // it left, and no earlier look that showed it there outvotes that.
  const left = fateOf(frames, 1);
  assert.equal(left.how, 'moved');
  assert.equal(left.leftBy, '2026-12-03T03:10:05.000Z');
  // Seen empty once and full again with no new read there: it may be another item, so only likely.
  const back = fateOf([...frames, press('10:07', 0, 2, 'other2')], 1);
  assert.deepEqual([back.kind, back.sure, back.how], ['tab', false, 'seen']);
  assert.match(back.label, /likely \(its place was seen empty once since\)/);
});

test('a cell hidden under a tooltip, or another tab open, is no answer: the next clear look is', () => {
  const frames = [
    frame('20:00', { left: 'stash', tab: 2, stash: ['ih.'], bag: ['...'], hovered: hov('stash', [[0, 1]], 2) }),
    frame('20:01', { left: 'stash', tab: 2, stash: ['i#.'], bag: ['...'] }),
    frame('20:02', { left: 'stash', tab: 4, stash: ['...'], bag: ['i..'] }),
    frame('20:03', { left: 'stash', tab: 2, stash: ['i..'], bag: ['i..'] }),
  ];
  const f = fateOf(frames, 0);
  assert.equal(f.kind, 'bag');
  assert.equal(f.leftBy, frames[3].at);
  // With no clear look after it, the item is where it was seen.
  assert.equal(fateOf(frames.slice(0, 3), 0).how, 'seen');
});

test('several items moved on one held Ctrl: the ones not read are counted, never guessed', () => {
  const frames = framesOf([
    { status: 'read', at: '2026-12-03T03:20:00.000Z', left: 'stash', tab: 2, stash: ['h.i', '...', 'i..'], bag: ['.....'], hovered: hov('stash', [[0, 0]], 2), itemKey: 'a' },
    { status: 'read', at: '2026-12-03T03:20:09.000Z', left: 'stash', tab: 2, stash: ['...', '...', '...'], bag: ['i.i.i'], hovered: null },
  ], []);
  const moves = unreadMoves(frames);
  // Three cells left the tab: the one read, and two others apart from each other (two items); three
  // items arrived in the bag, one of them the item read.
  assert.deepEqual(moves.map((m) => [m.place, m.left, m.arrived]).sort(), [['stash tab 2', 2, 0], ['the bag', 0, 2]]);
  assert.equal(fateOf(frames, 0).kind, 'bag');
  // The read item that went into the bag is not counted again as an unread arrival there.
  const one = framesOf([
    { status: 'read', at: '2026-12-03T03:20:00.000Z', left: 'stash', tab: 2, stash: ['h..'], bag: ['....'], hovered: hov('stash', [[0, 0]], 2), itemKey: 'a' },
    { status: 'read', at: '2026-12-03T03:20:09.000Z', left: 'stash', tab: 2, stash: ['...'], bag: ['i...'], hovered: null },
  ], []);
  assert.deepEqual(unreadMoves(one), []);
});

// ---- the stash inventory -------------------------------------------------------------------------------
const BOOTS_COPY = 'Item Class: Boots\nRarity: Rare\nStorm Trail\nBronze Greaves\n--------\nArmour: 74\n--------\nRequires: Level 22, 30 Str\n--------\nItem Level: 24\n--------\n20% increased Movement Speed\n+48 to maximum Life\n+21% to Lightning Resistance\n';
const BOOTS_READ = 'Item Class: Boots\nRarity: Rare\nStorm Trail\nBronze Greaves\n--------\nArmour: 74\n--------\nRequires: Level 22, 30 Str\n--------\n20% increased Movement Speed\n+48 to maximum Life';
const readLines = [{ text: '20% increased Movement Speed', kind: 'explicit', sure: true }, { text: '+48 to maximum Life', kind: 'explicit', sure: true }, { text: '+2I% TO LIGHTNING RESISTANCE', kind: 'modifier', sure: false }];

test('a copy replaces the picture read of the same item, and keeps where and when it was first seen', () => {
  const stash = loadStash(null, []);
  const press = noteHover(stash, 'hover-20261203T032000-000Z-x10-y10.jpg');
  const picture = { at: press.at, method: 'text reader', notSure: [{ text: readLines[2].text }] };
  const { entry: read } = keep(stash, { text: BOOTS_READ, parsed: parseItemText(BOOTS_READ), at: press.at, via: 'read from a picture', picture, foundAt: { area: 'The Ardura Caravan' } });
  press.itemKey = read.key;
  assert.ok(sameItem(parseItemText(BOOTS_READ), parseItemText(BOOTS_COPY), 1));
  assert.ok(!sameItem(parseItemText(BOOTS_READ), parseItemText(BOOTS_COPY), 0), 'the copy has a modifier the picture did not read sure');
  // Read again from another picture: the same entry, seen again.
  assert.equal(keep(stash, { text: BOOTS_READ, parsed: parseItemText(BOOTS_READ), at: '2026-12-03T03:21:00.000Z', via: 'read from a picture', picture }).added, false);
  const { entry, replaced } = keep(stash, { text: BOOTS_COPY, parsed: parseItemText(BOOTS_COPY), at: '2026-12-03T03:22:00.000Z', via: 'copied in game' });
  assert.equal(replaced, read.key);
  assert.equal(stash.entries.length, 1);
  assert.equal(entry.text, BOOTS_COPY);
  assert.equal(entry.picture, undefined);
  assert.equal(entry.firstSeen, press.at);
  assert.deepEqual(entry.foundAt, { area: 'The Ardura Caravan' });
  assert.equal(press.itemKey, entry.key, 'the press now points at the copied entry');
  assert.deepEqual(checkAgainstCopy({ read: { lines: readLines } }, entry.parsed), { right: 2, wrong: 0, notSure: 1 });
  // The copy's own time is kept apart from the newest sighting: a later picture of it moves only that.
  assert.equal(entry.lastCopied, '2026-12-03T03:22:00.000Z');
  keep(stash, { text: BOOTS_COPY, parsed: parseItemText(BOOTS_COPY), at: '2026-12-03T03:30:00.000Z', via: 'read from a picture', picture: { at: '2026-12-03T03:30:00.000Z', method: 'text reader', notSure: [] } });
  assert.deepEqual([entry.lastSeen, entry.lastCopied], ['2026-12-03T03:30:00.000Z', '2026-12-03T03:22:00.000Z']);
});

test('an item the pictures place is shown there, and one sold (likely) is no pick to wear', () => {
  const stash = loadStash(null, []);
  const { entry } = keep(stash, { text: BOOTS_COPY, parsed: parseItemText(BOOTS_COPY), at: '2026-12-03T03:19:58.000Z', via: 'copied in game' });
  stash.hovers = [
    { file: 'a', status: 'read', at: '2026-12-03T03:20:00.000Z', left: 'other', tab: null, stash: null, bag: ['h..'], hovered: hov('bag', [[0, 0]]), copyKey: entry.key },
    { file: 'b', status: 'read', at: '2026-12-03T03:20:04.000Z', left: 'other', tab: null, stash: null, bag: ['...'], hovered: null },
  ];
  const c = normalizeCharacter(json('tests/fixtures/character.json'), json('companion/data/tree.json'), '2026-11-20T19:45:00.000Z');
  const rows = inventory(stash, c, Date.parse('2026-12-03T03:30:00.000Z'));
  assert.deepEqual(pickFate(rows[0].place), { kind: 'sold', sure: false, label: 'sold, likely' });
  const build = json('tests/fixtures/guides/test-fixture-mercenary/build.json');
  const notes = json('tests/fixtures/guides/test-fixture-mercenary/notes.json');
  assert.equal(upgradePicks(rows, c, build, notes).find((g) => g.id === 'boots').candidates.length, 0);
  // Before the sale it was a pick to wear.
  stash.hovers.pop();
  const before = inventory(stash, c, Date.parse('2026-12-03T03:30:00.000Z'));
  assert.equal(before[0].place.how, 'seen');
  assert.equal(upgradePicks(before, c, build, notes).find((g) => g.id === 'boots').action, 'Wear this');
});

// ---- the server ------------------------------------------------------------------------------------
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
const until = async (check, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) throw new Error('It never happened.');
    await new Promise((r) => setTimeout(r, 100));
  }
};
const stamp = (t) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.(\d{3})Z$/, '-$1Z');

test('the test server reads a Ctrl-press picture from its saved answer, deletes the picture, and a copy made from that press replaces the read', async () => {
  const pressed = Date.now() - 1500;
  const name = `hover-${stamp(pressed)}-x700-y300.jpg`;
  const snap = `snap-${stamp(pressed - 60_000)}.png`;
  const answer = {
    at: new Date(pressed).toISOString(), left: 'stash', tab: 2, stash: ['ih.', '...'], bag: ['i..'], hovered: hov('stash', [[0, 1]], 2), tooltip: 'one', useful: true,
    read: { status: 'read', method: 'text reader', text: BOOTS_READ, base: 'Bronze Greaves', lines: readLines, notSure: 1 },
  };
  const s = await startTestServer({
    art: emptyArt(),
    prepare: (dir) => {
      mkdirSync(join(dir, 'hover'));
      writeFileSync(join(dir, 'hover', name), '');
      writeFileSync(join(dir, 'hover', name.replace('.jpg', '.answer.json')), JSON.stringify(answer));
      mkdirSync(join(dir, 'snaps'));
      writeFileSync(join(dir, 'snaps', snap), '');
      writeFileSync(join(dir, 'snaps', snap.replace('.png', '.grid.json')), JSON.stringify({ left: 'stash', tab: 2, stash: ['ii.', '...'], bag: ['...'] }));
    },
  });
  try {
    const st = await until(async () => { const x = (await call(`${s.url}api/state`)).json(); return x.stash.presses.read === 1 && x.stash.entries.length && x; });
    assert.equal(existsSync(join(s.dataDir, 'hover', name)), false, 'the picture is deleted once read');
    await until(async () => !existsSync(join(s.dataDir, 'snaps', snap)));
    const boots = st.stash.entries.find((e) => e.name === 'Storm Trail');
    assert.equal(boots.place.kind, 'tab');
    assert.equal(boots.place.how, 'seen');
    assert.equal(boots.picture.notSure.length, 1);
    assert.match((await call(`${s.url}api/summary.txt`)).text, /Storm Trail: in stash tab 2 \(seen there in a screenshot taken .*; certain as of then\), seen in a Ctrl screenshot at /);
    // The copy made from the same press: exact text, and the reader's lines are checked against it.
    assert.equal((await call(`${s.url}api/item`, 'POST', { text: BOOTS_COPY })).status, 200);
    const after = await until(async () => { const x = (await call(`${s.url}api/state`)).json(); return x.stash.entries.some((e) => e.name === 'Storm Trail' && !e.picture) && x; });
    assert.equal(after.stash.entries.filter((e) => e.name === 'Storm Trail').length, 1);
    const saved = JSON.parse(readFileSync(join(s.dataDir, 'stash.json'), 'utf8'));
    assert.deepEqual(saved.hovers[0].check, { right: 2, wrong: 0, notSure: 1, sameItem: true });
    assert.equal(after.stash.entries.find((e) => e.name === 'Storm Trail').place.kind, 'tab', 'the copy keeps the place the press saw');
  } finally { await s.stop(); }
});

test('a copy of another item than the press read is not placed by that press', async () => {
  const pressed = Date.now() - 1500;
  const name = `hover-${stamp(pressed)}-x700-y300.jpg`;
  const charm = itemFromRead(reads.stoneCharm, wording);
  const answer = {
    at: new Date(pressed).toISOString(), left: 'stash', tab: 2, stash: ['ih.', '...'], bag: ['i..'], hovered: hov('stash', [[0, 1]], 2), tooltip: 'one', useful: true,
    read: { status: 'read', method: 'text reader', text: charm.text, base: 'Stone Charm', lines: charm.lines, notSure: 0 },
  };
  const s = await startTestServer({
    art: emptyArt(),
    prepare: (dir) => {
      mkdirSync(join(dir, 'hover'));
      writeFileSync(join(dir, 'hover', name), '');
      writeFileSync(join(dir, 'hover', name.replace('.jpg', '.answer.json')), JSON.stringify(answer));
    },
  });
  try {
    await until(async () => (await call(`${s.url}api/state`)).json().stash.presses.read === 1);
    assert.equal((await call(`${s.url}api/item`, 'POST', { text: BOOTS_COPY })).status, 200);
    const st = await until(async () => { const x = (await call(`${s.url}api/state`)).json(); return x.stash.entries.some((e) => e.name === 'Storm Trail') && x; });
    assert.notEqual(st.stash.entries.find((e) => e.name === 'Storm Trail').place.how, 'seen');
    assert.equal(st.stash.entries.find((e) => e.base === 'Stone Charm').place.how, 'seen');
    const saved = JSON.parse(readFileSync(join(s.dataDir, 'stash.json'), 'utf8'));
    assert.equal(saved.hovers[0].copyKey, undefined);
    assert.equal(saved.hovers[0].check.sameItem, false);
  } finally { await s.stop(); }
});

// ---- real pictures (only where they are on this computer) ----------------------------------------------------------
const PICTURES = process.env.POE2_TEST_PICTURES;
const real = (name) => (PICTURES ? join(PICTURES, name) : null);
const ready = PICTURES && existsSync(real('hover-20261203T032344-604Z-x661-y439.jpg'));
test('real pictures: the tooltip, the hovered cell and the grids are read right', { skip: ready ? false : 'POE2_TEST_PICTURES does not name the folder with the real pictures' }, async () => {
  const work = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'poe2-real-pictures-'));
  try {
    const opts = { work, wordingFile: join(root, 'companion/data/wording.json'), useModel: false };
    const charm = await readHover(loadConfig(), real('hover-20261203T032344-604Z-x661-y439.jpg'), opts);
    assert.deepEqual([charm.left, charm.tab, charm.hovered.area, charm.hovered.cells, charm.read.notSure], ['stash', 2, 'stash', [{ row: 6, col: 9 }], 0]);
    assert.equal(charm.read.text, itemFromRead(reads.stoneCharm, wording).text);
    const none = await readHover(loadConfig(), real('hover-20261203T032358-080Z-x1146-y428.jpg'), opts);
    assert.deepEqual([none.tooltip, none.counts.stash, none.counts.bag], ['none', { filled: 132, empty: 12, unseen: 0 }, { filled: 19, empty: 41, unseen: 0 }]);
    const ruby = await readHover(loadConfig(), real('hover-20261203T032512-674Z-x1893-y1079.jpg'), opts);
    assert.deepEqual([ruby.hovered.area, ruby.hovered.cells, ruby.read.notSure], ['bag', [{ row: 3, col: 3 }], 0]);
    assert.equal(ruby.read.text, itemFromRead(reads.rareRuby, wording).text);
    // The same tooltip at the same cell is read once: an earlier read is handed back, not read again.
    const again = await readHover(loadConfig(), real('hover-20261203T032512-674Z-x1893-y1079.jpg'), { ...opts, known: (fp, h) => (fp === ruby.fingerprint && JSON.stringify(h) === JSON.stringify(ruby.hovered) ? ruby.read : null) });
    assert.equal(again.read.reused, true);
    assert.equal(again.read.text, ruby.read.text);
    // A crossbow in the bag: its +6 was once misread as +0, and its red fire damage was lost.
    const xbow = real('hover-20261203T035432-477Z-x2387-y824.jpg');
    if (existsSync(xbow)) {
      const r = await readHover(loadConfig(), xbow, opts);
      assert.equal(r.read.notSure, 0);
      assert.match(r.read.text, /\n\+6 to Strength$/);
      assert.match(r.read.text, /\nFire Damage: 17-20\n/);
    }
    // A bow in a vendor's window is not the player's: not read.
    const bow = real('hover-20261203T035447-056Z-x682-y531.jpg');
    if (existsSync(bow)) assert.match((await readHover(loadConfig(), bow, opts)).read.why, /not over your stash, bag or worn gear/);
  } finally { rmSync(work, { recursive: true, force: true }); }
});
