// The stash inventory: every item the player has copied in game with Ctrl+C or pressed Ctrl over
// in town, kept in the data folder's stash.json, and what it adds up to: which kept item to wear
// in each slot, and what those swaps do to the character's totals together.
//
// Grinding Gear Games' API offers no stash data for Path of Exile 2, so this is built from the
// things the player does: copying an item (its full text), pressing Ctrl over an item in town
// (one picture, read by companion/lib/hoverreader.mjs) and turning to a stash tab (one picture of
// the game window, read once by companion/lib/snapreader.mjs). Nothing here reads the game or
// touches it.
//
// What is kept on disk: each item's text, its parsed form, when it was first and last copied and
// how often; and each picture's time and what was read from it. Everything else (whether it is
// worn, where it was, the picks) is worked out again from those whenever the character changes.
import { createHash } from 'node:crypto';
import { activeBracket, compareBasis, gearScore, gearValue, judgeItem, withDefaults } from './advisor.mjs';
import { upgradesView } from './upgrades.mjs';
import { altBox, reasonText } from './altgear.mjs';
import { rarityOf, totals } from './character.mjs';
import { slotFor } from './itemtext.mjs';
import { framesOf, newestGrids, placesByKey, seenPlacesByKey, unreadMoves } from './moves.mjs';
import { CELL } from './screen.mjs';
import { stackableNamed } from './stackables.mjs';
import { itemClassOf } from './tooltip.mjs';

// A picture places the items copied up to this long after it was taken.
export const PICTURE_WINDOW_MS = 60_000;
// Picture records kept (the picture script itself keeps the newest 60 picture files).
const PICTURES_KEPT = 300;

// Lines that change while the item stays the same: a stack's size and a flask's charges.
const VOLATILE = [/^Stack Size: /, /^Currently has \d+ Charges?$/];

// One item, one key: the same item copied twice is one entry. Two items whose text is identical
// in every line (two unidentified copies of one base, say) cannot be told apart and share a key.
export function itemKey(text) {
  const lines = String(text).replace(/\r/g, '').split('\n').map((l) => l.trim()).filter((l) => l && !VOLATILE.some((re) => re.test(l)));
  return createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16);
}

export const emptyStash = () => ({ version: 1, entries: [], pictures: [], hovers: [] });

// The saved file, or a fresh inventory seeded with the items copied before it existed.
export function loadStash(saved, earlierCopies = []) {
  // An entry is an item that was parsed: one saved without it (a tooltip read by its name alone)
  // is dropped, as nothing can be judged from it.
  if (saved && Array.isArray(saved.entries)) return { version: 1, entries: saved.entries.filter((e) => e && e.parsed && e.text), pictures: Array.isArray(saved.pictures) ? saved.pictures : [], hovers: Array.isArray(saved.hovers) ? saved.hovers : [], dropped: Array.isArray(saved.dropped) ? saved.dropped : [] };
  const stash = emptyStash();
  for (const c of [...earlierCopies].sort((a, b) => (a.at < b.at ? -1 : 1))) keep(stash, c);
  return stash;
}

// The unidentified entry an identified copy is the same item as: same class, rarity and item
// level, and the identified name holds the unidentified base (a magic item's name wraps its base).
// When several match, the newest is taken: the one most likely just identified.
function unidentifiedTwin(stash, parsed) {
  if (parsed.unidentified) return null;
  const words = (s) => ` ${String(s || '').toLowerCase()} `;
  return stash.entries.filter((e) => e.parsed.unidentified && e.parsed.itemClass === parsed.itemClass && e.parsed.rarity === parsed.rarity
    && e.parsed.itemLevel === parsed.itemLevel && e.parsed.base && words(`${parsed.name} ${parsed.base}`).includes(words(e.parsed.base)))
    .sort((a, b) => (a.lastSeen < b.lastSeen ? 1 : -1))[0] || null;
}

// Whether an item read from a picture is the same item as a kept one: same rarity, name and base,
// every modifier the picture read sure is on the kept one, and the kept one has no more modifiers
// than the picture read plus the lines it was not sure of.
const plain = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const modLines = (p) => [...(p.implicit || []), ...(p.explicit || [])].map(plain);
export function sameItem(fromPicture, kept, notSure = 0) {
  if (!fromPicture || !kept) return false;
  if (plain(fromPicture.rarity) !== plain(kept.rarity) || plain(fromPicture.base) !== plain(kept.base) || plain(fromPicture.name) !== plain(kept.name)) return false;
  const theirs = new Set(modLines(kept));
  const mine = modLines(fromPicture);
  return mine.every((m) => theirs.has(m)) && theirs.size <= mine.length + notSure;
}

// Keeps one item: copied with Ctrl+C (its exact text), or read from a Ctrl-press picture (`picture`:
// { at, method, notSure: [lines not sure] }). Returns the entry, whether it is new, and the entry
// it replaced: an unidentified copy of the same item identified since, or a picture read of the
// item now copied. A picture read of an item already kept adds a sighting and changes nothing else.
// `foundAt` is where the player was when the item was first kept (area, act, level): the
// nearest thing to "when it was found" that the game lets a tool know. A later copy never replaces it.
export function keep(stash, { text, parsed, at, via, foundAt = null, picture = null }) {
  if (!parsed) throw new TypeError('keep() takes an item that was parsed.');
  const notSure = picture?.notSure?.length || 0;
  if (picture) {
    const same = stash.entries.find((e) => e.key === itemKey(text) || sameItem(parsed, e.parsed, e.picture ? Math.max(notSure, e.picture.notSure?.length || 0) : notSure));
    if (same) {
      Object.assign(same, { lastSeen: at > same.lastSeen ? at : same.lastSeen, seenInPicture: at });
      return { entry: same, added: false, replaced: null };
    }
    const entry = { key: itemKey(text), text, parsed, firstSeen: at, lastSeen: at, copies: 0, via, foundAt, picture, seenInPicture: at };
    stash.entries.push(entry);
    return { entry, added: true, replaced: null };
  }
  const key = itemKey(text);
  const found = stash.entries.find((e) => e.key === key);
  if (found) {
    Object.assign(found, { text, parsed, lastSeen: at > found.lastSeen ? at : found.lastSeen, copies: found.copies + 1, via, lastCopied: at });
    return { entry: found, added: false, replaced: null };
  }
  // A copy is exact: it replaces a picture read of the same item, and keeps its history.
  const read = stash.entries.find((e) => e.picture && sameItem(e.parsed, parsed, e.picture.notSure?.length || 0));
  const twin = read || unidentifiedTwin(stash, parsed);
  if (twin) {
    stash.entries = stash.entries.filter((e) => e !== twin);
    for (const h of stash.hovers || []) if (h.itemKey === twin.key) h.itemKey = key;
  }
  const entry = { key, text, parsed, firstSeen: twin ? twin.firstSeen : at, lastSeen: at, copies: 1 + (twin ? twin.copies : 0), via, lastCopied: at, foundAt: (twin && twin.foundAt) || foundAt || null, ...(read?.seenInPicture ? { seenInPicture: read.seenInPicture } : {}) };
  stash.entries.push(entry);
  return { entry, added: !twin, replaced: twin ? twin.key : null };
}

