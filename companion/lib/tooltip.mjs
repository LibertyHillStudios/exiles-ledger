// Turns the lines read from an item tooltip picture into the same item a Ctrl+C copy gives, and
// checks every line against the game's own wording before it is trusted.
//
// The wording comes from the data that ships with Path of Building (tools/build-wording.mjs builds
// companion/data/wording.json): every modifier's text with the range each number can take, every
// item base and every unique's base. A modifier line read from a picture is kept only when its
// wording matches one of these and each number lies inside the range the game rolls for it.
// Anything else is kept apart as "not sure" and never enters the item that is judged, so a misread
// number is never shown as fact.
//
// The tooltip draws its text in small capitals, so the reader cannot tell capitals apart; the
// game's own wording gives each line its proper case.
import { parseReadText } from './itemtext.mjs';

// A number as the game writes it in a modifier: "(a-b)" for a range a tier can roll (either end
// may be negative), or a plain number. Signs stay in the wording ("+#", "-#"), not in the number.
const TOKEN = /\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)|(\d+(?:\.\d+)?)/g;
const NUMBER = /\d+(?:\.\d+)?/g;

// A line's wording with each number (or each "(a-b)" range) replaced by #, the lowercase key it is
// matched by, and each number's lowest and highest value.
export function templateOf(line) {
  // Path of Building marks game terms as [Term] or [Term|Shown words]: the shown words are the text.
  const s = String(line).replace(/\[([^|\]]+)\|([^\]]+)\]/g, '$2').replace(/\[([^\]]+)\]/g, '$1').trim();
  const ranges = [];
  const template = s.replace(TOKEN, (_, a, b, n) => {
    if (n !== undefined) { ranges.push([Number(n), Number(n)]); return '#'; }
    const [lo, hi] = [Number(a), Number(b)];
    if (lo < 0 && hi < 0) { ranges.push([Math.min(-lo, -hi), Math.max(-lo, -hi)]); return '-#'; }
    ranges.push([Math.min(lo, hi), Math.max(lo, hi)]);
    return '#';
  }).replace(/\s+/g, ' ').trim();
  if (!template) return null;
  return { key: keyOf(template), template, ranges };
}

const keyOf = (template) => template.toLowerCase().replace(/[^a-z#%+]+/g, ' ').trim();

// The wording file, indexed for matching: by exact key, and by length for the near matches.
// `stackables` is companion/data/stackables.json's items: the items told by their name alone.
export function indexWording(w, stackables = {}) {
  const mods = new Map();
  for (const m of w.mods || []) mods.set(keyOf(m.text), m);
  const byLength = new Map();
  for (const [k, m] of mods) { const n = k.length; if (!byLength.has(n)) byLength.set(n, []); byLength.get(n).push([k, m]); }
  const bases = new Map(Object.entries(w.bases || {}).map(([name, b]) => [name.toLowerCase(), { name, ...b }]));
  const uniques = new Map(Object.entries(w.uniques || {}).map(([name, base]) => [name.toLowerCase(), { name, base }]));
  const names = new Map(Object.entries(stackables).map(([name, v]) => [nameKey(name), { name, ...v }]));
  // Each wording's tiers (level, number ranges, the base tags it rolls on), for altgear.mjs.
  const tiers = new Map(Object.entries(w.tiers || {}));
  return { mods, byLength, bases, uniques, stackables: names, tiers, version: w.version || null };
}

// A name as it is matched: its letters only, so a misread apostrophe or ornament does not count.
const nameKey = (s) => String(s).toLowerCase().replace(/[^a-z ]+/g, '').replace(/\s+/g, ' ').trim();

// What the reader most often mistakes in a number: the letter O for 0, I or l for 1.
function variants(text) {
  const out = [text];
  const fixed = text.replace(/(^|[\s(+\-])[Oo](?=[\s%)]|$)/g, '$10').replace(/(\d)[Oo]|[Oo](\d)/g, (m, a, b) => (a ? `${a}0` : `0${b}`)).replace(/(\d)[Il|]|[Il|](\d)/g, (m, a, b) => (a ? `${a}1` : `1${b}`));
  if (fixed !== text) out.push(fixed);
  return out;
}

function distance(a, b, most) {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      low = Math.min(low, cur[j]);
    }
    if (low > most) return most + 1;
    prev = cur;
  }
  return prev[b.length];
}

