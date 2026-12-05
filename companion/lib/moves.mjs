// Where each item is now, worked out from the pictures the player's own key presses take: a Ctrl press
// in town (the key that moves an item between bag and stash, or sells it) and an arrow key that
// turns a stash tab. Each picture's grids say which cells hold an item (companion/lib/screen.mjs);
// a Ctrl-press picture also says which item the pointer was over.
//
// The picture is taken at the press, before the click that moves the item. So an item's fate shows
// in the next picture that shows its cells again: still full, it stayed; empty, it went, and where
// it went is worked out from what was open at the press:
//
//   from the stash        -> the bag, likely (Ctrl+click moves an item to the bag)
//   from the bag, stash open on tab N         -> stash tab N, likely
//   from the bag, another window open (a vendor) -> sold, likely
//   from the bag, nothing else open           -> gone: dropped or destroyed
//
// Only what a picture shows is certain, and only as of that picture: "seen in stash tab 2 at
// 9:23 PM". Anything worked out from a move is "likely". When the next picture shows more cells
// emptied than the one item read, other items moved too (several clicks while Ctrl was held give
// one picture): those are counted as "moved, not read", never guessed at.
import { CELL } from './screen.mjs';

const full = (ch) => ch === CELL.item || ch === CELL.hovered;
const seen = (ch) => ch === CELL.item || ch === CELL.hovered || ch === CELL.empty;
const at = (rows, c) => rows?.[c.row]?.[c.col];

// Every picture that showed the grids, oldest first, as the frames this works on.
// `hovers` are the Ctrl-press records, `pictures` the arrow-key ones (each with its `grid`).
export function framesOf(hovers = [], pictures = []) {
  const out = [];
  for (const h of hovers) if (h.status === 'read' && h.at) out.push({ at: h.at, kind: 'press', left: h.left, tab: h.tab, stash: h.stash, bag: h.bag, hovered: h.hovered, key: h.copyKey || h.itemKey || null, file: h.file });
  for (const p of pictures) if (p.grid && p.at) out.push({ at: p.at, kind: 'tab', left: p.grid.left, tab: p.grid.tab, stash: p.grid.stash, bag: p.grid.bag, hovered: null, key: null, file: p.file });
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

// The rows of one place in a frame: the bag, or stash tab `tab` (only when that tab is the one open).
const rowsOf = (f, area, tab) => (area === 'bag' ? f.bag : f.left === 'stash' && f.tab === tab ? f.stash : null);

// Cells that were empty in `a` and hold an item in `b` (both seen), and the reverse.
function changes(a, b) {
  const filled = [];
  const emptied = [];
  if (!a || !b) return { filled, emptied };
  for (let r = 0; r < Math.min(a.length, b.length); r++) {
    for (let c = 0; c < Math.min(a[r].length, b[r].length); c++) {
      if (!seen(a[r][c]) || !seen(b[r][c])) continue;
      if (!full(a[r][c]) && full(b[r][c])) filled.push({ row: r, col: c });
      if (full(a[r][c]) && !full(b[r][c])) emptied.push({ row: r, col: c });
    }
  }
  return { filled, emptied };
}

// Groups of touching cells: about one item each (an item covers 1 to 8 touching cells, and two
// items side by side read as one group, so this is a lower count).
export function groups(cells) {
  const left = new Set(cells.map((c) => `${c.row},${c.col}`));
  let n = 0;
  for (const c of cells) {
    const k = `${c.row},${c.col}`;
    if (!left.has(k)) continue;
    n++;
    const stack = [c];
    left.delete(k);
    while (stack.length) {
      const { row, col } = stack.pop();
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nk = `${row + dr},${col + dc}`;
        if (left.has(nk)) { left.delete(nk); stack.push({ row: row + dr, col: col + dc }); }
      }
    }
  }
  return n;
}

const placeWords = (area, tab) => (area === 'bag' ? 'the bag' : `stash tab ${tab}`);