export function remove(stash, key) {
  const before = stash.entries.length;
  stash.entries = stash.entries.filter((e) => e.key !== key);
  return before - stash.entries.length;
}

// ---- the list tidies itself --------------------------------------------------------------------
// Nobody keeps this list by hand. An item that was copied or pressed Ctrl over leaves it by
// itself once a later whole check of its place does not find it:
//  - the pictures show it sold or gone: its squares were seen empty at a later look, with a vendor
//    open or nothing open (moves.mjs);
//  - a later picture shows its stash tab, or the bag, with every square seen and none filled.
// Until such a check it stays, marked "may have moved" after two hours. Returns what was dropped;
// the newest are kept in `stash.dropped` so the page can say what went and why.
const DROPPED_KEPT = 40;
const emptyLook = (rows) => !!rows && rows.length > 0 && rows.every((line) => [...line].every((ch) => ch === CELL.empty));
const lastSeenThere = (r) => Math.max(...[r.lastSeen, r.place.at, r.place.stillAt, r.place.leftBy].filter(Boolean).map((t) => Date.parse(t)));
function dropWhy(r, frames) {
  const p = r.place;
  if (p.kind === 'sold') return 'it was sold';
  if (p.kind === 'gone') return 'it was dropped, used or destroyed';
  if (p.kind !== 'bag' && !(p.kind === 'tab' && Number.isInteger(p.tab))) return null;
  const where = p.kind === 'bag' ? 'your bag' : `stash tab ${p.tab}`;
  const since = lastSeenThere(r);
  const rowsOf = (f) => (p.kind === 'bag' ? f.bag : f.left === 'stash' && f.tab === p.tab ? f.stash : null);
  if (frames.some((f) => Date.parse(f.at) > since && emptyLook(rowsOf(f)))) return `a later look at ${where} showed it empty`;
  return null;
}
export function tidy(stash, character, now = Date.now()) {
  const frames = framesOf(stash.hovers, stash.pictures);
  const dropped = [];
  for (const r of inventory(stash, character, now)) {
    if (r.worn) continue;
    const why = dropWhy(r, frames);
    if (why) dropped.push({ key: r.key, name: r.parsed.name || r.parsed.base, at: new Date(now).toISOString(), why });
  }
  if (!dropped.length) return dropped;
  const keys = new Set(dropped.map((d) => d.key));
  stash.entries = stash.entries.filter((e) => !keys.has(e.key));
  stash.dropped = [...(stash.dropped || []), ...dropped].slice(-DROPPED_KEPT);
  return dropped;
}

// ---- pictures --------------------------------------------------------------------------------
// tools/stash-snap.sh names each picture by the moment it was taken, in UTC.
export function pictureTime(file) {
  const m = /snap-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})-(\d{3})Z\.png$/.exec(file);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z` : null;
}

// Adds a picture record for a file not seen before. Returns the record, or null if it is known.
export function notePicture(stash, file, status = 'pending', why = null) {
  if (stash.pictures.some((p) => p.file === file)) return null;
  const at = pictureTime(file);
  if (!at) return null;
  const record = { file, at, status, readAt: null, error: why, answer: null };
  stash.pictures.push(record);
  stash.pictures.sort((a, b) => (a.at < b.at ? -1 : 1));
  if (stash.pictures.length > PICTURES_KEPT) stash.pictures.splice(0, stash.pictures.length - PICTURES_KEPT);
  return record;
}

// Reading a picture takes the claude command some seconds, so only the newest few wait their
// turn: when more than `most` are waiting, the oldest are passed over. Returns how many were.
export function trimWaiting(stash, most = 8) {
  const waiting = stash.pictures.filter((p) => p.status === 'pending');
  const over = waiting.slice(0, Math.max(0, waiting.length - most));
  for (const p of over) Object.assign(p, { status: 'skipped', error: `Not read: more than ${most} pictures were waiting, and only the newest are read.` });
  return over.length;
}

// ---- Ctrl-press pictures ---------------------------------------------------------------------------
// tools/stash-snap.sh --hover names each by its moment in UTC and the pointer's place.
export function hoverTime(file) {
  const m = /hover-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})-(\d{3})Z-x-?\d+-y-?\d+\.(?:jpg|png)$/.exec(file);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z` : null;
}
const HOVERS_KEPT = 400;

// Adds a record for a Ctrl-press picture not seen before. Returns it, or null if it is known.
export function noteHover(stash, file, status = 'pending', why = null) {
  stash.hovers ||= [];
  if (stash.hovers.some((h) => h.file === file)) return null;
  const at = hoverTime(file);
  if (!at) return null;
  const record = { file, at, status, error: why };
  stash.hovers.push(record);
  stash.hovers.sort((a, b) => (a.at < b.at ? -1 : 1));
  if (stash.hovers.length > HOVERS_KEPT) stash.hovers.splice(0, stash.hovers.length - HOVERS_KEPT);
  return record;
}

// The Ctrl-press picture a copy came from: Ctrl+C presses Ctrl first, so its picture is taken at
// most a few seconds before the copy arrives.
export const COPY_AFTER_PRESS_MS = 5000;
export function pressBefore(stash, at) {
  const t = Date.parse(at);
  return [...(stash.hovers || [])].reverse().find((h) => { const d = t - Date.parse(h.at); return d >= 0 && d <= COPY_AFTER_PRESS_MS; }) || null;
}

