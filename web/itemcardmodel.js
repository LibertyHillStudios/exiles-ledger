// The item card: what it says about one item, and where it goes beside the item. Plain functions
// with no page in them, so the tests run them as the page does (web/itemcard.js draws the card).
//
// One card for every place an item is drawn or named. It is to be taken in at
// a glance: the picture, the name in its rarity's colour, the level it can be worn at, its lines,
// then what the page says: one word with one sentence, where it lies, and a tag or two.

// The attributes the page marks an item with, and what each carries.
export const CARD_ATTRS = ['item', 'open', 'card', 'key', 'slot', 'copied'];
export function refOf(dataset) {
  const key = dataset.item || dataset.open || dataset.card || dataset.key;
  if (key) return { key };
  if (dataset.slot) return { slot: dataset.slot };
  if (dataset.copied) return { copied: dataset.copied };
  return null;
}

const LINES = 8; // more than this and the card stops being a glance
const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
const stop = (t) => (/[.!?]$/.test(t) ? t : `${t}.`);
// The one sentence beside the word, without the item's own name in front: the card already shows it.
const sentenceOf = (text, name) => { if (!text) return null; const lead = `${name}: `; return stop(cap(text.startsWith(lead) ? text.slice(lead.length) : text)); };
const levelOf = (req = {}, type = null) => [req.level > 1 ? `Level ${req.level}` : null, req.str ? `${req.str} Str` : null, req.dex ? `${req.dex} Dex` : null, req.int ? `${req.int} Int` : null, type && type !== 'Other' ? type : null].filter(Boolean).join(' · ') || null;
const wornLines = (i) => [...(i.enchant || []), ...(i.implicit || []), ...(i.rune || []), ...(i.explicit || [])];
const PLACE = { bag: 'Bag', worn: 'Worn', sold: 'Sold', gone: 'Gone', stash: 'Stash', moved: 'Moved', pending: 'Still being looked up' };
// A stash tab as the page says it: by its number.
export const tabSay = (p, { stash = false } = {}) => `${stash ? 'stash tab' : 'Tab'} ${p.tab}`;
const placeOf = (p) => {
  if (!p) return null;
  if (p.kind === 'tab') return `${tabSay(p)}${p.cell ? `, row ${p.cell.row + 1}, column ${p.cell.col + 1}` : ''}`;
  return PLACE[p.kind] || 'Place not known';
};
// Why a piece is in the alt gear tab, in a few words.
const altWords = (r, cls) => (r.purpose === 'guide' ? 'named in the levelling guide' : r.spare ? `a spare with ${r.label}` : r.worn > 1 ? `one of your best ${cls} for ${r.label}` : `${r.most || 'most'} ${r.label} of your ${cls}`);
// What a copied item's verdict is called.
const COPIED = { upgrade: 'Upgrade', sidegrade: 'About the same', skip: 'Not worth keeping', keep: 'Keep', use: 'Use it', info: 'Note' };

// A piece's rarity lines added together, for the tag on a piece the stash list does not hold.
const rarityIn = (lines) => lines.reduce((n, l) => { const m = /^(\d+)% increased Rarity of Items found$/.exec(l); return m ? n + Number(m[1]) : n; }, 0);
const rarityTag = (lines) => (rarityIn(lines) ? [`Rarity ${rarityIn(lines)}%`] : []);
// The line of level, needs and type, part by part. The card draws each part whole (a type is never
// broken: "Body" over "Armours") with its dot after it, and hides a dot left hanging where the line
// wraps ("Level 16 · 14 Str · 14 Dex ·" over "Boots").
export const levelParts = (level) => (level ? String(level).split(' · ') : []);
// Which parts' dots hang: the next part begins on a lower line. `tops` is each part's top on the page.
// Where a part may itself wrap (a found item's place in its narrow column), `dots` is where each part's dot stands.
export const hangingDots = (tops, dots = tops) => tops.map((t, i) => (i < tops.length - 1 && tops[i + 1] > dots[i] + 1 ? i : -1)).filter((i) => i >= 0);
// The in-game card first shows what the page knew in the pressed square, then the item as read:
// true at that change for one item, so the page can mark the moment.
export const turnedToRead = (before, now) => Boolean(before && now && before.key === now.key && before.byPlace && !now.byPlace);