// The wording a read line has, allowing for a few misread letters (never a misread number: the
// numbers are compared apart, and # must stand where the game's wording has a number). A near
// match counts only when it is the one clear nearest wording.
function nearWording(key, index) {
  const most = Math.max(1, Math.min(4, Math.floor(key.length / 12)));
  let best = null;
  let second = Infinity;
  for (let n = key.length - most; n <= key.length + most; n++) {
    for (const [k, m] of index.byLength.get(n) || []) {
      if (k.split('#').length !== key.split('#').length) continue;
      const d = distance(key, k, most);
      if (d > most) continue;
      if (!best || d < best.d) { second = best ? best.d : second; best = { d, known: m }; } else if (d < second) second = d;
    }
  }
  return best && second > best.d ? best.known : null;
}

// Whether a line is at least roughly in the game's wording (a quarter of its letters may differ).
function nearAny(text, index) {
  const t = templateOf(variants(String(text)).pop());
  if (!t) return false;
  if (index.mods.has(t.key)) return true;
  const most = Math.max(2, Math.floor(t.key.length / 4));
  for (let n = t.key.length - most; n <= t.key.length + most; n++) for (const [k] of index.byLength.get(n) || []) if (distance(t.key, k, most) <= most) return true;
  return false;
}

// One line checked against the game's wording. Returns { ok, text } with the line in the game's own
// case when it matches and every number is in range, else { ok: false, why }. Exact wordings are
// tried first (with the reader's usual digit mistakes put right); a near wording only where no
// letter touches a number, so a misread digit can never be dropped as a misread letter.
export function checkLine(text, index) {
  let why = 'Its wording is not one the game uses for a modifier.';
  const tries = variants(String(text).trim()).map((v) => ({ v, t: templateOf(v) })).filter((x) => x.t);
  const found = [
    ...tries.map(({ v, t }) => ({ v, known: index.mods.get(t.key), near: false })),
    ...tries.filter(({ v }) => !/\d[a-z]|[a-z]\d/i.test(v)).map(({ v, t }) => ({ v, known: nearWording(t.key, index), near: true })),
  ].filter((x) => x.known);
  for (const { v, known, near } of found) {
    const values = [];
    for (const m of v.matchAll(NUMBER)) values.push(Number(m[0]));
    if (values.length !== known.ranges.length) { why = 'It has a different count of numbers than the game\'s wording.'; continue; }
    const bad = values.findIndex((n, i) => n < known.ranges[i][0] || n > known.ranges[i][1]);
    if (bad >= 0) { why = `Its number ${values[bad]} is outside what the game rolls for it (${known.ranges[bad][0]} to ${known.ranges[bad][1]}).`; continue; }
    let k = 0;
    return { ok: true, text: known.text.replace(/#/g, () => String(values[k++])), template: known.text, near };
  }
  return { ok: false, why };
}

// The game's case for a plain phrase read in small capitals: each word's first letter large, as
// the tooltip's small capitals show it, and the small words the game leaves small.
const SMALL = new Set(['of', 'to', 'the', 'and', 'or', 'in', 'on', 'at', 'by', 'a', 'an', 'for', 'with', 'from', 'per', 'while', 'when', 'you', 'is', 'be', 'has', 'have', 'use']);
const titled = (s) => s.toLowerCase().replace(/\b[a-z]+/g, (w, i) => (i > 0 && SMALL.has(w) ? w : w[0].toUpperCase() + w.slice(1)));

// The Item Class a copy names, from Path of Building's base type.
export function itemClassOf(base) {
  if (!base?.type) return null;
  const t = base.type;
  if (t === 'Flask') return base.subType ? `${base.subType} Flasks` : 'Flasks';
  // The game's data calls a quarterstaff a staff of the "Warstaff" kind; a copy says Quarterstaves.
  if (t === 'Staff' && base.subType === 'Warstaff') return 'Quarterstaves';
  const special = { Staff: 'Staves', 'Body Armour': 'Body Armours', TrapTool: 'Traps', 'One Hand Axe': 'One Hand Axes', 'Two Hand Axe': 'Two Hand Axes', 'One Hand Mace': 'One Hand Maces', 'Two Hand Mace': 'Two Hand Maces', 'One Hand Sword': 'One Hand Swords', 'Two Hand Sword': 'Two Hand Swords', Gloves: 'Gloves', Boots: 'Boots', Focus: 'Foci' };
  return special[t] || `${t}s`;
}

// The base an item's names point to: the last header line for a rare or unique, else the longest
// known base inside the one name a normal or magic item shows.
export function baseOf(header, rarity, index) {
  const lines = header.map((h) => h.trim()).filter(Boolean);
  if (!lines.length) return null;
  const exact = index.bases.get(lines[lines.length - 1].toLowerCase());
  if (exact) return exact;
  const u = index.uniques.get(lines[0].toLowerCase());
  if (u) return index.bases.get(u.base.toLowerCase()) || null;
  const name = ` ${lines.join(' ').toLowerCase()} `;
  let best = null;
  for (const [k, b] of index.bases) if (name.includes(` ${k} `) && (!best || k.length > best.name.length)) best = b;
  return best;
}

// The rarity: a rare or unique shows two names (its own, then its base), a normal item only its
// base, a magic item its base inside a longer name. The title's colour decides where it is clear
// (an unidentified magic item shows only its base, in blue).
function rarityFrom(read, base, index) {
  const lines = read.header.map((h) => h.trim()).filter(Boolean);
  if (lines.length >= 2) return index.uniques.has(lines[0].toLowerCase()) || read.rarity === 'Unique' ? 'Unique' : 'Rare';
  if (read.rarity === 'Magic' || read.rarity === 'Normal') return read.rarity;
  return lines[0].toLowerCase() === base.name.toLowerCase() ? 'Normal' : 'Magic';
}

const property = (l) => /^[A-Za-z][A-Za-z '()%-]+:\s*\S/.test(l);
// Property names the game shows as "Name: value". A value read with a high confidence is kept.
const LABELS = new Set(['quality', 'armour', 'evasion rating', 'energy shield', 'physical damage', 'elemental damage', 'fire damage', 'cold damage', 'lightning damage', 'chaos damage', 'critical hit chance', 'attacks per second', 'reload time', 'spirit', 'block chance', 'charm slots', 'stack size', 'level', 'item level', 'limited to', 'radius', 'ward']);
// A label read with a letter or two wrong ("Reoquires", "Physical Damacge") is the one label it is
// nearest, when that one is clear. Returns the label in lower case, or null.
function labelOf(name) {
  const n = name.toLowerCase().replace(/[^a-z ]/g, '').trim();
  let best = null;
  let second = Infinity;
  for (const k of [...LABELS, 'requires']) {
    const d = distance(n, k, 2);
    if (d > 2) continue;
    if (!best || d < best.d) { second = best ? best.d : second; best = { d, k }; } else if (d < second) second = d;
  }
  return best && second > best.d ? best.k : null;
}
const looksLikeRequirement = (l) => /^requirements?:?$/i.test(l) || labelOf(l.split(/[:\s]/)[0]) === 'requires';

// A charm's or flask's property line, checked against its base's own numbers. Returns the line in
// the game's case and whether it checked, or null when it is not one of these.
function charmOrFlaskLine(l, base, rarity) {
  const c = base.charm;
  const f = base.flask;
  const fixed = variants(l).pop();
  let m;
  const plain = rarity === 'Normal';
  if (c && (m = /^lasts ([\d.]+) seconds?$/i.exec(fixed))) return { text: `Lasts ${m[1]} Seconds`, ok: Number(m[1]) === c.duration || (!plain && Number(m[1]) > 0), checked: Number(m[1]) === c.duration };
  if ((c || f) && (m = /^consumes (\d+) of (\d+) charges on use$/i.exec(fixed))) {
    const b = c || f;
    const same = Number(m[1]) === b.chargesUsed && Number(m[2]) === b.chargesMax;
    return { text: `Consumes ${m[1]} of ${m[2]} Charges on use`, ok: same, checked: same };
  }
  if ((c || f) && (m = /^currently has (\d+) charges?$/i.exec(fixed))) {
    const n = Number(m[1]);
    const ok = n >= 0 && n <= (c || f).chargesMax;
    return { text: `Currently has ${n} Charge${n === 1 ? '' : 's'}`, ok, checked: ok };
  }
  if (f && (m = /^recovers (\d+) (life|mana) over ([\d.]+) seconds$/i.exec(fixed))) {
    const kind = m[2].toLowerCase();
    const same = Number(m[1]) === f[kind] && Number(m[3]) === f.duration;
    return { text: `Recovers ${m[1]} ${titled(kind)} over ${Number(m[3]).toFixed(2)} Seconds`, ok: same || (!plain && Number(m[1]) > 0), checked: same };
  }
  if (c && c.buff.some((b) => b.toLowerCase() === l.toLowerCase())) return { text: c.buff.find((b) => b.toLowerCase() === l.toLowerCase()), ok: true, checked: true };
  return null;
}

// ---- items told by their name alone ------------------------------------------------------------
// An uncut gem, a currency item, an essence, a rune or a soul core has no base and no modifiers of
// its own: its name says all of it. The name is trusted only when it is the game's (an uncut gem by
// its pattern, the rest by companion/data/stackables.json), and nothing else of the tooltip's text
// is kept but the count.
const UNCUT = /uncut (skill|support|spirit) gem\b[\s(]*level[\s:]*([0-9OoIl|]{1,2})\s*\)?/i;
const STACK = /^stack size:?\s*([\d,]+)\s*\/\s*([\d,]+)$/i;

// The known name a read title is: itself, or the one clear nearest with a letter or two misread.
function stackableOf(title, index) {
  const key = nameKey(title);
  if (!key || !index.stackables?.size) return null;
  const exact = index.stackables.get(key);
  if (exact) return exact;
  const most = key.length >= 16 ? 2 : key.length >= 8 ? 1 : 0;
  if (!most) return null;
  let best = null;
  let second = Infinity;
  for (const [k, v] of index.stackables) {
    const d = distance(key, k, most);
    if (d > most) continue;
    if (!best || d < best.d) { second = best ? best.d : second; best = { d, v }; } else if (d < second) second = d;
  }
  return best && second > best.d ? best.v : null;
}

// The item when its title names one of these, or null when it does not (so it is then turned away
// as "not an item base"). `read.title` is the header as read, before stray letters were dropped;
// `read.titleNumberConf` the reader's confidence in a number on it.
function simpleItem(read, index) {
  const title = String(read.title ?? read.header.join(' ')).replace(/\s+/g, ' ').trim();
  const built = (itemClass, name, lines, extra = {}) => {
    const stack = lines.filter((l) => l.kind === 'property' && l.sure).map((l) => l.text);
    const text = [[`Item Class: ${itemClass}`, 'Rarity: Currency', name], stack].filter((b) => b.length).map((b) => b.join('\n')).join('\n--------\n');
    const count = lines.filter((l) => !l.sure).length;
    return { text, parsed: parseReadText(text), lines, notSure: count, base: name, rarity: 'Currency', sure: count === 0, simple: true, ...extra };
  };
  const gem = UNCUT.exec(title);
  if (gem) {
    const kind = gem[1][0].toUpperCase() + gem[1].slice(1).toLowerCase();
    const level = Number(gem[2].replace(/[Oo]/g, '0').replace(/[Il|]/g, '1'));
    const conf = read.titleNumberConf ?? null;
    if (!(level >= 1 && level <= 20) || (conf !== null && conf < 60)) return { text: null, parsed: null, lines: [], notSure: 1, base: null, sure: false, why: `It is an Uncut ${kind} Gem, but its level could not be read clearly.` };
    return built(`Uncut ${kind} Gems`, `Uncut ${kind} Gem (Level ${level})`, []);
  }
  if (/^uncut (skill|support|spirit) gem$/i.test(nameKey(title))) return { text: null, parsed: null, lines: [], notSure: 1, base: null, sure: false, why: 'It is an uncut gem, but its level was not in the picture.' };
  const known = stackableOf(read.header.join(' '), index) || stackableOf(title, index);
  if (!known) return null;
  const lines = [];
  for (const section of read.sections) {
    for (const { text, numberConf = null, by = null } of section) {
      const m = STACK.exec(variants(String(text).replace(/\s+/g, ' ').trim()).pop());
      if (!m) continue;
      const [have, max] = [Number(m[1].replace(/,/g, '')), Number(m[2].replace(/,/g, ''))];
      // The largest stack is the game's own number for this item: a count read beside it was read
      // from the right line. Where that number is not known, the reader's confidence decides; the
      // model gives none, and its two numbers are kept as it read them.
      const ok = have >= 1 && have <= max && (known.stack ? max === known.stack : by === 'model' ? numberConf === null : numberConf !== null && numberConf >= 60);
      if (ok) lines.push({ text: `Stack Size: ${have}/${max}`, kind: 'property', sure: true, checked: Boolean(known.stack) });
      else lines.push({ text: 'Stack Size', kind: 'property', sure: false, why: 'How many are in the stack could not be read clearly.' });
    }
  }
  return built(known.class, known.name, lines.slice(0, 1), { kind: known.kind, does: known.does || [] });
}

const UNREAD = 'a line that could not be read';

// A gear tooltip the picture caught before the game had opened it: the name is there and what
// must be under it is not. Such a read is not an item (its modifiers are not known).
function cutShort(base, rarity, names, lines) {
  if (lines.some((l) => l.kind === 'flag' && /unidentified/i.test(l.text))) return false;
  // A line that could not be read at all is as likely the tooltip's edge, mid-opening, as a modifier.
  const modifiers = lines.filter((l) => ['implicit', 'explicit', 'modifier'].includes(l.kind) && l.text !== UNREAD).length;
  if (!lines.length) return true;
  // A rare, a unique, and a magic item that shows more than its base's name all have modifiers.
  if ((rarity === 'Rare' || rarity === 'Unique' || (rarity === 'Magic' && names[0].toLowerCase() !== base.name.toLowerCase())) && !modifiers) return true;
  return base.implicit.length > 0 && !modifiers;
}

// ---- a number only the model read -----------------------------------------------------------------
// The text reader gives every number a confidence; the model gives none. A property only the model
// read is kept when the number is possible for the item, and stays "not sure" otherwise:
// - armour, evasion, energy shield, physical damage and spirit: no lower than the base's own number
//   with the item's own modifier lines, and no higher than that with 20% quality (this reader's own
//   limit: an item with more quality than that keeps the line as not sure);
// - attacks per second, critical hit chance, block chance and elemental damage, which quality leaves
//   alone: the base's number changed by the item's own lines;
// - reload time: the base's own; quality 1 to 20; item level 1 to 100.
// The base's numbers are Path of Building's (companion/data/wording.json).
const MODEL_ONLY = 'Only the model read its number, and it does not fit the item\'s base and lines.';
const DEFENCE = { armour: ['Armour', 'Armour', 'Armour'], 'evasion rating': ['Evasion', 'Evasion Rating', 'Evasion'], 'energy shield': ['EnergyShield', 'maximum Energy Shield', 'Energy Shield'] };
const DEFENCE_WORDS = new Set(['Armour', 'Evasion', 'Evasion Rating', 'Energy Shield']);
export function possible(label, value, base, modifiers = []) {
  const nums = (String(value).match(/\d+(?:\.\d+)?/g) || []).map(Number);
  const flat = (name) => modifiers.reduce((sum, m) => { const x = new RegExp(`^\\+(\\d+) to ${name}$`).exec(m); return sum + (x ? Number(x[1]) : 0); }, 0);
  const increased = (test) => modifiers.reduce((sum, m) => { const x = /^(\d+)% increased (.+)$/.exec(m); return sum + (x && test(x[2]) ? Number(x[1]) : 0); }, 0);
  const adds = (what) => modifiers.map((m) => new RegExp(`^Adds (\\d+) to (\\d+) ${what} Damage$`).exec(m)).filter(Boolean).reduce((sum, x) => [sum[0] + Number(x[1]), sum[1] + Number(x[2])], [0, 0]);
  // From the number with no quality to the number with 20%, a point either side for rounding.
  const withQuality = (n, least) => n >= Math.floor(least) - 1 && n <= Math.ceil(least * 1.2) + 1;
  const near = (n, want, by) => Math.abs(n - want) <= by;
  const w = base.weapon || {};
  if (DEFENCE[label]) {
    const [key, flatName, word] = DEFENCE[label];
    const own = base.armour?.[key];
    if (!own || nums.length !== 1) return false;
    const local = increased((rest) => { const parts = rest.split(/, | and /); return parts.every((p) => DEFENCE_WORDS.has(p)) && parts.some((p) => p.startsWith(word)); });
    return nums[0] >= own && withQuality(nums[0], (own + flat(flatName)) * (1 + local / 100));
  }
  if (label === 'physical damage') {
    if (!w.PhysicalMax || nums.length !== 2 || nums[0] > nums[1]) return false;
    const [a, b] = adds('Physical');
    const local = 1 + increased((rest) => rest === 'Physical Damage') / 100;
    return nums[0] >= w.PhysicalMin && withQuality(nums[0], (w.PhysicalMin + a) * local) && withQuality(nums[1], (w.PhysicalMax + b) * local);
  }
  const element = /^(fire|cold|lightning|chaos) damage$/.exec(label)?.[1];
  if (element) {
    const name = element[0].toUpperCase() + element.slice(1);
    const [a, b] = adds(name);
    const [lo, hi] = [(w[`${name}Min`] || 0) + a, (w[`${name}Max`] || 0) + b];
    return nums.length === 2 && hi > 0 && nums[0] === lo && nums[1] === hi;
  }
  if (label === 'attacks per second') return Boolean(w.AttackRateBase) && nums.length === 1 && near(nums[0], w.AttackRateBase * (1 + increased((rest) => rest === 'Attack Speed') / 100), 0.011);
  if (label === 'critical hit chance') {
    const more = modifiers.reduce((sum, m) => { const x = /^\+(\d+(?:\.\d+)?)% to Critical Hit Chance$/.exec(m); return sum + (x ? Number(x[1]) : 0); }, 0);
    return Boolean(w.CritChanceBase) && nums.length === 1 && near(nums[0], w.CritChanceBase + more, 0.006);
  }
  if (label === 'reload time') return Boolean(w.ReloadTimeBase) && nums.length === 1 && near(nums[0], w.ReloadTimeBase, 0.006);
  if (label === 'block chance') return Boolean(base.armour?.BlockChance) && nums.length === 1 && near(nums[0], base.armour.BlockChance * (1 + increased((rest) => rest === 'Block chance') / 100), 1);
  if (label === 'spirit') return Boolean(base.spirit) && nums.length === 1 && nums[0] >= base.spirit && withQuality(nums[0], (base.spirit + flat('Spirit')) * (1 + increased((rest) => rest === 'Spirit') / 100));
  if (label === 'quality') return nums.length === 1 && Number.isInteger(nums[0]) && nums[0] >= 1 && nums[0] <= 20;
  if (label === 'item level') return nums.length === 1 && Number.isInteger(nums[0]) && nums[0] >= 1 && nums[0] <= 100;
  return false;
}

// Two readers that read the same line with the same numbers confirm each other. `first` is the text
// reader's read and `second` the model's read of the same tooltip: a line of the first whose number
// was read with low confidence becomes as sure as one read clearly when the second has the same
// line (a few letters may differ, never a digit).
export function confirmNumbers(first, second) {
  const shape = (t) => ({ letters: String(t).toLowerCase().replace(/[^a-z]+/g, ''), digits: (String(t).match(/\d+(?:\.\d+)?/g) || []).join(' ') });
  const others = (second?.sections || []).flat().map((l) => shape(l.text)).filter((x) => x.digits);
  const agreed = (text) => { const a = shape(variants(String(text)).pop()); return Boolean(a.digits) && others.some((b) => b.digits === a.digits && distance(a.letters, b.letters, 3) <= 3); };
  return { ...first, sections: first.sections.map((sec) => sec.map((l) => (l.numberConf !== null && l.numberConf !== undefined && l.numberConf < 80 && agreed(l.text) ? { ...l, numberConf: 100, confirmed: true } : l))) };
}

// The item from what was read. `read` is { rarity, header: [lines], sections: [[{ text, colour,
// numberConf }]] } where colour is what the line was drawn in ('blue' for modifiers, 'white',
// 'grey', 'red', 'gold') and numberConf the reader's lowest confidence in a number on it (0 to 100,
// or null when it gave none). A line the model read carries by: 'model'.
// Returns { text, parsed, lines, notSure, base, sure }; base is null when no known base is named.
export function itemFromRead(read, index) {
  const base = baseOf(read.header, read.rarity, index);
  if (!base) return simpleItem(read, index) || { text: null, parsed: null, lines: [], notSure: read.header.length, base: null, sure: false, why: 'The name is not an item the game has.' };
  const rarity = rarityFrom(read, base, index);
  const headerLines = read.header.map((h) => h.trim()).filter(Boolean);
  const names = rarity === 'Rare' || rarity === 'Unique'
    ? [titled(headerLines[0]), base.name]
    : [headerLines.length ? fixCase(headerLines.join(' '), base.name) : base.name];
  const reqs = [];
  const lines = [];
  const implicitKeys = new Set(base.implicit.map((l) => templateOf(l)?.key).filter(Boolean));
  // A line kept as not sure keeps its words only when they are near the game's own wording (or a
  // property or requirement): anything else read through the tooltip is never written down.
  const notSure = (text, kind, why) => lines.push({ text: kind === 'modifier' && !nearAny(text, index) ? UNREAD : text, kind, sure: false, why });
  let first = true;
  for (const section of read.sections) {
    for (const { text, colour, numberConf = null, by = null } of section) {
      // A skill the item grants is drawn with the skill's small picture before it, which reads as a
      // stray letter or two.
      const l = String(text).replace(/\s+/g, ' ').trim().replace(/^.{0,4}?(?=grants skill:)/i, '');
      if (!l) continue;
      // The kind under the name ("Charm", "Jewel", "Body Armour") is not part of a copy.
      if (first && !/\d/.test(l) && l.toLowerCase().replace(/s$/, '') === String(base.type || '').toLowerCase().replace(/s$/, '')) { first = false; continue; }
      first = false;
      if (/^(corrupted|unidentified|mirrored)$/i.test(l)) { lines.push({ text: titled(l), kind: 'flag', sure: true }); continue; }
      if (looksLikeRequirement(l)) {
        const r = requirementLine(variants(l).pop().replace(/^\S+?:?\s/, 'Requires: '));
        // A level only the model read is never under the level the base itself asks for.
        const level = Number(/Level (\d+)/.exec(r || '')?.[1] ?? NaN);
        const fitsBase = by !== 'model' || !Number.isFinite(level) || (level >= (base.req?.level || 1) && level <= 100);
        if (r && fitsBase && (numberConf === null || numberConf >= 80)) { reqs.push(r); lines.push({ text: `Requires: ${r}`, kind: 'requirement', sure: true }); }
        else notSure(l, 'requirement', 'The requirement could not be read clearly.');
        continue;
      }
      const cf = charmOrFlaskLine(l, base, rarity);
      if (cf) { if (cf.ok) lines.push({ text: cf.text, kind: 'property', sure: true, checked: cf.checked }); else notSure(cf.text, 'property', `It does not match the ${base.name}'s own numbers.`); continue; }
      if (property(l) && !/^grants skill:/i.test(l)) {
        const label = labelOf(l.split(':')[0]);
        const p = label ? `${titled(label)}: ${l.split(':').slice(1).join(':').trim()}` : propertyLine(l);
        const known = Boolean(label);
        if (known && numberConf !== null && numberConf >= 80) lines.push({ text: p, kind: 'property', sure: true });
        // The model gives no confidence: its number is judged once the item's other lines are known.
        else if (known && by === 'model' && numberConf === null) { lines.push({ text: p, kind: 'property', sure: false, label, why: MODEL_ONLY }); }
        else notSure(p, 'property', known ? 'Its number was not read with enough confidence.' : 'It is not a property the reader knows.');
        continue;
      }
      const c = checkLine(l, index);
      if (c.ok && numberConf !== null && numberConf < 80 && /\d/.test(l)) { notSure(c.text, 'modifier', 'A number on it was read with low confidence.'); continue; }
      if (c.ok) {
        const kind = implicitKeys.has(templateOf(c.text).key) ? 'implicit' : 'explicit';
        lines.push({ text: c.text, kind, sure: true, near: c.near || undefined });
        continue;
      }
      if (colour === 'blue' || /\d/.test(l)) { notSure(l, 'modifier', c.why); continue; }
      lines.push({ text: l, kind: 'description', sure: true });
    }
  }
  const modifiers = lines.filter((x) => x.sure && (x.kind === 'implicit' || x.kind === 'explicit')).map((x) => x.text);
  for (const x of lines) {
    if (x.kind !== 'property' || x.sure || x.why !== MODEL_ONLY) continue;
    if (possible(x.label, x.text.split(':').slice(1).join(':'), base, modifiers)) { x.sure = true; x.by = 'model'; delete x.why; }
    delete x.label;
  }
  if (cutShort(base, rarity, names, lines)) {
    const name = names.join(', ');
    return { text: null, parsed: null, lines: [], notSure: 0, base: null, sure: false, cutShort: true, name, why: `The picture caught the tooltip while it was still opening, so only the name was read (${name}). Press Ctrl over it again once its tooltip is open.` };
  }
  const sure = (k) => lines.filter((x) => x.kind === k && x.sure).map((x) => x.text);
  // The item level is a section of its own in a copy, after the requirements.
  const itemLevel = sure('property').filter((p) => /^Item Level:/.test(p));
  const blocks = [
    [`Item Class: ${itemClassOf(base) || base.type}`, `Rarity: ${rarity}`, ...names],
    sure('property').filter((p) => !/^Item Level:/.test(p)),
    reqs.length ? [`Requires: ${reqs.join(', ')}`] : [],
    itemLevel.slice(0, 1),
    sure('implicit').map((m) => `${m} (implicit)`),
    sure('explicit'),
    sure('flag'),
  ].filter((b) => b.length);
  const text = blocks.map((b) => b.join('\n')).join('\n--------\n');
  const parsed = parseReadText(text);
  const count = lines.filter((x) => !x.sure).length;
  return { text, parsed, lines, notSure: count, base: base.name, rarity, sure: count === 0 };
}

// "Requires: Level 8, 30 Str" read as "REQUIRES: LEVEL 8, 30 STR".
function requirementLine(l) {
  const body = l.replace(/^requires?:?\s*/i, '');
  const parts = [];
  for (const p of body.split(',').map((x) => x.trim()).filter(Boolean)) {
    let m;
    if ((m = /^level:?\s*(\d+)$/i.exec(p))) parts.push(`Level ${m[1]}`);
    else if ((m = /^(\d+)\s*(str|dex|int)\w*$/i.exec(p))) parts.push(`${m[1]} ${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()}`);
    else return null;
  }
  return parts.length ? parts.join(', ') : null;
}

function propertyLine(l) {
  const [name, ...rest] = l.split(':');
  return `${titledPhrase(name.trim())}: ${rest.join(':').trim()}`;
}
const titledPhrase = (s) => titled(s);

// The one name a normal or magic item shows, in the game's case: the base's own case inside it.
function fixCase(name, baseName) {
  const i = name.toLowerCase().indexOf(baseName.toLowerCase());
  const t = titled(name);
  return i >= 0 ? t.slice(0, i) + baseName + t.slice(i + baseName.length) : t;
}

// ---- reading tesseract's answer ------------------------------------------------------------------
// tesseract's TSV output (one row per word) into lines: { text, conf, x0, y0, x1, y1 }.
export function linesFromTsv(tsv) {
  const rows = String(tsv).split('\n').slice(1).map((r) => r.split('\t')).filter((c) => c.length >= 12 && c[0] === '5');
  const lines = new Map();
  for (const c of rows) {
    const word = c[11].trim();
    if (!word) continue;
    const key = `${c[2]}.${c[3]}.${c[4]}`;
    const [x, y, w, h, conf] = [Number(c[6]), Number(c[7]), Number(c[8]), Number(c[9]), Number(c[10])];
    const l = lines.get(key) || { words: [], x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, conf: [], numberConf: [] };
    l.words.push(word);
    l.conf.push(conf);
    if (/\d/.test(word)) l.numberConf.push(conf);
    Object.assign(l, { x0: Math.min(l.x0, x), y0: Math.min(l.y0, y), x1: Math.max(l.x1, x + w), y1: Math.max(l.y1, y + h) });
    lines.set(key, l);
  }
  return [...lines.values()].map((l) => ({ text: l.words.join(' '), conf: Math.min(...l.conf), numberConf: l.numberConf.length ? Math.min(...l.numberConf) : null, x0: l.x0, y0: l.y0, x1: l.x1, y1: l.y1 })).sort((a, b) => a.y0 - b.y0);
}

// The colour a line of text is drawn in, from the average of its bright pixels.
export function colourName([r, g, b]) {
  if (b > r + 40 && b > g + 25) return 'blue';
  if (r > g + 60 && r > b + 60) return 'red';
  if (r > 150 && g > 130 && b < g - 40) return 'gold';
  if (r > b + 50 && g > b + 20) return 'gold';
  return Math.max(r, g, b) > 170 ? 'white' : 'grey';
}

// The rarity a tooltip's title colour stands for. Title colours as the game draws them: normal
// white, magic blue, rare yellow, unique orange-brown.
export function rarityOf([r, g, b]) {
  if (b > r + 40) return 'Magic';
  if (r > 200 && g > 200 && b < 170) return 'Rare';
  if (r > g + 40 && g > b + 15 && r < 230) return 'Unique';
  if (Math.abs(r - g) < 25 && Math.abs(g - b) < 25) return 'Normal';
  return null;
}

// Groups read lines into the tooltip's sections: a gap clearly wider than the usual line spacing
// starts a new one. `headerBottom` (in the same pixels) splits off the names.
export function sectionsOf(lines, headerBottom) {
  const header = lines.filter((l) => (l.y0 + l.y1) / 2 < headerBottom);
  const body = lines.filter((l) => (l.y0 + l.y1) / 2 >= headerBottom);
  const pitches = body.slice(1).map((l, i) => l.y0 - body[i].y0).sort((a, b) => a - b);
  const pitch = pitches.length ? pitches[Math.floor(pitches.length / 4)] : 0;
  const sections = [];
  body.forEach((l, i) => {
    if (!i || l.y0 - body[i - 1].y0 > pitch * 1.25) sections.push([]);
    sections[sections.length - 1].push(l);
  });
  return { header, sections };
}