// How a picture read compares with a copy of the same item: modifier lines the picture read sure
// that are on the copy (right) and not on it (wrong), and the lines it was not sure of.
export function checkAgainstCopy(record, copyParsed) {
  if (!record.read?.lines || !copyParsed) return null;
  const theirs = new Set(modLines(copyParsed));
  const sure = record.read.lines.filter((l) => l.sure && (l.kind === 'implicit' || l.kind === 'explicit'));
  return { right: sure.filter((l) => theirs.has(plain(l.text))).length, wrong: sure.filter((l) => !theirs.has(plain(l.text))).length, notSure: record.read.lines.filter((l) => !l.sure).length };
}

const shows = (p) => p.status === 'read' && p.answer?.stashOpen === true && Number.isInteger(p.answer.tab);

// Where an item copied at a moment was: the stash tab in the newest picture taken at most a minute
// before, when that picture shows a stash tab; otherwise "bag or unknown". A tab number comes only
// from a picture, so it says so.
export function placeOf(at, pictures) {
  const t = Date.parse(at);
  let best = null;
  for (const p of pictures) {
    const pt = Date.parse(p.at);
    if (pt <= t && t - pt <= PICTURE_WINDOW_MS && (!best || pt > Date.parse(best.at))) best = p;
  }
  if (!best) return { kind: 'unknown', tab: null, label: 'place not known' };
  if (best.status === 'pending' || best.status === 'reading') return { kind: 'pending', tab: null, label: 'still being looked up', pictureAt: best.at };
  if (shows(best)) return { kind: 'tab', tab: best.answer.tab, label: `stash tab ${best.answer.tab}`, pictureAt: best.at, fromPicture: true };
  return { kind: 'unknown', tab: null, label: 'place not known', pictureAt: best.at };
}

// ---- the inventory -----------------------------------------------------------------------------
const plainText = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const modsOf = (i) => [...(i.implicit || []), ...(i.explicit || []), ...(i.rune || []), ...(i.enchant || [])];

// An item's type for the page's search and its report by type: the game's own class of the item
// ("Staves", "Body Armours"), with the stackable kinds this project's data names told apart
// (essences, runes, soul cores, idols) and "Stackable Currency" said plainly. What the data does
// not know is "Other": never guessed into a class.
const KIND_TYPE = { essence: 'Essences', rune: 'Runes', 'soul core': 'Soul Cores', idol: 'Idols' };
export function typeOf(parsed) {
  const known = stackableNamed(parsed?.base);
  if (known && KIND_TYPE[known.kind]) return KIND_TYPE[known.kind];
  const cls = parsed?.itemClass || known?.class || null;
  if (!cls) return 'Other';
  return cls === 'Stackable Currency' ? 'Currency' : cls;
}
// The group a type is listed under, from the tags the game's data gives the item's base.
const tagGroup = (tags) => {
  if (tags.has('weapon') || tags.has('onehand') || tags.has('twohand')) return 'Weapons';
  if (tags.has('armour') || tags.has('quiver')) return 'Armour and off-hand';
  if (tags.has('amulet') || tags.has('ring') || tags.has('belt')) return 'Jewellery';
  if (tags.has('flask')) return 'Flasks and charms';
  return null;
};
// Each class's group, from the bases of that class in the game's data, so a magic item whose base
// the read did not separate from its name is still listed with its class.
const classGroups = new WeakMap();
function groupsByClass(wording) {
  if (!wording?.bases) return new Map();
  if (!classGroups.has(wording)) {
    const m = new Map();
    for (const b of wording.bases.values()) { const cls = itemClassOf(b); const g = tagGroup(new Set(b.tags || [])); if (cls && g && !m.has(cls)) m.set(cls, g); }
    classGroups.set(wording, m);
  }
  return classGroups.get(wording);
}
export function groupOf(parsed, wording) {
  const cls = parsed?.itemClass || '';
  const known = groupsByClass(wording).get(cls) || tagGroup(new Set(wording?.bases?.get(String(parsed?.base || '').toLowerCase())?.tags || []));
  if (known) return known;
  if (/Gems?$/.test(cls)) return 'Gems';
  if (stackableNamed(parsed?.base) || cls === 'Stackable Currency' || cls === 'Augment') return 'Currency and augments';
  return cls ? 'More' : 'Other';
}

// The worn piece a copied item is, if it is one: the same name and base, and at least half of
// the worn piece's modifiers among the copy's (the API and the copy can word a modifier apart).
export function wornAs(parsed, equipment) {
  return equipment.find((w) => {
    if (plainText(w.base) !== plainText(parsed.base) || plainText(w.name) !== plainText(parsed.name)) return false;
    const theirs = modsOf(w).map(plainText);
    const mine = new Set(modsOf(parsed).map(plainText));
    if (!theirs.length || !mine.size) return !theirs.length && !mine.size;
    return theirs.filter((m) => mine.has(m)).length * 2 >= theirs.length;
  }) || null;
}

// An item not confirmed by a copy for this long may have been sold, moved or used. The stash
// changes all the time during play, so it is shown as "may be gone", never trusted blindly.
export const STALE_MS = 2 * 60 * 60_000;

// Why a kept item may be gone, or null: no copy for a long time, or a newer picture of its tab
// shows fewer items than were copied from that tab. (A picture cannot say which item went: the
// reader counts items, it does not place each one.)
function goneWhy(e, place, pictures, fromTab, now) {
  if (place.kind === 'sold' || place.kind === 'gone') return null; // said by its place already
  if (now - Date.parse(e.lastSeen) > STALE_MS) return 'Not seen for over 2 hours.';
  if (place.kind !== 'tab') return null;
  const later = pictures.filter((p) => shows(p) && p.answer.tab === place.tab && p.at > e.lastSeen && Number.isInteger(p.answer.itemCount));
  const newest = later[later.length - 1];
  if (newest && newest.answer.itemCount < fromTab.get(place.tab)) return `A newer screenshot of tab ${place.tab} shows ${newest.answer.itemCount} items, fewer than the ${fromTab.get(place.tab)} copied from it.`;
  return null;
}

