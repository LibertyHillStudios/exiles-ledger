// The item card: one card for every place an item is drawn or named. What a
// card says is worked out by plain functions (web/itemcardmodel.js); where it goes and when it
// shows is the page's (web/itemcard.js), whose code is read here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cardModel, cardPlace, CARD_ATTRS, refOf } from '../web/itemcardmodel.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (f) => readFileSync(`${root}${f}`, 'utf8');
const said = (f) => read(f).split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

const MASK = { key: 'mask', name: '', base: "Magpie's Hewn Mask of Plunder", rarity: 'Magic', type: 'Helmets', requirements: { level: 8 }, mods: ['10% increased Rarity of Items found', '8% increased Rarity of Items found'], rarityFound: 18,
  glance: { word: 'Keep', reason: 'Kept for its 18% increased Rarity of Items found, not for your build: worse than your helmet (Stern Peak)' }, place: { kind: 'tab', tab: 3, cell: { col: 2, row: 0, w: 2, h: 2 }, how: 'seen' }, worn: null };
const RING = { key: 'ring', name: 'Fen Whorl', base: 'Amethyst Ring', rarity: 'Rare', type: 'Rings', requirements: { level: 18, int: 10 }, lines: ['+9% to Chaos Resistance', '11% increased Cold Damage', 'Adds 3 to 6 Fire damage to Attacks', '1.8 Life Regeneration per second', '6% increased Rarity of Items found', '+8 to Strength', '+13 to Intelligence', '+7 to Spirit', '+26 to maximum Mana', '9% increased Cast Speed'],
  rarityFound: 6, glance: { word: 'Sell', reason: 'Fen Whorl: worse than your right ring (Gale Whorl)' }, place: { kind: 'bag' }, mayBeGone: 'Not seen for over 2 hours.', worn: null };
const state = () => ({
  character: { name: 'Ashfall', level: 40, equipment: [{ slot: 'helmet', slotName: 'Helmet', name: 'Stern Peak', base: 'Iron Crown', rarity: 'Rare', implicit: [], explicit: ['+41 to maximum Life', '+12% to Fire Resistance'], rune: ['+8% to Cold Resistance'], enchant: [], requirements: { level: 30, str: 36 } }] },
  stash: {
    entries: [MASK, RING],
    alt: { tab: 4, classes: [{ label: 'Helmets', pieces: [{ key: 'mask', fits: true, to: { row: 4, col: 2 }, reasons: [{ purpose: 'rarity', label: 'rarity', unit: '%', value: 18, from: 8, until: null, worn: 1 }] }] }] },
  },
  items: [{ at: '2026-12-04T19:00:00.000Z', via: 'Ctrl+C', parsed: { name: 'Gale Step', base: 'Straw Sandals', rarity: 'Rare', itemClass: 'Boots', requirements: { level: 5 }, implicit: [], explicit: ['15% increased Movement Speed'], rune: [], enchant: [] }, verdict: { verdict: 'upgrade', headline: 'Gale Step: better than your boots (Morrow March)', reasons: ['Compared with Morrow March: +5% movement speed.'] } }],
});

test('a card says what the item is, what to do with it in one word and one sentence, where it lies, and its tags', () => {
  const c = cardModel(state(), { key: 'mask' });
  assert.deepEqual({ name: c.name, base: c.base, rarity: c.rarity, art: c.art }, { name: "Magpie's Hewn Mask of Plunder", base: null, rarity: 'Magic', art: "Magpie's Hewn Mask of Plunder" });
  assert.equal(c.level, 'Level 8 · Helmets');
  assert.deepEqual(c.lines, ['10% increased Rarity of Items found', '8% increased Rarity of Items found']);
  assert.deepEqual([c.word, c.sentence], ['Keep', 'Kept for its 18% increased Rarity of Items found, not for your build: worse than your helmet (Stern Peak).']);
  assert.equal(c.where, 'Tab 3, row 1, column 3');
  assert.deepEqual(c.tags, ['Rarity 18%', 'Alt gear tab: most rarity of your helmets']);
  assert.equal(c.more, 0);
});

