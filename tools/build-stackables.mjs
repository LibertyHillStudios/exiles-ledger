#!/usr/bin/env node
// Builds companion/data/stackables.json: the name of every item that is not gear and is told by
// its name alone (currency, shards, essences, runes, soul cores, idols), with the largest stack it
// forms and what it does. A tooltip picture of such an item is trusted only when its name is one of
// these (companion/lib/tooltip.mjs).
//
// Two sources, named in the file:
// - Runes, soul cores and idols: the data that ships with Path of Building (Data/ModRunes.lua),
//   with what each does in each kind of item.
// - Currency, shards and essences: poe2db.tw's "Stackable Currency" page, asked for once (Path of
//   Building's data does not name them). Pass --page <saved file> to build from a saved copy.
//
// Rebuild it with the wording for a new patch:
//
//   node tools/build-stackables.mjs [--page <saved poe2db page>] [Path of Building's Data folder]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PAGE = 'https://poe2db.tw/us/Stackable_Currency';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const at = args.indexOf('--page');
const saved = at >= 0 ? args.splice(at, 2)[1] : null;
const dataDir = args[0] || join(homedir(), '.var/app/community.pathofbuilding.PathOfBuilding/data/RustyPathOfBuilding2/Data');
if (!existsSync(join(dataDir, 'ModRunes.lua'))) { console.error(`No Path of Building data at ${dataDir}`); process.exit(2); }

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const plain = (html) => html.replace(/<[^>]+>/g, '').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&([a-z]+);/g, (m, n) => entities[n] ?? m).replace(/\s+/g, ' ').trim();

// ---- currency, shards and essences: the poe2db page -------------------------------------------
export function fromPage(html) {
  const items = {};
  // Each item: its link (the name), then a block with "Stack Size: 1 / N" and what it does.
  const entry = /<a class="item_currency StackableCurrency"[^>]*><img[^>]*height="16"[^>]*\/>([^<]+)<\/a><div>([\s\S]*?)<\/div><\/div><\/div><\/div>/g;
  for (const [, rawName, body] of html.matchAll(entry)) {
    const name = plain(rawName);
    const stack = /Stack Size: <span[^>]*>\s*1 \/ ([\d,]+)/.exec(body);
    // A range is written with a long dash on the page: the game's own data writes "(4-6)".
    const does = body.split('<div class="explicitMod">').slice(1).map((piece) => plain(piece.split('</div>')[0]).replace(/\((\d+(?:\.\d+)?)\u2014(\d+(?:\.\d+)?)\)/g, '($1-$2)')).filter(Boolean);
    if (!name || items[name]) continue;
    items[name] = { kind: /\bEssence\b/.test(name) ? 'essence' : 'currency', class: 'Stackable Currency', stack: stack ? Number(stack[1].replace(/,/g, '')) : null, does };
  }
  return items;
}

// ---- runes, soul cores and idols: Path of Building --------------------------------------------
const KINDS = { Rune: 'rune', SoulCore: 'soul core', Idol: 'idol', AbyssalEye: 'abyssal eye', CongealedMist: 'congealed mist' };
export function fromRunes(lua) {
  const items = {};
  let name = null;
  let slot = null;
  for (const row of lua.split('\n')) {
    let m;
    if ((m = /^\t\["((?:[^"\\]|\\.)*)"\] = \{$/.exec(row))) { name = m[1].replace(/\\"/g, '"'); slot = null; items[name] = { kind: null, class: 'Augment', stack: null, does: [] }; continue; }
    if (!name) continue;
    if ((m = /^\t\t\["([^"]+)"\] = \{$/.exec(row))) { slot = m[1]; continue; }
    if ((m = /^\s*type = "(\w+)",$/.exec(row))) { items[name].kind ||= KINDS[m[1]] || m[1].toLowerCase(); continue; }
    if (slot && (m = /^\s*"((?:[^"\\]|\\.)*)",\s*$/.exec(row))) items[name].does.push(`${slot[0].toUpperCase()}${slot.slice(1)}: ${m[1].replace(/\\"/g, '"')}`);
  }
  return items;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let html;
  if (saved) html = readFileSync(saved, 'utf8');
  else {
    const res = await fetch(PAGE, { headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) exiles-ledger/1.0' }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) { console.error(`${PAGE} answered ${res.status}`); process.exit(1); }
    html = await res.text();
  }
  const currency = fromPage(html);
  const runes = fromRunes(readFileSync(join(dataDir, 'ModRunes.lua'), 'utf8'));
  // The page must hold what every build of this file has held: a changed page layout must fail here,
  // not quietly leave the reader without names.
  for (const must of ['Orb of Augmentation', 'Scroll of Wisdom', 'Regal Shard', "Armourer's Scrap", 'Lesser Essence of the Body']) {
    if (!currency[must]) { console.error(`The page did not name ${must}: its layout has changed, nothing was written.`); process.exit(1); }
  }
  if (!runes['Lesser Desert Rune']) { console.error('Path of Building did not name the Lesser Desert Rune: nothing was written.'); process.exit(1); }
  const items = Object.fromEntries(Object.entries({ ...runes, ...currency }).sort(([a], [b]) => (a < b ? -1 : 1)));
  const out = {
    builtFrom: `Currency, shards and essences: ${PAGE}. Runes, soul cores and idols: Path of Building (PoE2) data, Data/ModRunes.lua.`,
    builtAt: new Date().toISOString().slice(0, 10),
    items,
  };
  const file = join(root, 'companion/data/stackables.json');
  writeFileSync(file, JSON.stringify(out));
  const count = (k) => Object.values(items).filter((i) => i.kind === k).length;
  console.log(`${Object.keys(items).length} names (${count('currency')} currency, ${count('essence')} essences, ${count('rune')} runes, ${count('soul core')} soul cores, ${count('idol')} idols) -> ${file}`);
}