// Every kept item with what is worked out about it now: worn or not, where it was, which slot,
// and whether it may be gone. The inventory is shared by every character on the account; worn
// is judged against the character given.
export function inventory(stash, character, now = Date.now()) {
  const frames = framesOf(stash.hovers, stash.pictures);
  const tracked = placesByKey(frames);
  const seenAt = seenPlacesByKey(frames);
  const rows = stash.entries.map((e) => {
    const worn = character ? wornAs(e.parsed, character.equipment) : null;
    // A place a picture shows (or worked out from the pictures after it) is newer than one guessed
    // from the copy's time.
    const fromPictures = tracked.get(e.key);
    const place = fromPictures ? { ...fromPictures, fromPicture: true } : placeOf(e.lastSeen, stash.pictures);
    // How many of it are in view now: the places it was read in and is still seen in (two alike
    // items read the same). One when the pictures do not say.
    const places = seenAt.get(e.key) || [];
    return { ...e, worn: worn ? worn.slot : null, wornName: worn ? worn.slotName : null, place, slot: slotFor(e.parsed.itemClass), count: Math.max(1, places.length), places };
  });
  const fromTab = new Map();
  for (const r of rows) if (r.place.kind === 'tab') fromTab.set(r.place.tab, (fromTab.get(r.place.tab) || 0) + 1);
  for (const r of rows) r.mayBeGone = r.worn ? null : goneWhy(r, r.place, stash.pictures, fromTab, now);
  return rows.sort((a, b) => (a.lastSeen < b.lastSeen ? 1 : -1));
}

// ---- the stash as the game lays it out -------------------------------------------------------
// Each stash tab and the bag as a grid of cells, with every kept item that has a known cell in its
// place, for the page to draw the way the game does. A stash tab is 12 by 12 cells and the bag 12
// by 5. A kept item whose cell is not known is `loose`: it is listed under its tab.
const AREA_SIZE = { tab: { cols: 12, rows: 12 }, bag: { cols: 12, rows: 5 } };
export function tabsView(entries) {
  const areas = new Map();
  const area = (kind, tab) => {
    const id = kind === 'bag' ? 'bag' : `tab ${tab}`;
    if (!areas.has(id)) areas.set(id, { id, kind, tab: kind === 'tab' ? tab : null, ...AREA_SIZE[kind], items: [], loose: [] });
    return areas.get(id);
  };
  // Oldest first, so where two records claim one cell the newer is drawn on top.
  for (const e of [...entries].sort((a, b) => (a.lastSeen < b.lastSeen ? -1 : 1))) {
    if (e.worn) continue;
    if (!(e.place.kind === 'tab' || e.place.kind === 'bag') || (e.place.kind === 'tab' && !Number.isInteger(e.place.tab))) continue;
    const a = area(e.place.kind, e.place.tab);
    const c = e.place.cell;
    // A cell outside the place's size is not drawn (a misread cell must not paint a square that
    // is not there): the item is listed under the tab instead, so nothing is dropped.
    if (c && Number.isInteger(c.col) && Number.isInteger(c.row) && c.col >= 0 && c.row >= 0 && c.col + (c.w || 1) <= a.cols && c.row + (c.h || 1) <= a.rows) a.items.push({ key: e.key, col: c.col, row: c.row, w: c.w || 1, h: c.h || 1 });
    else a.loose.push(e.key);
  }
  // Numbered tabs in order, then the bag.
  return [...areas.values()].sort((a, b) => (a.kind === 'bag') - (b.kind === 'bag') || a.tab - b.tab);
}

// Everything about one kept item, for the page to show when it is opened: the read's own text and
// all its lines by kind, which the list sent with every state leaves out to stay small.
export function itemDetail(entries, key) {
  const e = entries.find((x) => x.key === key);
  if (!e) return null;
  const p = e.parsed;
  return {
    key: e.key, text: e.text || null,
    name: p.name || '', base: p.base, rarity: p.rarity, itemClass: p.itemClass, itemLevel: p.itemLevel ?? null, quality: p.quality || null, sockets: p.sockets ?? null,
    properties: p.properties || {}, requirements: p.requirements || {}, unmet: p.unmet || [],
    implicit: p.implicit || [], explicit: p.explicit || [], rune: p.rune || [], enchant: p.enchant || [], crafted: p.crafted || [], notes: p.notes || [],
    corrupted: !!p.corrupted, mirrored: !!p.mirrored, unidentified: !!p.unidentified, flavour: p.flavour || null, stackSize: p.stackSize || null, recovers: p.recovers || null,
    notSure: e.picture?.notSure || [],
  };
}

// ---- the guide's later brackets --------------------------------------------------------------
// When a later part of the guide wants this item: the lowest level at which its notes move to
// this weapon base or keep this kind of weapon for the swap, or its data names this weapon base.
// Only weapons: a weapon's base sets its damage, while an armour base the guide names later says
// nothing about whether this piece's modifiers are worth keeping. At one level the guide's own
// words come first.
export function laterUse(parsed, character, build, notes) {
  if (!character || !build) return null;
  notes = withDefaults(notes);
  const found = [];
  for (const w of notes.weapon || []) if (w.fromLevel > character.level && w.base === parsed.base) found.push({ level: w.fromLevel, why: w.why });
  const later = notes.weaponJudge?.later;
  if (later && later.itemClass === parsed.itemClass && modsOf(parsed).some((m) => m.includes(later.mod))) {
    const swap = build.brackets.find((b) => /swap/i.test(b.title) && b.levels?.from > character.level);
    if (swap) found.push({ level: swap.levels.from, why: later.why });
  }
  for (const b of build.brackets) {
    const from = b.levels?.from;
    if (!from || from <= character.level) continue;
    for (const slot of ['weapon', 'weaponSet2']) {
      const i = b.equipment?.slots?.[slot];
      if (i?.name && i.name === parsed.base) found.push({ level: from, why: `The guide's ${SLOT_WORDS[slot]} for ${b.title} is a ${i.name}.` });
    }
  }
  return found.sort((a, b) => a.level - b.level)[0] || null;
}
const SLOT_WORDS = { weapon: 'weapon', weaponSet2: 'weapon set 2', offHand: 'off hand', helmet: 'helmet', body: 'body armour', gloves: 'gloves', boots: 'boots', belt: 'belt', amulet: 'amulet', ringLeft: 'ring', ringRight: 'ring', flask1: 'life flask', flask2: 'mana flask' };