test('a long item shows its first lines and how many more there are; its own name is not said twice; needs are said', () => {
  const c = cardModel(state(), { key: 'ring' });
  assert.deepEqual([c.name, c.base], ['Fen Whorl', 'Amethyst Ring']);
  assert.equal(c.level, 'Level 18 · 10 Int · Rings');
  assert.equal(c.lines.length, 8);
  assert.equal(c.more, 2);
  assert.equal(c.sentence, 'Worse than your right ring (Gale Whorl).', 'the name is on the card already');
  assert.equal(c.where, 'Bag');
  assert.equal(c.note, 'May have moved.');
  assert.deepEqual(c.tags, ['Rarity 6%'], 'a tag comes from the item, never from the tab it happens to lie in');
});

test('a worn piece, a copied item and a key nobody knows', () => {
  const worn = cardModel(state(), { slot: 'helmet' });
  assert.deepEqual([worn.name, worn.base, worn.word, worn.where, worn.level], ['Stern Peak', 'Iron Crown', 'Worn', 'Helmet', 'Level 30 · 36 Str']);
  assert.deepEqual(worn.lines, ['+8% to Cold Resistance', '+41 to maximum Life', '+12% to Fire Resistance']);
  const copied = cardModel(state(), { copied: '2026-12-04T19:00:00.000Z' });
  assert.deepEqual([copied.name, copied.word, copied.sentence, copied.where], ['Gale Step', 'Upgrade', 'Better than your boots (Morrow March).', 'Copied in game']);
  assert.equal(cardModel(state(), { key: 'nobody' }), null);
  assert.equal(cardModel(state(), { slot: 'gloves' }), null, 'an empty slot has no card');
  assert.equal(cardModel(null, { key: 'mask' }), null);
});

test('every attribute the page marks an item with is one the card answers to', () => {
  // The page's code is walked: any data attribute that carries an item's key, a worn slot or a copied item's time.
  const carried = new Set();
  for (const f of ['web/stash.js', 'web/armoury.js', 'web/app.js']) {
    for (const m of said(f).matchAll(/data-([a-z-]+)="\$\{esc\(([^)]*)\)\}"/g)) {
      const [, attr, value] = m;
      if (/(^|\.)key$|\bkey\b|\.at$|^slot$/.test(value.trim())) carried.add(`${attr}|${f}`);
    }
  }
  assert.ok(carried.size >= 8, [...carried].join(', '));
  const known = new Set(CARD_ATTRS);
  // Attributes that carry a key for another purpose: a correction, a show-in-tab button beside its own item row, a boss's key.
  const notItems = new Set(['sold|web/stash.js', 'show|web/stash.js', 'k|web/bosses.js', 'ask|web/app.js', 'show|web/app.js', 'jump|web/armoury.js']);
  for (const c of carried) if (!notItems.has(c)) assert.ok(known.has(c.split('|')[0]), `${c} marks an item and has no card`);
  // And the element's own reading of them.
  assert.deepEqual(refOf({ item: 'k1' }), { key: 'k1' });
  assert.deepEqual(refOf({ open: 'k2' }), { key: 'k2' });
  assert.deepEqual(refOf({ card: 'k3' }), { key: 'k3' });
  assert.deepEqual(refOf({ key: 'k4' }), { key: 'k4' });
  assert.deepEqual(refOf({ slot: 'helmet' }), { slot: 'helmet' });
  assert.deepEqual(refOf({ copied: 't' }), { copied: 't' });
  assert.equal(refOf({ tab: '3' }), null);
});