const card = (o) => ({ name: null, base: null, rarity: 'Normal', art: null, level: null, lines: [], more: 0, word: null, sentence: null, where: null, note: null, tags: [], ...o });
const shown = (lines) => ({ lines: lines.slice(0, LINES), more: Math.max(0, lines.length - LINES) });

// `ref` is { key } for an item the stash list knows, { slot } for a worn piece, { copied } for an
// item copied in game (its time). Null when there is nothing to show.
export function cardModel(state, ref) {
  if (!state || !ref) return null;
  if (ref.key) {
    const e = state.stash?.entries?.find((x) => x.key === ref.key);
    if (!e) return null;
    const name = e.name || e.base;
    const tags = [];
    if (e.rarityFound) tags.push(`Rarity ${e.rarityFound}%`);
    // A piece with a place in the alt gear tab wears a tag. One with a reason to be handed down and
    // no room there says so in its sentence: as a tag beside "Sell" it read as a reason to keep it.
    let noRoom = '';
    for (const k of state.stash?.alt?.classes || []) {
      const p = k.pieces.find((x) => x.key === e.key);
      if (!p?.reasons?.length) continue;
      // Where two or more pieces of the kind each lead for the same thing at their own levels, each says which levels.
      const r = p.reasons[0];
      const steps = k.pieces.filter((x) => (x.reasons || []).some((y) => y.purpose === r.purpose && y.label === r.label)).length;
      const levels = steps > 1 && r.purpose !== 'guide' && !r.spare && (r.from > 1 || r.until) ? ` ${r.from > 1 ? `from level ${r.from}` : 'from the start'}${r.until ? ` until level ${r.until}` : ''}` : '';
      const why = `${altWords(r, k.label.toLowerCase())}${levels}`;
      if (p.fits) tags.push(`Alt gear tab: ${why}`);
      else noRoom = ` It would suit a new character (${why}), but the alt gear tab has no room for it.`;
    }
    const sentence = sentenceOf(e.glance?.reason, name);
    return card({ name, base: e.name ? e.base : null, rarity: e.rarity, art: e.base, level: levelOf(e.requirements, e.type), ...shown(e.mods || e.lines || []),
      word: e.glance?.word || null, sentence: noRoom ? `${sentence || ''}${noRoom}`.trim() : sentence, where: e.worn ? 'Worn' : placeOf(e.place), note: e.mayBeGone ? 'May have moved.' : null, tags, stack: e.stackSize?.have || null });
  }
  if (ref.slot) {
    const i = state.character?.equipment?.find((x) => x.slot === ref.slot);
    if (!i) return null;
    return card({ name: i.name || i.base, base: i.name ? i.base : null, rarity: i.rarity, art: i.base, icon: i.icon || null, level: levelOf(i.requirements), ...shown(wornLines(i)), word: 'Worn', where: i.slotName || null, tags: rarityTag(wornLines(i)) });
  }
  if (ref.copied) {
    const i = state.items?.find((x) => x.at === ref.copied);
    if (!i) return null;
    const p = i.parsed;
    const name = p.name || p.base;
    return card({ name, base: p.name ? p.base : null, rarity: p.rarity, art: p.base, level: levelOf(p.requirements, p.itemClass), ...shown(wornLines(p)),
      word: i.verdict ? COPIED[i.verdict.verdict] || 'Note' : null, sentence: sentenceOf(i.verdict?.headline, name), where: 'Copied in game', tags: rarityTag(wornLines(p)) });
  }
  return null;
}

// ---- the item the player is looking at in the game ------------------------------------------------------
// The item the list knows to lie in the square the player pressed Ctrl over. `look` is what the reader
// saw in the picture before reading any text: the area (stash or bag), the stash tab's number and
// the squares under the pointer. Null when nothing is known there, or the tab is not known: a
// card by place is only ever the known item of that exact square.
export function entryAtSquare(entries, look) {
  if (!look?.cells?.length || !['stash', 'bag'].includes(look.area)) return null;
  if (look.area === 'stash' && !Number.isInteger(look.tab)) return null;
  const covers = (c, sq) => sq.col >= c.col && sq.col < c.col + (c.w || 1) && sq.row >= c.row && sq.row < c.row + (c.h || 1);
  return (entries || []).find((e) => !e.worn && e.place?.cell && (look.area === 'bag' ? e.place.kind === 'bag' : e.place.kind === 'tab' && e.place.tab === look.tab) && look.cells.some((sq) => covers(e.place.cell, sq))) || null;
}