// ---- the verdict at a glance -------------------------------------------------------------------
// One or two words to read mid-game, then the one reason. The full reasons stay for later.
const UNMET = { level: 'level', str: 'Strength', dex: 'Dexterity', int: 'Intelligence' };
export function glance({ parsed, v, wear, needsLevel, later, worn, differences: diffs = [] }) {
  if (worn) return { word: 'Worn', reason: `You are wearing it${worn ? ` (${worn})` : ''}.` };
  if (wear) return { word: 'Wear it', reason: diffs.length ? diffs.slice(0, 3).join(', ') : v.headline };
  if (parsed.unidentified && v.verdict !== 'upgrade') return { word: 'Identify first', reason: `Not identified yet. Identify it, then copy it again: the new copy replaces this one.` };
  if (parsed.unmet?.length) return { word: 'Keep', reason: `The game marks its ${parsed.unmet.map((k) => UNMET[k]).join(' and ')} requirement as not met, so you cannot wear it yet.` };
  if (needsLevel) return { word: 'Keep', reason: `Until level ${needsLevel}: it needs level ${needsLevel}.` };
  // A piece of the guide's later base that lacks what that bracket needs carries its own sentence (advisor.mjs, laterWithout).
  if (later && v.verdict !== 'upgrade' && !v.laterWithout) return { word: 'Keep', reason: `For level ${later.level}. ${later.why}` };
  // Rarity gear is kept: it is worn for roaming when a zone is easy, and it is hand-me-down gear
  // for a new character. It is still no piece for this build, and the one sentence says both.
  if (v.verdict === 'skip' && rarityOf(parsed)) {
    const lead = `${parsed.name || parsed.base}: `;
    const said = v.headline.startsWith(lead) ? v.headline.slice(lead.length) : v.headline;
    return { word: 'Keep', reason: `Kept for its ${rarityOf(parsed)}% increased Rarity of Items found, not for your build: ${said}` };
  }
  if (v.verdict === 'skip') return { word: 'Sell', reason: v.headline };
  if (v.verdict === 'use') return { word: 'Use it', reason: v.headline };
  if (v.verdict === 'upgrade') return { word: 'Keep', reason: `${v.headline}, but another of your items is better for the slot.` };
  if (v.verdict === 'sidegrade') return { word: 'Keep', reason: v.headline };
  if (v.verdict === 'keep') return { word: 'Keep', reason: v.headline };
  return { word: 'Check', reason: v.headline };
}

// A piece with a place in the alt gear tab is kept, whatever the guide's rules make of it for
// this build: the page cannot say "Sell" on one line and "it has a place in your alt gear tab" on
// the next. The one sentence says both, as with rarity gear.
export function keepForAlt(g, piece, name) {
  if (!g || g.word !== 'Sell' || !piece?.fits || !piece.reasons?.length) return g;
  const lead = `${name}: `;
  const said = g.reason.startsWith(lead) ? g.reason.slice(lead.length) : g.reason;
  const why = reasonText(piece.reasons[0], piece.classLabel).replace(/:\s[^:]*$/, '');
  return { word: 'Keep', reason: `Kept for a new character (${why}), not for your build: ${said}` };
}

// ---- upgrade picks -------------------------------------------------------------------------------
// The gear slots picks are made for. Rings are one group of two slots.
export const GROUPS = [
  { id: 'weapon', label: 'Weapon', slots: ['weapon'], kind: 'weapon' },
  { id: 'offHand', label: 'Off hand', slots: ['offHand'], kind: 'offHand' },
  { id: 'helmet', label: 'Helmet', slots: ['helmet'], kind: 'helmet' },
  { id: 'body', label: 'Body armour', slots: ['body'], kind: 'body' },
  { id: 'gloves', label: 'Gloves', slots: ['gloves'], kind: 'gloves' },
  { id: 'boots', label: 'Boots', slots: ['boots'], kind: 'boots' },
  { id: 'belt', label: 'Belt', slots: ['belt'], kind: 'belt' },
  { id: 'amulet', label: 'Amulet', slots: ['amulet'], kind: 'amulet' },
  { id: 'rings', label: 'Rings', slots: ['ringLeft', 'ringRight'], kind: 'ring' },
  { id: 'flaskLife', label: 'Life flask', slots: ['flaskLife'], kind: 'flaskLife' },
  { id: 'flaskMana', label: 'Mana flask', slots: ['flaskMana'], kind: 'flaskMana' },
];

// judgeItem's order of verdicts, best first.
const RANK = { upgrade: 0, sidegrade: 1, info: 2, keep: 3, use: 3, skip: 4 };

const asWorn = (parsed, slot) => ({ slot, implicit: parsed.implicit || [], explicit: parsed.explicit || [], rune: parsed.rune || [], enchant: parsed.enchant || [] });
const propsOf = (w) => (Array.isArray(w.properties) ? Object.fromEntries(w.properties.map((p) => [p.name, p.value])) : w.properties || {});
// A copy says what a flask recovers; a worn flask has it in a property line, as judgeItem reads it.
const recoveryOf = (w) => {
  if (w.recovers) return w.recovers.amount;
  const line = Array.isArray(w.properties) ? w.properties.map((p) => p.name).join(' ') : '';
  return Number(/Recovers ([\d,]+)/.exec(line)?.[1]?.replace(/,/g, '')) || 0;
};

// The number judgeItem compares within a slot: physical damage for a guide that judges weapons by
// it, the amount a flask recovers, else the weighed life, resistance, speed and added damage.
function valueIn(kind, item, weaponByPhys) {
  if (kind === 'flaskLife' || kind === 'flaskMana') return recoveryOf(item);
  const s = gearScore([...(item.implicit || []), ...(item.explicit || []), ...(item.rune || [])], propsOf(item));
  return kind === 'weapon' && weaponByPhys ? s.phys : gearValue(s);
}