test('the card is placed beside its item, inside the screen, never over the item and never across a fold', () => {
  const card = { w: 300, h: 260 };
  const screen = { w: 1440, h: 900, top: 70 };
  // Room on the right: it goes there, level with the item.
  assert.deepEqual(cardPlace({ left: 400, right: 440, top: 300, bottom: 340 }, card, screen, null), { x: 450, y: 300 });
  // No room on the right: on the left.
  assert.deepEqual(cardPlace({ left: 1300, right: 1340, top: 300, bottom: 340 }, card, screen, null), { x: 990, y: 300 });
  // Near the bottom: lifted to stay on the screen; near the top: under the top bar.
  assert.equal(cardPlace({ left: 400, right: 440, top: 800, bottom: 840 }, card, screen, null).y, 632);
  assert.equal(cardPlace({ left: 400, right: 440, top: 20, bottom: 60 }, card, screen, null).y, 78);
  // A phone-wide screen with no room on either side: under the item (or over it), never on top of it.
  const narrow = { w: 382, h: 600, top: 60 };
  const under = cardPlace({ left: 150, right: 190, top: 100, bottom: 140 }, card, narrow, null);
  assert.deepEqual(under, { x: 20, y: 148 });
  const over = cardPlace({ left: 150, right: 190, top: 500, bottom: 540 }, card, narrow, null);
  assert.equal(over.y, 232);
  for (const p of [under, over]) assert.ok(p.x >= 8 && p.x + card.w <= narrow.w - 8);
  // A short screen with the item in its middle has room for the whole card neither under nor over: the card takes the larger gap, cut to it, and still does not cover the item.
  const mid = { left: 150, right: 190, top: 400, bottom: 430 };
  const cut = cardPlace(mid, { w: 318, h: 276 }, { w: 382, h: 700, top: 178 }, null);
  assert.deepEqual(cut, { x: 11, y: 438, maxH: 254 });
  assert.ok(cut.y >= mid.bottom && cut.y + cut.maxH <= 700 - 8);
  // An opened folding phone: the card stays wholly on one side of the fold.
  const fold = { left: 345, right: 345 };
  const folded = cardPlace({ left: 250, right: 290, top: 200, bottom: 240 }, { w: 300, h: 200 }, { w: 690, h: 829, top: 60 }, fold);
  assert.ok(folded.x + 300 <= fold.left || folded.x >= fold.right, JSON.stringify(folded));
});

