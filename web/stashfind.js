// Finding things in the stash: the search across every tab and the report of one item type. These
// are the rules only, with no page in them, so the tests run them as the page does. Nothing the player
// types leaves the page: the search reads the items the page already holds.

// What the player typed, as the words to find: small letters, split at spaces, a phrase in quotes kept whole.
export function words(q) {
  const out = [];
  for (const m of String(q || '').toLowerCase().matchAll(/"([^"]*)"?|(\S+)/g)) {
    const w = (m[1] ?? m[2]).trim().replace(/\s+/g, ' ');
    if (w) out.push(w);
  }
  return out;
}

const text = (s) => String(s || '').toLowerCase();
// Where a word is found in a text: only where a word begins, so "res" finds "Resistance" and not
// "Presence". Both are in small letters already. Every place it begins, in order.
const LETTER = /[a-z0-9]/;
export function placesOf(low, term) {
  const out = [];
  for (let at = low.indexOf(term); at >= 0; at = low.indexOf(term, at + 1)) if (at === 0 || !LETTER.test(low[at - 1]) || !LETTER.test(term[0])) out.push(at);
  return out;
}
const has = (low, term) => placesOf(low, term).length > 0;
const GROUPS = ['Weapons', 'Armour and off-hand', 'Jewellery', 'Flasks and charms', 'Gems', 'Currency and augments'];

// Every item the player holds (not what the player wears), with what a search reads of it and where it lies.
// `placeOf(entry)` gives { areaId, text } for the entry's place, from the tabs the page draws.
export function indexItems(entries, placeOf) {
  return (entries || []).filter((e) => !e.worn).map((e) => {
    const lines = e.lines || [];
    return {
      key: e.key, name: e.name || '', base: e.base || '', type: e.type || 'Other', group: e.group || 'Other', rarity: e.rarity || '',
      lines, level: e.requirements?.level ?? null, place: placeOf(e), entry: e, n: 1,
      hay: { name: text(e.name), base: text(e.base), type: text(e.type || 'Other'), rarity: text(e.rarity), lines: lines.map(text) },
    };
  });
}

const title = (item) => text(item.name || item.base);
const byLevel = (a, b) => (a.item.level ?? 0) - (b.item.level ?? 0) || title(a.item).localeCompare(title(b.item));

// The items that hold every word (where a word begins), each wherever it is found, narrowed to one type when one is
// chosen. With words: an item found by its name or base comes before one found only by a line, in
// the order the items were given. With a type alone: by the level it can be worn at, then by name.
// `lines` are the modifier lines that made the item match: one for each word its name, base, type
// and rarity did not hold, so every word the player typed is seen marked on the item. `line` is the first.
export function find(items, { q = '', type = null } = {}) {
  const terms = words(q);
  if (!terms.length && !type) return { terms, type, found: [] };
  const found = [];
  for (const item of items) {
    if (type && item.type !== type) continue;
    const h = item.hay;
    const lines = [];
    // What else made it match, where no line did: its type, its rarity. The page shows it, so a
    // found item never sits in the list with nothing to say why.
    const shows = [];
    let named = true;
    const ok = terms.every((t) => {
      if (has(h.name, t) || has(h.base, t)) return true;
      named = false;
      const at = h.lines.findIndex((l) => has(l, t));
      if (at >= 0) { if (!lines.includes(item.lines[at])) lines.push(item.lines[at]); return true; }
      const by = has(h.type, t) ? 'type' : has(h.rarity, t) ? 'rarity' : null;
      if (!by) return false;
      if (!shows.includes(by)) shows.push(by);
      return true;
    });
    if (ok) found.push({ item, line: lines[0] ?? null, lines, shows, named: terms.length ? named : false });
  }
  if (terms.length) found.sort((a, b) => Number(b.named) - Number(a.named));
  else found.sort(byLevel);
  return { terms, type, found };
}

// A text cut into the parts that hold a found word and the parts that do not: [[part, found]].
// The text is handed back as it is; the page escapes it.
export function split(str, terms) {
  const s = String(str ?? '');
  const low = s.toLowerCase();
  const hit = new Array(s.length).fill(false);
  for (const t of terms || []) {
    if (!t) continue;
    for (const at of placesOf(low, t)) for (let i = at; i < at + t.length; i++) hit[i] = true;
  }
  const out = [];
  for (let i = 0; i < s.length; i++) {
    if (out.length && out[out.length - 1][1] === hit[i]) out[out.length - 1][0] += s[i];
    else out.push([s[i], hit[i]]);
  }
  return out.length ? out : [[s, false]];
}

