// The stash drawn as the game lays it out (companion/lib/stash.mjs tabsView) and one item opened in
// full (itemDetail and /api/stash/item). Every item here is made up.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseItemText } from '../companion/lib/itemtext.mjs';
import { emptyStash, inventory, itemDetail, keep, tabsView } from '../companion/lib/stash.mjs';
import { startTestServer } from '../tools/test-server.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const entry = (key, place, lastSeen = '2026-12-03T06:00:00.000Z', worn = null) => ({ key, place, lastSeen, worn });
const at = (kind, tab, cell) => ({ kind, tab, cell });
const cell = (col, row, w = 1, h = 1) => ({ col, row, w, h });

test('each tab and the bag is a grid with every kept item in its own cells', () => {
  const tabs = tabsView([
    entry('bow', at('tab', 1, cell(0, 0, 2, 4))),
    entry('ring', at('tab', 1, cell(11, 11))),
    entry('nowhere', at('tab', 1, null)), // in the tab, cell not known
    entry('offside', at('tab', 1, cell(11, 0, 2, 2))), // a cell that runs off the tab is no cell
    entry('helm', at('tab', 3, cell(4, 4, 2, 2))),
    entry('flask', at('bag', null, cell(10, 3, 1, 2))),
    entry('toolow', at('bag', null, cell(0, 4, 1, 2))), // the bag is five rows deep
    entry('worn', at('tab', 1, cell(5, 5)), '2026-12-03T06:00:00.000Z', 'helmet'),
    entry('sold', at('sold', null, null)),
    entry('lost', at('unknown', null, null)),
  ]);
  assert.deepEqual(tabs.map((a) => [a.id, a.cols, a.rows]), [['tab 1', 12, 12], ['tab 3', 12, 12], ['bag', 12, 5]]);
  assert.deepEqual(tabs[0].items, [{ key: 'bow', col: 0, row: 0, w: 2, h: 4 }, { key: 'ring', col: 11, row: 11, w: 1, h: 1 }]);
  assert.deepEqual(tabs[0].loose, ['nowhere', 'offside']);
  assert.deepEqual([tabs[2].items.map((i) => i.key), tabs[2].loose], [['flask'], ['toolow']]);
  // What is worn, sold or lost is on no board.
  assert.ok(!JSON.stringify(tabs).match(/worn|sold|lost/));
  // Where two records claim one cell the newer is drawn last, so it lies on top.
  const two = tabsView([entry('new', at('tab', 2, cell(0, 0)), '2026-12-03T07:00:00.000Z'), entry('old', at('tab', 2, cell(0, 0)), '2026-12-03T05:00:00.000Z')]);
  assert.deepEqual(two[0].items.map((i) => i.key), ['old', 'new']);
});

const COPY = 'Item Class: Crossbows\nRarity: Rare\nHollow Core\nTense Crossbow\n--------\nQuality: +12%\nPhysical Damage: 9-17\nAttacks per Second: 1.60\n--------\nRequires: Level 6, 8 Str, 8 Dex\n--------\nItem Level: 10\n--------\n26% increased Bolt Speed (implicit)\n--------\n+7 to Strength\nAdds 4 to 8 Fire Damage';

test('one item opened gives its own text and every line by its kind', () => {
  const stash = emptyStash();
  const { entry: kept } = keep(stash, { text: COPY, parsed: parseItemText(COPY), at: '2026-12-03T06:00:00.000Z', via: 'copied in game' });
  const entries = inventory(stash, null, Date.parse('2026-12-03T06:05:00.000Z'));
  const d = itemDetail(entries, kept.key);
  assert.deepEqual([d.name, d.base, d.rarity, d.itemClass, d.itemLevel, d.quality], ['Hollow Core', 'Tense Crossbow', 'Rare', 'Crossbows', 10, '+12%']);
  assert.deepEqual(d.properties, { Quality: '+12%', 'Physical Damage': '9-17', 'Attacks per Second': '1.60' });
  assert.deepEqual(d.requirements, { level: 6, str: 8, dex: 8 });
  assert.deepEqual([d.implicit, d.explicit], [['26% increased Bolt Speed'], ['+7 to Strength', 'Adds 4 to 8 Fire Damage']]);
  assert.equal(d.text, COPY);
  assert.equal(itemDetail(entries, 'no such key'), null);
});

const call = (url) => new Promise((resolve, reject) => request(url, (res) => { let b = ''; res.on('data', (x) => { b += x; }); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(b) })); }).on('error', reject).end());

test('the server sends the stash with the state and one item\'s detail when asked', async () => {
  const s = await startTestServer({ prepare: (dataDir) => writeFileSync(join(dataDir, 'items.jsonl'), `${JSON.stringify({ at: '2026-12-03T06:00:00.000Z', via: 'copied in game', text: COPY })}\n`) });
  try {
    const state = (await call(`${s.url}api/state`)).body;
    const kept = state.stash.entries.find((e) => e.name === 'Hollow Core');
    assert.equal(kept.base, 'Tense Crossbow');
    assert.ok(Array.isArray(state.stash.tabs));
    const one = await call(`${s.url}api/stash/item?key=${kept.key}`);
    assert.deepEqual([one.status, one.body.name, one.body.explicit.length, one.body.text], [200, 'Hollow Core', 2, COPY]);
    assert.equal((await call(`${s.url}api/stash/item?key=nothing`)).status, 404);
    assert.deepEqual(state.testMode.refused, []);
  } finally { await s.stop(); }
});

test('on the page every item is a button that opens it: in a tab, in the alt gear tab, and wherever it is named', () => {
  const js = readFileSync(join(root, 'web/stash.js'), 'utf8');
  // The boards are part of the section, drawn from the server's layout.
  assert.match(js, /rest\.innerHTML = `\$\{tabsPanel\(s\)\}\$\{status\(s\)\}/);
  assert.match(js, /<button class="st-tile r-\$\{esc\(e\.rarity\)\} \$\{stale\}" type="button" data-item="\$\{esc\(i\.key\)\}" style="\$\{tileAt\(i\)\}"/);
  // The alt gear tab's pieces open too, and so does a name in a pick, an alt gear card and the kept list.
  assert.match(js, /<button class="st-tile r-\$\{esc\(x\.rarity\)\}" type="button" data-item="\$\{esc\(x\.key\)\}" style="\$\{tileAt\(x\.to\)\}"/);
  assert.equal(js.match(/\$\{opener\((?:x|e)\.key, /g).length, 3);
  assert.match(js, /loose\.map\(\(e\) => opener\(e\.key, /); // an item whose cell in the tab is not known
  assert.match(js, /else if \(b\.dataset\.item\) openItem\(b\.dataset\.item\);/);
  // The opened item asks the server for its full read and stays open while the section is drawn again.
  assert.match(js, /const detail = await itemDetail\(key\);/);
  assert.match(readFileSync(join(root, 'web/source.js'), 'utf8'), /fetch\(`\/api\/stash\/item\?key=\$\{encodeURIComponent\(key\)\}`\)/);
  assert.match(js, /document\.body\.append\(d\);/);
});