const STATS = [['life', 'maximum Life', ''], ['fire', 'Fire Resistance', '%'], ['cold', 'Cold Resistance', '%'], ['lightning', 'Lightning Resistance', '%'], ['chaos', 'Chaos Resistance', '%'], ['movementSpeed', 'movement speed', '%'], ['spirit', 'Spirit', ''], ['strength', 'Strength', ''], ['dexterity', 'Dexterity', ''], ['intelligence', 'Intelligence', '']];
const sumOf = (item) => totals({ equipment: item ? [asWorn(item, 'x')] : [], passives: { questRewards: [] } });

// What wearing one item instead of another changes, in plain words.
export function differences(item, worn) {
  const [a, b] = [sumOf(item), sumOf(worn)];
  const out = [];
  for (const [k, label, unit] of STATS) {
    const d = a[k] - b[k];
    if (d > 0) out.push(`+${d}${unit} ${label}`);
    else if (d < 0) out.push(`loses ${-d}${unit} ${label}`);
  }
  const flat = gearScore(modsOf(item), {}).flat - (worn ? gearScore(modsOf(worn), {}).flat : 0);
  if (flat) out.push(`${flat > 0 ? '+' : 'loses '}${Math.round(Math.abs(flat) * 10) / 10} average added damage`);
  return out;
}

const requirementsOf = (p) => Object.fromEntries(['level', 'str', 'dex', 'int'].map((k) => [k, p.requirements?.[k] ?? null]).filter(([, v]) => v !== null));

// For each slot: what is worn, every kept item that fits it ranked by the guide's rules
// (judgeItem's), and which ones to wear. A pick is "Wear this" only when judgeItem calls it an
// upgrade over the piece it replaces and the character meets its level.
export function upgradePicks(entries, character, build, notes) {
  if (!character) return [];
  notes = withDefaults(notes);
  const weaponByPhys = !!(build && notes.weaponJudge);
  const by = Object.fromEntries(character.equipment.map((i) => [i.slot, i]));
  // An item sold or gone (likely) is no pick, though it stays listed with where it went.
  const pool = entries.filter((e) => !e.worn && e.slot && e.place?.kind !== 'sold' && e.place?.kind !== 'gone');
  return GROUPS.map((g) => {
    const inGroup = (slot) => g.slots.includes(slot) || (g.kind === 'ring' && slot.startsWith('ring'));
    const fits = pool.filter((e) => (g.kind === 'ring' ? e.slot === 'ring' : e.slot === g.kind));
    // Each slot of the group, weakest worn piece first (an empty slot is the weakest).
    const targets = g.slots.map((slot) => ({ slot, worn: by[slot] || null }))
      .sort((a, b) => (a.worn ? valueIn(g.kind, a.worn, weaponByPhys) : -Infinity) - (b.worn ? valueIn(g.kind, b.worn, weaponByPhys) : -Infinity));
    // judgeItem compares with the weakest piece of a slot's kind, so it sees only the target piece.
    const against = (target) => ({ ...character, equipment: character.equipment.filter((i) => !inGroup(i.slot) || i === target.worn) });
    const judgeFor = (e, target) => judgeItem(e.parsed, against(target), build, notes);
    const ranked = (list, target) => list.map((e) => ({ e, v: judgeFor(e, target) }))
      .sort((a, b) => (RANK[a.v.verdict] ?? 9) - (RANK[b.v.verdict] ?? 9) || valueIn(g.kind, b.e.parsed, weaponByPhys) - valueIn(g.kind, a.e.parsed, weaponByPhys));
    // Not wearable now: it needs a higher level, or the copy says a requirement is not met.
    const tooHigh = (e) => (e.parsed.requirements?.level || 0) > character.level || (e.parsed.unmet || []).length > 0;

    const wear = [];
    let left = fits;
    for (const target of targets) {
      const top = ranked(left, target).find((x) => !tooHigh(x.e));
      if (!top || top.v.verdict !== 'upgrade') break; // the weakest piece cannot be beaten, so no stronger one can
      wear.push({ slot: target.slot, key: top.e.key, replaces: target.worn ? (target.worn.name || target.worn.base) : null });
      left = left.filter((e) => e !== top.e);
    }
    const weakest = targets[0];
    const candidates = ranked(fits, weakest).map(({ e, v: vWeakest }) => {
      const w = wear.find((x) => x.key === e.key);
      const target = w ? targets.find((t) => t.slot === w.slot) : weakest;
      const v = target === weakest ? vWeakest : judgeFor(e, target);
      return {
        key: e.key, name: e.parsed.name, base: e.parsed.base, rarity: e.parsed.rarity, itemClass: e.parsed.itemClass,
        requirements: requirementsOf(e.parsed), unidentified: !!e.parsed.unidentified, place: e.place, lastSeen: e.lastSeen,
        mods: modsOf(e.parsed), verdict: v.verdict, headline: v.headline, reasons: v.reasons, source: v.source, ...(v.laterWithout ? { laterWithout: true } : {}),
        wear: w ? w.slot : null, needsLevel: (e.parsed.requirements?.level || 0) > character.level ? e.parsed.requirements.level : null, unmet: e.parsed.unmet || [],
        differences: differences(e.parsed, target.worn), comparedWith: target.worn ? (target.worn.name || target.worn.base) : 'an empty slot',
        mayBeGone: e.mayBeGone, later: laterUse(e.parsed, character, build, notes), via: e.via,
      };
    });
    // The picks to wear head the list, in the order they were made; the rest keep the guide's order.
    candidates.sort((x, y) => (x.wear ? wear.findIndex((w) => w.key === x.key) : wear.length) - (y.wear ? wear.findIndex((w) => w.key === y.key) : wear.length));
    for (const c of candidates) c.glance = glance({ parsed: fits.find((e) => e.key === c.key).parsed, v: c, wear: c.wear, needsLevel: c.needsLevel, later: c.later, differences: c.differences });
    const worn = targets.map((t) => (t.worn ? { slot: t.slot, slotName: t.worn.slotName, name: t.worn.name, base: t.worn.base, rarity: t.worn.rarity, requirements: t.worn.requirements || (t.worn.requiredLevel ? { level: t.worn.requiredLevel } : {}), mods: modsOf(t.worn), art: t.worn.art || null } : { slot: t.slot, empty: true }));
    const action = wear.length ? 'Wear this' : `Keep what you wear`;
    return { id: g.id, label: g.label, kind: g.kind, worn, candidates, wear, action };
  });
}