// Where the item read in frame `i` is now, from that frame and the ones after it.
// Returns { kind, tab, sure, label, at, since } where kind is tab, bag, worn, sold, gone, stash
// (tab not known) or moved (place not known).
export function fateOf(frames, i) {
  const f = frames[i];
  const h = f.hovered;
  if (!h) return null;
  if (h.area === 'worn') return { kind: 'worn', tab: null, sure: true, label: 'worn', at: f.at, how: 'seen' };
  const here = { kind: h.area === 'bag' ? 'bag' : 'tab', tab: h.area === 'stash' ? h.tab : null };
  const was = { ...here, sure: true, label: `in ${placeWords(h.area, h.tab)}`, at: f.at, how: 'seen' };
  // Every later clear look at its cells is read, and the newest decides: an item still there at the
  // next look may leave ten looks later without being read again (Ctrl held over several clicks).
  let lastFull = null; // the newest look that showed it there
  let before = f; // the look just before it was first seen gone
  let goneAt = null; // the first look of the run of looks that show its cells empty, up to the newest
  let wasEmpty = false;
  for (let j = i + 1; j < frames.length; j++) {
    const g = frames[j];
    const rows = rowsOf(g, h.area, h.tab);
    if (!rows) continue;
    const states = h.cells.map((c) => at(rows, c));
    if (states.some((s) => !seen(s))) continue; // hidden under a tooltip, or not clear: look further
    if (states.every(full)) { lastFull = g; goneAt = null; continue; }
    if (!states.every((s) => !full(s))) continue; // part full: another item may have taken part of its place
    if (!goneAt) { goneAt = g; before = lastFull || f; }
    wasEmpty = true;
  }
  if (goneAt) return { ...wentTo(before, goneAt, h), from: placeWords(h.area, h.tab), leftBy: goneAt.at };
  if (!lastFull) return was;
  // Its cells were seen empty and then full again with no new read there: the same item put back, or
  // another in its place.
  if (wasEmpty) return { ...was, sure: false, label: `in ${placeWords(h.area, h.tab)}, likely (its place was seen empty once since)`, stillAt: lastFull.at };
  return { ...was, stillAt: lastFull.at };
}

// Where an item that left its cells between frame f (the press) and g (the next look) went.
function wentTo(f, g, h) {
  if (h.area === 'stash') {
    const gain = changes(f.bag, g.bag).filled.length;
    if (gain) return { kind: 'bag', tab: null, sure: false, label: 'in the bag, likely', at: g.at, how: 'moved' };
    return { kind: 'moved', tab: null, sure: false, label: 'moved out of the stash; where to is not known', at: g.at, how: 'moved' };
  }
  // From the bag.
  if (f.left === 'stash') {
    const there = rowsOf(g, 'stash', f.tab);
    const before = f.stash;
    if (there && before && !changes(before, there).filled.length) return { kind: 'moved', tab: null, sure: false, label: `left the bag, but stash tab ${f.tab} shows no new item; where it went is not known`, at: g.at, how: 'moved' };
    return { kind: 'tab', tab: f.tab, sure: false, label: `in stash tab ${f.tab}, likely`, at: g.at, how: 'moved' };
  }
  if (f.left === 'other') return { kind: 'sold', tab: null, sure: false, label: 'sold, likely', at: g.at, how: 'moved' };
  return { kind: 'gone', tab: null, sure: false, label: 'gone: dropped or destroyed', at: g.at, how: 'moved' };
}

// Where every item seen in a picture is now, by item key: the fate from the newest frame that
// showed it.
export function placesByKey(frames) {
  const out = new Map();
  frames.forEach((f, i) => {
    if (!f.key || !f.hovered) return;
    out.set(f.key, fateOf(frames, i));
  });
  return out;
}