test('the page shows the card on a pointer\'s rest and on keyboard focus, never on touch, and never in the way', () => {
  const js = read('web/itemcard.js');
  assert.match(js, /pointerType !== 'mouse'/, 'a finger gets no card: a tap opens the panel as before');
  assert.match(js, /:focus-visible/);
  assert.match(js, /const DWELL = \d+/);
  assert.match(js, /ledger:state/, 'it survives the section being drawn again');
  assert.match(js, /addEventListener\('scroll'/);
  const css = read('web/itemcard.css');
  assert.match(css, /#itemCard \{[^}]*pointer-events: none/, 'it can never take a click meant for what is under it');
  assert.match(read('web/index.html'), /itemcard\.css/);
  assert.match(read('web/app.js'), /from '\.\/itemcard\.js'/);
  // Nothing of the player's own only: the card has no control and no search string.
  assert.doesNotMatch(js, /<button|data-copy|Highlight Items/);
});

test('a piece with a place in the alt gear tab is never "Sell": the card cannot say Sell beside "Alt gear tab"', async () => {
  const { keepForAlt } = await import('../companion/lib/stash.mjs');
  const piece = { fits: true, classLabel: 'Crossbows', reasons: [{ purpose: 'dps', label: 'damage per second', unit: '', value: 44, from: 16, until: null, worn: 1 }] };
  const sell = { word: 'Sell', reason: 'Damnation Core: less physical damage than your Ember Core (27 against 44 average)' };
  assert.deepEqual(keepForAlt(sell, piece, 'Damnation Core'), { word: 'Keep', reason: 'Kept for a new character (most damage per second of your crossbows), not for your build: less physical damage than your Ember Core (27 against 44 average)' });
  // No place in the tab, or no reason: as it was. Any other word: as it was.
  assert.equal(keepForAlt(sell, { ...piece, fits: false }, 'Damnation Core'), sell);
  assert.equal(keepForAlt(sell, null, 'Damnation Core'), sell);
  const keep = { word: 'Keep', reason: 'About the same as your gloves' };
  assert.equal(keepForAlt(keep, piece, 'x'), keep);
  // The stash view applies it to every item and to the picks' own words.
  const code = read('companion/lib/stash.mjs');
  assert.match(code, /keepForAlt\(glanceOf\(e\), fitted\.get\(e\.key\), /);
  assert.match(code, /c\.glance = keepForAlt\(c\.glance, fitted\.get\(c\.key\), /);
});

// ---- the item the player is looking at in the game ---------------------------------------------------
test('the item the player pressed Ctrl over is found by its square before its text is read, and by its read after', async () => {
  const { entryAtSquare, lookedAt } = await import('../web/itemcardmodel.js');
  const at = (key, place, more = {}) => ({ key, worn: null, place, ...more });
  const entries = [
    at('wide', { kind: 'tab', tab: 3, cell: { col: 2, row: 0, w: 2, h: 2 } }),
    at('ring', { kind: 'tab', tab: 3, cell: { col: 0, row: 7, w: 1, h: 1 } }),
    at('other', { kind: 'tab', tab: 2, cell: { col: 0, row: 7, w: 1, h: 1 } }),
    at('bagged', { kind: 'bag', cell: { col: 2, row: 2, w: 2, h: 2 } }),
    at('lost', { kind: 'unknown' }),
  ];
  // A press over stash tab 3, row 8, column 1 (counted from 0 in the record).
  assert.equal(entryAtSquare(entries, { area: 'stash', tab: 3, cells: [{ row: 7, col: 0 }] })?.key, 'ring');
  assert.equal(entryAtSquare(entries, { area: 'stash', tab: 3, cells: [{ row: 1, col: 3 }] })?.key, 'wide', 'any square a large item covers');
  assert.equal(entryAtSquare(entries, { area: 'bag', tab: null, cells: [{ row: 2, col: 2 }, { row: 2, col: 3 }] })?.key, 'bagged');
  assert.equal(entryAtSquare(entries, { area: 'stash', tab: 3, cells: [{ row: 11, col: 11 }] }), null, 'nothing known there: no card by place');
  assert.equal(entryAtSquare(entries, { area: 'stash', tab: null, cells: [{ row: 7, col: 0 }] }), null, 'which tab is not known: no guess');
  assert.equal(entryAtSquare(entries, { area: 'vendor', tab: null, cells: [{ row: 0, col: 0 }] }), null);
  // The newest item the player pressed Ctrl over or copied, from what the list records of each.
  const seen = [at('a', { kind: 'tab', tab: 1 }, { seenInPicture: '2026-12-04T19:39:45.173Z' }), at('b', { kind: 'bag' }, { lastCopied: '2026-12-04T19:41:00.000Z', seenInPicture: '2026-12-04T19:38:00.000Z' }), at('c', { kind: 'tab', tab: 2 })];
  assert.deepEqual(lookedAt(seen), { key: 'b', at: '2026-12-04T19:41:00.000Z' });
  assert.equal(lookedAt([at('c', { kind: 'tab', tab: 2 })]), null);
});

test('the reader says which square was pressed over before it reads the text, and the server passes it on at once', async () => {
  const reader = read('companion/lib/hoverreader.mjs');
  // Before the tooltip is cut out and read: the square is known from the picture's grids alone.
  const before = reader.slice(reader.indexOf('if (!OWN.includes('), reader.indexOf('const cut = cutTooltip('));
  assert.match(before, /early\?\.\(\{ at: record\.at, hovered: record\.hovered, tab: record\.tab/, 'the square is handed over after the grids are read and before the text reader starts');
  const server = read('companion/server.mjs');
  assert.match(server, /event: look\\n/, 'sent to an open page by itself, not with the next whole state');
  assert.match(server, /early: \(seen\) => look\(/);
  // Chat and the picture are still never kept: the signal carries a time and a square, nothing read.
  assert.match(server, /const look = \(press, seen\) => \{[^}]*at: press\.at, area: seen\.hovered\.area, tab: seen\.hovered\.tab \?\? seen\.tab \?\? null, cells: seen\.hovered\.cells/);
});

test('the in-game card has one fixed place on the page, fed by the look event', () => {
  assert.match(read('web/index.html'), /<div class="look-dock" id="lookDock"[^>]*hidden><\/div>/);
  assert.match(read('web/app.js'), /addEventListener\('look'/);
});

test('a piece with a reason to be handed down and no room in the alt gear tab says so in its sentence, never as a tag beside "Sell"', () => {
  // The card showed "Sell" above the tag "For a new character: most damage per second of your bows":
  // a first-time reader takes that for a reason to keep it.
  const BOW = { key: 'bow', name: 'Reed Barrage', base: 'Cultist Bow', rarity: 'Rare', type: 'Bows', requirements: { level: 33 }, lines: ['+31 to Accuracy Rating'], glance: { word: 'Sell', reason: 'Reed Barrage: not for this build' }, place: { kind: 'tab', tab: 1, cell: { col: 1, row: 0, w: 2, h: 4 } }, worn: null };
  const s = state();
  s.stash.entries.push(BOW);
  s.stash.alt.classes.push({ label: 'Bows', pieces: [{ key: 'bow', fits: false, reasons: [{ purpose: 'dps', label: 'damage per second', worn: 1 }] }] });
  const c = cardModel(s, { key: 'bow' });
  assert.equal(c.word, 'Sell');
  assert.deepEqual(c.tags, [], 'no tag that reads as a reason to keep it');
  assert.equal(c.sentence, 'Not for this build. It would suit a new character (most damage per second of your bows), but the alt gear tab has no room for it.');
  // A copy speaks about the player's character.
  // A piece with a place keeps its tag.
  assert.deepEqual(cardModel(s, { key: 'mask' }).tags, ['Rarity 18%', 'Alt gear tab: most rarity of your helmets']);
});

test('an item panel says a comparison once, without the item\'s own name; a found item\'s row and column do not break from their numbers', async () => {
  // The panel of Victory Charm read "Wear it +28 maximum Life, +19% Fire Resistance." then "Victory Charm: better
  // than your amulet (...)." then "Compared with what you wear (...): +28 maximum Life, +19% Fire Resistance."
  const { panelLines, placeWords } = await import('../web/itemcardmodel.js');
  const pick = { headline: 'Victory Charm: better than your amulet (Teal Gold Amulet of Plunder)', differences: ['+28 maximum Life', '+19% Fire Resistance'], comparedWith: 'Teal Gold Amulet of Plunder' };
  assert.deepEqual(panelLines('+28 maximum Life, +19% Fire Resistance', pick, 'Victory Charm', 'what you wear'), ['Better than your amulet (Teal Gold Amulet of Plunder).']);
  // A reason that is not the numbers keeps the comparison, said once.
  assert.deepEqual(panelLines('Victory Charm: better than your amulet (Teal Gold Amulet of Plunder)', pick, 'Victory Charm', 'what you wear'), ['Compared with what you wear (Teal Gold Amulet of Plunder): +28 maximum Life, +19% Fire Resistance.']);
  assert.deepEqual(panelLines('Keep it for later', { headline: 'x: a spare', differences: [], comparedWith: 'an empty slot' }, 'x', 'what you wear'), ['A spare.']);
  assert.deepEqual(panelLines('Anything', null, 'x', 'what you wear'), []);
  assert.equal(placeWords('Tab 1 · row 3, column 11'), 'Tab 1 · row 3, column 11');
  assert.equal(placeWords('Bag · row 3, column 7'), 'Bag · row 3, column 7');
  const page = said('web/stash.js');
  assert.match(page, /panelLines\(/);
  assert.match(page, /placeWords\(it\.place\.text\)/);
});

test('two pieces of one kind that each lead at their own levels say which levels; the list of items taken off leaves out one that is back', async () => {
  // Two bows in one tab each said "most damage per second of your bows":
  // one leads from level 16 until 33, the other from level 33.
  const { goneNames } = await import('../web/itemcardmodel.js');
  const bow = (key, name, level) => ({ key, name, base: 'Bow', rarity: 'Rare', type: 'Bows', requirements: { level }, lines: [], glance: { word: 'Sell', reason: `${name}: not for this build` }, place: { kind: 'tab', tab: 1, cell: { col: 1, row: 0, w: 2, h: 4 } }, worn: null });
  const s = state();
  s.stash.entries.push(bow('b16', 'Fate Branch', 16), bow('b33', 'Reed Barrage', 33));
  s.stash.alt.classes.push({ label: 'Bows', pieces: [
    { key: 'b16', fits: false, reasons: [{ purpose: 'dps', label: 'damage per second', worn: 1, from: 16, until: 33 }] },
    { key: 'b33', fits: false, reasons: [{ purpose: 'dps', label: 'damage per second', worn: 1, from: 33, until: null }] }] });
  assert.match(cardModel(s, { key: 'b16' }).sentence, /\(most damage per second of your bows from level 16 until level 33\)/);
  assert.match(cardModel(s, { key: 'b33' }).sentence, /\(most damage per second of your bows from level 33\)/);
  // One piece of its kind keeps the short wording.
  assert.deepEqual(cardModel(s, { key: 'mask' }).tags, ['Rarity 18%', 'Alt gear tab: most rarity of your helmets']);
  // "No longer there: ... Rime Weaver ..." stood on the page while a Rime Weaver lay in the first square of the tab.
  assert.deepEqual(goneNames([{ name: 'Rime Weaver' }, { name: 'Azure Amulet' }, { name: 'Azure Amulet' }], [{ name: 'Rime Weaver', base: 'Gelid Staff' }, { name: '', base: 'Lapis Amulet' }]), ['Azure Amulet']);
  const page = said('web/app.js');
  assert.match(page, /Read from the game\./);
  assert.match(said('web/stash.js'), /goneNames\(s\.tidied, s\.entries\)/);
});

test('a panel does not repeat its verdict in other capitals, a focused tile can be seen, and a card survives the gap between two tiles', async () => {
  const { panelLines } = await import('../web/itemcardmodel.js');
  // "...not for your build: worse than your right ring (Gale Whorl)." was followed by "Worse than your right ring (Gale Whorl)."
  assert.deepEqual(panelLines('Kept for its 6% increased Rarity of Items found, not for your build: worse than your right ring (Gale Whorl)', { headline: 'Glinting Lazuli Ring of Plunder: worse than your right ring (Gale Whorl)', differences: [], comparedWith: 'Gale Whorl' }, 'Glinting Lazuli Ring of Plunder', 'what you wear'), []);
  // The tile that holds the keyboard's focus wears a ring of its own, not the faint glow a pointer gives.
  const css = read('web/stash.css');
  assert.match(css, /\.st-tile:focus-visible \{[^}]*outline: 2px solid/);
  assert.doesNotMatch(css, /\.st-tile:hover, \.st-tile:focus-visible \{[^}]*outline: none/);
  // Crossing the few pixels between two tiles blanked the card for two frames: leaving an item for no item waits a moment first.
  const code = said('web/itemcard.js');
  assert.match(code, /const AWAY = \d+;/);
  assert.match(code, /away = setTimeout\(hide, AWAY\)/);
  assert.match(code, /clearTimeout\(away\)/);
});

test('the line of level, needs and type never leaves a dot hanging at a line end, and never breaks a type in two', async () => {
  const { levelParts, hangingDots } = await import('../web/itemcardmodel.js');
  assert.deepEqual(levelParts('Level 16 · 14 Str · 14 Dex · Boots'), ['Level 16', '14 Str', '14 Dex', 'Boots']);
  assert.deepEqual(levelParts('Level 8 · Helmets'), ['Level 8', 'Helmets']);
  assert.deepEqual(levelParts(null), []);
  // "LEVEL 16 · 14 STR · 14 DEX ·" over "BOOTS": the third part's dot is the one left hanging.
  assert.deepEqual(hangingDots([10, 10, 10, 24]), [2]);
  assert.deepEqual(hangingDots([10, 10, 10, 10]), []);
  assert.deepEqual(hangingDots([10, 10, 24, 24, 38]), [1, 3]);
  const js = read('web/itemcard.js');
  const css = read('web/itemcard.css');
  assert.match(js, /levelParts\(m\.level\)/, 'the card draws the line part by part');
  assert.match(js, /export function tidyCard\(/, 'and looks at where each part landed');
  assert.match(css, /\.ic-part \{[^}]*white-space: nowrap/, 'a part is never broken ("Body" over "Armours")');
  const app = read('web/app.js');
  assert.match(app, /tidyCard\(el\)/, 'the in-game card is tidied too');
});

test('the card is solid, sits inside the page\'s frame, and marks the moment the item itself has been read', async () => {
  const { turnedToRead } = await import('../web/itemcardmodel.js');
  const css = read('web/itemcard.css');
  // At 98% the page's words under the card showed through it as ghost letters.
  const ic = css.match(/#itemCard \.ic, \.look-dock \.ic \{([^}]*)\}/)[1];
  assert.match(ic, /background: rgb\(7, 8, 11\)/);
  assert.match(css.match(/\.look-label \{([^}]*)\}/)[1], /background: rgb\(7, 8, 11\)/);
  // On a screen a little wider than the page, the card hung across the frame's right border.
  // (And on a screen narrower than the page's widest, where the frame is 18 from the screen's edge: at 1440
  // wide a card 16 from the edge lay across the frame's border.)
  assert.match(css.match(/\.look-dock \{([^}]*)\}/)[1], /right: calc\(max\(0px, \(100vw - 1480px\) \/ 2\) \+ 32px\)/);
  assert.match(css, /@media \(min-width: 2180px\) \{ \.look-dock \{ right: 16px; \} \}/, 'with room beside the page for the whole card, it stands there');
  // The change from "as last known" to "read" was one small line changing colour: it is marked for a moment.
  assert.equal(turnedToRead({ key: 'a', byPlace: true }, { key: 'a', byPlace: false }), true);
  assert.equal(turnedToRead({ key: 'a', byPlace: true }, { key: 'b', byPlace: false }), false, 'another item is not this item read');
  assert.equal(turnedToRead({ key: 'a', byPlace: false }, { key: 'a', byPlace: false }), false, 'drawn again is not read again');
  assert.equal(turnedToRead(null, { key: 'a', byPlace: false }), false);
  assert.match(css, /\.ic-where i\.turned \{[^}]*animation: ic-turned/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{.*\.ic-where i\.turned \{ animation: none/);
});

test('the lines a swap also gains or loses are not marked with a plus or a minus of their own', () => {
  // The game's lines open with their own sign: "+39 to Accuracy Rating" under a plus mark read "+ +39".
  const css = read('web/armoury.css');
  assert.doesNotMatch(css, /\.lg-words\.(gain|loss) li::before \{ content: '[+−-]/);
  assert.match(css, /\.lg-words li::before \{[^}]*content: ''/);
});

test('the top bar\'s sync note folds between "ago" and the time, never inside the time', () => {
  // Under 1500 wide the note folds to two short lines; it broke as "(1:59 PM" over "UTC)".
  const app = read('web/app.js');
  assert.match(app, /const clockOf = \(at\) => `\(\$\{time\(at\)\} \$\{zoneName\(\)\}\)`\.replaceAll\(' ', '\\u00a0'\);/);
  assert.doesNotMatch(app, /\(\$\{time\(s\.at\)\} \$\{zoneName\(\)\}\)/, 'every place uses it');
});

test('a found item\'s place never leaves its dot hanging at a line end either', async () => {
  // In the search's found list the place has a narrow column: "Tab 1 ·" over "row 1," over
  // "column 9". A part there may wrap, so its dot is judged by where the
  // dot itself stands, not where its part begins.
  const { hangingDots, placeParts } = await import('../web/itemcardmodel.js');
  assert.deepEqual(placeParts('Tab 1 · row 1, column 9'), ['Tab 1', 'row 1, column 9']);
  assert.deepEqual(placeParts('Tab 12 · row 11, column 11 · seen there an hour ago'), ['Tab 12', 'row 11, column 11', 'seen there an hour ago']);
  assert.deepEqual(placeParts('Bag'), ['Bag']);
  // "Maps and" / "Spares ·" / "row 11,": the first part begins at 0 and its dot stands at 14; the next part begins at 28.
  assert.deepEqual(hangingDots([0, 28], [14, 28]), [0]);
  assert.deepEqual(hangingDots([0, 14], [14, 14]), [], 'the next part goes on in the dot\'s own line');
  assert.deepEqual(hangingDots([10, 10, 10, 24]), [2], 'the card\'s own line, as before');
  const js = read('web/stash.js');
  assert.match(js, /placeParts\(it\.place\.text\)/);
  assert.match(js, /tidyCard\(\$\('stFound'\)\)/);
  assert.match(read('web/itemcard.js'), /querySelectorAll\('\.ic-level, \.dots'\)/);
});