// The most of each resistance the game counts, before anything that raises the maximum: Path of
// Building's game data, Data/Misc.lua, characterConstants "base_maximum_all_resistances_%".
export const RESISTANCE_CAP = 75;

// ---- the whole set -------------------------------------------------------------------------------
// Totals as worn now and as they would be with every "Wear this" pick taken, from totals() alone.
export function wholeSet(character, picks, entries) {
  if (!character) return null;
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const swaps = picks.flatMap((g) => g.wear).filter((w) => byKey.has(w.key));
  const now = totals(character);
  const swapped = { ...character, equipment: [...character.equipment.filter((i) => !swaps.some((w) => w.slot === i.slot)), ...swaps.map((w) => asWorn(byKey.get(w.key).parsed, w.slot))] };
  const after = totals(swapped);
  const keys = ['life', 'fire', 'cold', 'lightning', 'chaos', 'movementSpeed'];
  // A resistance the swaps would take past the game's ceiling: the part over it does nothing.
  const over = ['fire', 'cold', 'lightning', 'chaos'].filter((k) => after[k] > RESISTANCE_CAP && after[k] > now[k]).map((k) => ({ stat: k, to: after[k], wasted: after[k] - Math.max(RESISTANCE_CAP, now[k]) }));
  return { swaps: swaps.length, now, after, change: Object.fromEntries(keys.map((k) => [k, after[k] - now[k]])), drops: keys.filter((k) => after[k] < now[k]), over, cap: RESISTANCE_CAP };
}

// ---- what the pictures say -----------------------------------------------------------------------
const newestPerTab = (pictures) => {
  const tabs = new Map();
  for (const p of pictures) if (shows(p) && (!tabs.has(p.answer.tab) || p.at > tabs.get(p.answer.tab).at)) tabs.set(p.answer.tab, p);
  return [...tabs.values()].sort((a, b) => a.answer.tab - b.answer.tab);
};

// Per stash tab: how many items its newest picture shows, and how many kept items were copied there.
export function coverage(entries, pictures) {
  return newestPerTab(pictures).map((p) => ({
    tab: p.answer.tab, itemCount: p.answer.itemCount ?? null, pictureAt: p.at, fromPicture: true,
    copied: entries.filter((e) => e.place.kind === 'tab' && e.place.tab === p.answer.tab).length,
  }));
}

// The stackable items each tab's newest picture shows, with their stack numbers: best guesses.
export function stackables(pictures) {
  return newestPerTab(pictures).flatMap((p) => (p.answer.stackables || []).map((s) => ({ tab: p.answer.tab, name: s.name, count: s.count, pictureAt: p.at, fromPicture: true })));
}

export function gold(pictures) {
  const p = [...pictures].reverse().find((x) => x.status === 'read' && Number.isInteger(x.answer?.gold));
  return p ? { amount: p.answer.gold, pictureAt: p.at, fromPicture: true } : null;
}

// What is NOT known, first: per tab, how many items its newest picture shows against how many of
// them were copied, with the picture's age. Pictures arrive unevenly (a tab turned with the mouse
// takes none), so a tab with no picture, or an old one, says so.
export function unknowns(entries, pictures, now = Date.now(), grids = { tabs: [], bag: null }) {
  const counted = coverage(entries, pictures).map((c) => {
    const p = pictures.find((x) => x.at === c.pictureAt);
    return { ...c, notCopied: c.itemCount === null ? null : Math.max(0, c.itemCount - c.copied), pictureAgeMs: now - Date.parse(c.pictureAt), note: p?.answer?.note || null };
  });
  // Each tab: the model's item count where there is one, and the cells counted from the pixels of
  // the newest picture of it (exact for what it shows; cells under a tooltip are not seen).
  const numbers = [...new Set([...counted.map((t) => t.tab), ...grids.tabs.map((t) => t.tab)])].sort((a, b) => a - b);
  // Items, not lines: two alike items in one line are two.
  const items = (list) => list.reduce((n, e) => n + (e.count || 1), 0);
  const known = (tab) => items(entries.filter((e) => !e.worn && e.place.kind === 'tab' && e.place.tab === tab));
  const tabs = numbers.map((tab) => {
    const c = counted.find((t) => t.tab === tab) || { tab, itemCount: null, copied: known(tab), notCopied: null, pictureAt: null, pictureAgeMs: null, note: null };
    const g = grids.tabs.find((t) => t.tab === tab) || null;
    return { ...c, copied: known(tab), notCopied: c.itemCount === null ? null : Math.max(0, c.itemCount - known(tab)), cells: g ? { filled: g.filled, empty: g.empty, unseen: g.unseen, total: g.cells, at: g.at, ageMs: now - Date.parse(g.at) } : null };
  });
  const lines = [];
  if (!tabs.length) lines.push(`No stash tab has been checked yet, so this page knows only the items you copied or pressed Ctrl over.`);
  for (const t of tabs) {
    const cells = t.cells ? `${t.cells.filled} of ${t.cells.total} squares filled${t.cells.unseen ? ` (${t.cells.unseen} not visible)` : ''}, counted from a screenshot` : null;
    const items = t.itemCount === null ? null : `about ${t.itemCount} items (an estimate), ${t.notCopied} of them not known yet`;
    lines.push(`Tab ${t.tab}: ${[cells, items].filter(Boolean).join('; ') || 'its screenshot could not be counted'}; ${t.copied} of its items ${t.copied === 1 ? 'is' : 'are'} known.`);
  }
  const bagKnown = items(entries.filter((e) => !e.worn && e.place.kind === 'bag'));
  const bag = grids.bag ? { filled: grids.bag.filled, empty: grids.bag.empty, unseen: grids.bag.unseen, total: grids.bag.cells, at: grids.bag.at, ageMs: now - Date.parse(grids.bag.at), known: bagKnown } : null;
  if (bag) lines.push(`Bag: ${bag.filled} of ${bag.total} squares filled${bag.unseen ? ` (${bag.unseen} not visible)` : ''}, counted from a screenshot; ${bagKnown} of its items ${bagKnown === 1 ? 'is' : 'are'} known.`);
  return { tabs, bag, lines, countsAreEstimates: counted.length > 0, pending: pictures.filter((p) => p.status === 'pending' || p.status === 'reading').length };
}