// How many of an item are in view, by item key. Two alike items (two uncut gems of one level, two
// stacks of one size) read the same, so they are one kept item read in two places. A place counts
// once, by the newest read of its cells, and only while its item is still seen there; a place read
// again as another item no longer counts for the first.
export function seenPlacesByKey(frames) {
  const cellId = (h, c) => `${h.area}|${h.area === 'stash' ? h.tab : ''}|${c.row},${c.col}`;
  const newest = new Map();
  frames.forEach((f, i) => {
    const h = f.hovered;
    if (!f.key || !h?.cells?.length || (h.area !== 'stash' && h.area !== 'bag')) return;
    for (const c of h.cells) newest.set(cellId(h, c), i);
  });
  const out = new Map();
  for (const i of [...new Set(newest.values())].sort((a, b) => a - b)) {
    const f = frames[i];
    if (!f.hovered.cells.every((c) => newest.get(cellId(f.hovered, c)) === i)) continue;
    const fate = fateOf(frames, i);
    if (!fate || fate.how !== 'seen') continue;
    out.set(f.key, [...(out.get(f.key) || []), { kind: fate.kind, tab: fate.tab, cells: f.hovered.cells, at: f.at }]);
  }
  return out;
}

// Items that moved but were never read: between two looks at the same place, the groups of cells
// that emptied or filled, less the cells of the item that was read at the first look.
export function unreadMoves(frames, since = null) {
  const out = [];
  // Read items worked out to have moved into a place: they are not "never read" arrivals there.
  const landed = frames.map((f, i) => (f.hovered ? fateOf(frames, i) : null)).filter((x) => x?.how === 'moved' && (x.kind === 'bag' || x.kind === 'tab'));
  for (const area of ['bag', 'stash']) {
    const byTab = new Map();
    for (const f of frames) {
      if (since && f.at < since) continue;
      const tab = area === 'stash' ? f.tab : null;
      const rows = rowsOf(f, area, tab);
      if (!rows) continue;
      const key = `${area}:${tab}`;
      const prev = byTab.get(key);
      byTab.set(key, f);
      if (!prev) continue;
      const { filled, emptied } = changes(rowsOf(prev, area, tab), rows);
      const mine = prev.hovered && prev.hovered.area === area && (area === 'bag' || prev.hovered.tab === tab) ? new Set(prev.hovered.cells.map((c) => `${c.row},${c.col}`)) : new Set();
      const leftCells = emptied.filter((c) => !mine.has(`${c.row},${c.col}`));
      const readIn = landed.filter((x) => (area === 'bag' ? x.kind === 'bag' : x.kind === 'tab' && x.tab === tab) && x.leftBy > prev.at && x.leftBy <= f.at).length;
      const n = groups(leftCells);
      const m = Math.max(0, groups(filled) - readIn);
      if (n || m) out.push({ place: placeWords(area, tab), area, tab, from: prev.at, to: f.at, left: n, arrived: m });
    }
  }
  return out.sort((a, b) => (a.to < b.to ? 1 : -1));
}

// The newest grid of each stash tab and of the bag: how many cells hold an item, are empty, or
// were not seen, from the picture's own pixels.
export function newestGrids(frames) {
  const tabs = new Map();
  let bag = null;
  for (const f of frames) {
    if (f.left === 'stash' && f.stash && Number.isInteger(f.tab)) tabs.set(f.tab, { at: f.at, ...count(f.stash) });
    if (f.bag) bag = { at: f.at, ...count(f.bag) };
  }
  return { tabs: [...tabs.entries()].map(([tab, c]) => ({ tab, ...c })).sort((a, b) => a.tab - b.tab), bag };
}

function count(rows) {
  let filled = 0;
  let empty = 0;
  let unseen = 0;
  for (const line of rows) for (const ch of line) { if (full(ch)) filled++; else if (ch === CELL.empty) empty++; else unseen++; }
  return { filled, empty, unseen, cells: filled + empty + unseen };
}