// What one tab holds, by name: each type where its first item lies in the picture, its items in the
// order the picture reads (along each row, top row first; then what has no known spot).
// `entryOf` gives the list's entry for a key; a key the list no longer holds is left out.
export function insideOf(area, entryOf) {
  const count = new Map();
  const order = [];
  const add = (key, n = 1) => { if (!key) return; if (!count.has(key)) order.push(key); count.set(key, (count.get(key) || 0) + n); };
  for (const i of [...(area.items || [])].sort((a, b) => a.row - b.row || a.col - b.col)) add(i.key);
  for (const k of area.loose || []) add(k);
  const groups = new Map();
  for (const key of order) {
    const e = entryOf(key);
    if (!e) continue;
    const type = e.type || 'Other';
    if (!groups.has(type)) groups.set(type, { type, n: 0, items: [] });
    const g = groups.get(type);
    g.items.push({ key, n: count.get(key) });
    g.n += count.get(key);
  }
  return [...groups.values()];
}

// The types the player holds something of, each with its count, in groups: the game's own kinds of gear
// first, what the data cannot name ("Other") last.
export function typesOf(items) {
  const groups = new Map();
  for (const it of items) {
    if (!groups.has(it.group)) groups.set(it.group, new Map());
    const g = groups.get(it.group);
    g.set(it.type, (g.get(it.type) || 0) + (it.n || 1));
  }
  const rank = (g) => (GROUPS.includes(g) ? GROUPS.indexOf(g) : g === 'Other' ? GROUPS.length + 1 : GROUPS.length);
  return [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
    .map(([group, types]) => ({ group, types: [...types.entries()].map(([type, count]) => ({ type, count })).sort((a, b) => a.type.localeCompare(b.type)) }));
}

// A modifier line as the stat it is, with its numbers taken out, and the number it carries (the
// mean, where a line has two: "Adds 3 to 9").
const statOf = (line) => {
  const nums = [...String(line).matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  if (!nums.length) return null;
  return { key: statKey(line), value: nums.reduce((a, b) => a + b, 0) / nums.length };
};
// A stat's name is the game's own line with a # where each number goes: "+# to maximum Mana",
// "Adds # to # Cold Damage". (A line with its numbers simply taken out read as "Gain % of Damage as Extra".)
const statLabel = (line) => String(line).replace(/\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)|\d+(?:\.\d+)?/g, '#').replace(/\s+/g, ' ').trim();
// The same line as the key two items share when they carry the same stat.
export const statKey = (line) => statLabel(line).toLowerCase();

// The stats two or more of these items carry, most common first: each can put the list in order.
// One stat is only ever compared with itself; nothing is added up into a score.
export function statsOf(found, most = 8) {
  const seen = new Map();
  for (const f of found) {
    const mine = new Set();
    for (const line of f.item.lines) {
      const s = statOf(line);
      if (!s || mine.has(s.key)) continue;
      mine.add(s.key);
      if (!seen.has(s.key)) seen.set(s.key, { key: s.key, label: statLabel(line), count: 0 });
      seen.get(s.key).count++;
    }
  }
  return [...seen.values()].filter((s) => s.count >= 2).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, most);
}

// The found items in another order: 'level' (then name), 'name', or 'stat:<key>' (most first, the
// items without that stat last). Each is handed back with the stat's `value` where it has one.
export function ordered(found, by = 'level') {
  if (by === 'name') return [...found].sort((a, b) => title(a.item).localeCompare(title(b.item)));
  if (!String(by).startsWith('stat:')) return [...found].sort(byLevel);
  const key = by.slice(5);
  const valued = found.map((f) => ({ ...f, value: f.item.lines.map(statOf).find((s) => s?.key === key)?.value ?? null }));
  return valued.sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity) || byLevel(a, b));
}

// The same search as a string for the game's own Highlight Items box, written only with the signs
// the guide's own search string uses (`operators`, from the companion): each word a quoted term,
// the type as the game's "Item Class" line ends. Null when there is nothing to search for;
// { why } when the game's box cannot be given it. `tried` is what the companion knows of strings
// tried in the game (the signs the working ones used, and how many terms together): the string is
// marked tried only when it has no sign outside those and no more terms than a working string had.
export function gameSearch({ terms = [], cls = null, type = null }, operators, tried = null) {
  if (!terms.length && !cls && !type) return null;
  if (!operators?.length) return { why: 'No guide is in use, so no search syntax for the game is known.' };
  const ops = new Set(operators);
  if (!ops.has('"')) return { why: 'The guide\'s search string uses no quoted terms, so the game\'s box cannot be given this.' };
  if (type && !cls) return { why: `The game's box cannot pick out ${type} by a word.` };
  const out = cls ? [`"s: ${cls}"`] : [];
  const seen = new Set(tried?.ops || []);
  let known = !!tried;
  for (const t of terms) {
    let term = '';
    for (const c of t) {
      if (c === '"') return { why: `The game's box cannot be given "${t}": it holds a quote mark.` };
      if ('.*+?^$()[]{}|\\!'.includes(c)) {
        if (!ops.has(`\\${c}`)) return { why: `The game's box cannot be given "${t}": it reads "${c}" as a sign of its own.` };
        term += `\\${c}`;
        if (!seen.has(`\\${c}`)) known = false;
      } else term += c;
    }
    out.push(`"${term}"`);
  }
  return { text: out.join(' '), tried: known && out.length <= (tried?.terms || 1) };
}