// Everything the page and the summary show about the stash, worked out now.
// `awaySince` is the moment the game said the player went away, while that still holds: time
// since then does not age an item toward "may be gone", because nothing moves by hand meanwhile.
// `wording` is the wording index (hoverreader.mjs wordingIndex); with it the alt gear tab is
// worked out too (altgear.mjs).
export function stashView(stash, character, guide, now = Date.now(), awaySince = null, wording = null, altGear = null, extra = {}) {
  const entries = inventory(stash, character, awaySince ?? now);
  const build = guide?.build || null;
  const picks = upgradePicks(entries, character, build, guide?.notes);
  // Every kept item's verdict at a glance: a gear pick's from the picks, anything else from judgeItem.
  const fromPicks = new Map(picks.flatMap((g) => g.candidates).map((c) => [c.key, c.glance]));
  const glanceOf = (e) => {
    if (e.worn) return glance({ parsed: e.parsed, worn: e.wornName });
    if (fromPicks.has(e.key)) return fromPicks.get(e.key);
    const v = judgeItem(e.parsed, character, build, guide?.notes);
    const needsLevel = character && (e.parsed.requirements?.level || 0) > character.level ? e.parsed.requirements.level : null;
    return glance({ parsed: e.parsed, v, needsLevel, later: laterUse(e.parsed, character, build, guide?.notes) });
  };
  const tabs = tabsView(entries);
  // The alt gear tab is worked out before the words, because a place in it changes a "Sell".
  const alt = wording ? altBox(entries, picks, wording, { character, tab: altGear?.tab ?? null, weaponsFirst: altGear?.weaponsFirst || [], first: altGear?.first || [], special: altGear?.special || null }) : null;
  const fitted = new Map((alt?.box || []).map((p) => [p.key, p]));
  const nameOf = (key) => { const p = entries.find((e) => e.key === key)?.parsed; return p ? p.name || p.base : ''; };
  for (const c of picks.flatMap((g) => g.candidates)) c.glance = keepForAlt(c.glance, fitted.get(c.key), nameOf(c.key));
  const glanceFor = (e) => keepForAlt(glanceOf(e), fitted.get(e.key), e.parsed.name || e.parsed.base);
  const counts = { total: entries.reduce((n, e) => n + (e.count || 1), 0), kinds: entries.length, worn: entries.filter((e) => e.worn).length, gear: entries.filter((e) => e.slot && !e.worn).length };
  const pics = stash.pictures;
  const frames = framesOf(stash.hovers, pics);
  const hovers = stash.hovers || [];
  const done = hovers.filter((h) => h.status === 'read');
  return {
    entries: entries.map((e) => ({ ...(({ text, parsed, ...rest }) => rest)(e), name: e.parsed.name, base: e.parsed.base, rarity: e.parsed.rarity, itemClass: e.parsed.itemClass, stackSize: e.parsed.stackSize, unidentified: !!e.parsed.unidentified, requirements: requirementsOf(e.parsed), glance: glanceFor(e),
      // For the search and the report by type: the item's type and group, and the lines a search reads.
      type: typeOf(e.parsed), group: groupOf(e.parsed, wording), ...(rarityOf(e.parsed) ? { rarityFound: rarityOf(e.parsed) } : {}), lines: [...modsOf(e.parsed), ...(e.parsed.crafted || []).filter((m) => !(e.parsed.explicit || []).includes(m))] })),
    counts: { ...counts, mayBeGone: entries.filter((e) => e.mayBeGone).length, unknownPlace: entries.filter((e) => !e.worn && e.place.kind !== 'tab').length },
    unknowns: unknowns(entries, pics, now, newestGrids(frames)),
    // Items that moved between two pictures of the same place and were never read.
    moves: unreadMoves(frames).slice(0, 8),
    presses: {
      total: hovers.length, read: done.length, waiting: hovers.filter((h) => h.status === 'pending' || h.status === 'reading').length,
      withItem: done.filter((h) => h.read?.text).length, notSure: done.filter((h) => h.read?.notSure).length,
      byModel: done.filter((h) => h.read?.model && !h.read.model.error).length, failed: hovers.filter((h) => h.status === 'error').slice(-3).map((h) => ({ at: h.at, error: h.error })),
      newest: done[done.length - 1]?.at || null,
    },
    // What the list dropped by itself in the last day, newest first, and why (tidy).
    tidied: (stash.dropped || []).filter((d) => now - Date.parse(d.at) < 24 * 60 * 60_000).reverse(),
    computedAt: new Date(now).toISOString(),
    character: character?.name || null,
    picks,
    wholeSet: wholeSet(character, picks, entries),
    // Slot by slot: what is worn, the pick for it and exactly what the swap changes (upgrades.mjs).
    // `extra` carries what only the server holds: the advice's steps, the tree and the gem levels.
    upgrades: upgradesView({ character, entries, picks, steps: extra.steps || [], notes: guide?.notes, bracket: character && build ? activeBracket(build, character).bracket : null, tree: extra.tree || null, gemLevels: extra.gemLevels || null, gemNeeds: extra.gemNeeds || [], cap: RESISTANCE_CAP, now }),
    tabs,
    alt,
    coverage: coverage(entries, pics),
    stackables: stackables(pics),
    gold: gold(pics),
    pictures: { total: pics.length, read: pics.filter((p) => p.status === 'read').length, waiting: pics.filter((p) => p.status === 'pending' || p.status === 'reading').length, newest: pics[pics.length - 1] || null, failed: pics.filter((p) => p.status === 'error').slice(-3) },
    // How the Armoury compares and where its attribute numbers come from, said once.
    method: [compareBasis(build, guide?.notes, character && build ? activeBracket(build, character).bracket : null), `The game does not send your Strength, Dexterity and Intelligence, so they are calculated from your class, passives and gear. Every swap is checked against them and against what your gems need. If a requirement shows red in game, you cannot wear the piece yet.`],
    bracket: character && build ? activeBracket(build, character).bracket.title : null,
  };
}