// The newest item the player pressed Ctrl over or copied in game, from what the list records of each
// (the time of its last Ctrl press picture and of its last copy). Null when there is none.
export function lookedAt(entries) {
  let best = null;
  for (const e of entries || []) {
    const at = [e.seenInPicture, e.lastCopied].filter(Boolean).sort().pop();
    if (at && (!best || at > best.at)) best = { key: e.key, at };
  }
  return best;
}

// Where the card goes for an item at `anchor` (its box on the screen): beside it on the right,
// level with it; on the left when the right has no room; under or over it on a narrow screen.
// Always inside the screen (`screen.top` is the top bar's foot), never over the item itself, and
// wholly on one side of a fold. `fold` is { left, right } or null.
export function cardPlace(anchor, { w, h }, screen, fold = null, gap = 10) {
  const clear = (x) => !fold || x + w <= fold.left || x >= fold.right;
  const y = Math.round(Math.max(screen.top + 8, Math.min(anchor.top, screen.h - h - 8)));
  const right = anchor.right + gap;
  if (right + w <= screen.w - 8 && clear(right)) return { x: Math.round(right), y };
  const left = anchor.left - gap - w;
  if (left >= 8 && clear(left)) return { x: Math.round(left), y };
  const mid = (anchor.left + anchor.right) / 2;
  let x = Math.max(8, Math.min(mid - w / 2, screen.w - w - 8));
  if (!clear(x)) {
    const onLeft = mid < (fold.left + fold.right) / 2;
    if (onLeft && fold.left - w >= 8) x = Math.min(x, fold.left - w);
    else if (!onLeft && fold.right + w <= screen.w - 8) x = Math.max(x, fold.right);
  }
  const under = anchor.bottom + 8;
  if (under + h <= screen.h - 8) return { x: Math.round(x), y: Math.round(under) };
  const top = screen.top + 8;
  if (anchor.top - 8 - h >= top) return { x: Math.round(x), y: Math.round(anchor.top - 8 - h) };
  // Room for the whole card neither under nor over the item: it takes the larger of the two and
  // is cut to it (`maxH`), so the item itself is never covered.
  const [below, above] = [screen.h - 8 - under, anchor.top - 8 - top];
  return below >= above ? { x: Math.round(x), y: Math.round(under), maxH: Math.max(0, Math.floor(below)) } : { x: Math.round(x), y: Math.round(top), maxH: Math.max(0, Math.floor(above)) };
}

// ---- an item's panel --------------------------------------------------------------------------
// The lines under a panel's verdict, each thing said once. The verdict's own reason is already
// on the page: a headline that only repeats it is left out, the item's own name is not said
// again, and the numbers of a comparison are not listed a second time when the reason is those
// numbers. `worn` is how the page says what is worn ("what you wear").
export function panelLines(reason, pick, name, worn) {
  if (!pick) return [];
  const bare = (t) => String(t || '').replace(/[.\s]+$/, '').trim();
  const unnamed = (t) => { const lead = `${name}: `; const r = bare(String(t || '').startsWith(lead) ? String(t).slice(lead.length) : t); return r ? r[0].toUpperCase() + r.slice(1) : r; };
  const said = unnamed(reason);
  const head = unnamed(pick.headline);
  const numbers = (pick.differences || []).join(', ');
  const out = [];
  if (head && head.toLowerCase() !== said.toLowerCase() && !said.toLowerCase().endsWith(head.toLowerCase())) out.push(`${head}.`);
  if (numbers && said !== numbers) out.push(`Compared with ${pick.comparedWith === 'an empty slot' ? 'an empty slot' : `${worn} (${pick.comparedWith})`}: ${numbers}.`);
  return out;
}

// A place as the found list shows it: "row 3" and "column 11" each stay on one line.
export const placeWords = (text) => String(text ?? '').replace(/\b(row|column) (\d+)/gi, '$1\u00a0$2');
// The same place part by part (its tab, its square, when it was seen), so the page can draw each with its dot and hide a dot left hanging.
export const placeParts = (text) => placeWords(text).split(' · ').filter(Boolean);

// The names of items the list took off by itself, each once, leaving out one that is on the list
// again (an item read again after it was taken off is there, whatever the older note says).
export function goneNames(tidied, entries) {
  const here = new Set((entries || []).map((e) => e.name || e.base));
  return [...new Set((tidied || []).map((d) => d.name))].filter((n) => n && !here.has(n));
}
