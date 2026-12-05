// The alt gear tab: of the gear the player owns and does not wear, the pieces that are best in
// class for the level, to hand down to another character levelling later. They are laid out to
// fit one stash tab.
//
// There is no score. A piece is never given one number made of different stats: no source gives an
// exchange rate between life and resistance, and the right one depends on the rest of a
// character's gear, which nobody knows for a character that does not exist yet.
//
// What is worked out instead, and the page says each of these in words:
//
// - A class is a slot: each attack weapon type by itself (a character uses one type), and wands,
//   staves, sceptres, each off-hand type, body armour, helmets, gloves, boots, belts, amulets, rings.
// - A purpose is one stat, read from the piece: movement speed, fire resistance, life, damage per
//   second, levels to minion skills and so on (PURPOSES). A stat is only ever compared with itself.
// - Each class has a ladder for each purpose. Going up the levels, a piece is a step when it has at
//   least a tenth more of that one stat than the best piece wearable sooner (rings keep the best
//   two, because two are worn). A piece with a step has a reason to be kept, and says it.
// - A piece is outclassed only when another piece of its class, wearable no later and built for no
//   attribute it is not built for (armour is Strength, evasion Dexterity, energy shield
//   Intelligence), has at least as much of every line it has. A unique is never called outclassed:
//   what its own lines do is for the player to judge.
// - Everything else is a mix: not the best at any one thing, not beaten on everything.
// - The box is one tab of 12 by 12 cells, and the pieces are placed in it as rectangles, so "fits"
//   means an arrangement exists. Who gets room first follows the levelling guide's own rough order
//   of what matters (the purposes' groups), then the pieces that serve the most levels.
//
// Numbers a read does not hold (a picture read with lines it was not sure of) are worked out from
// the base and the modifiers the way Path of Building does (its Classes/Item.lua) and marked
// "about"; they leave out quality and runes.
import { slotFor } from './itemtext.mjs';
import { baseOf, templateOf } from './tooltip.mjs';
import { rarityOf } from './character.mjs';

const SLOT_ORDER = ['weapon', 'offHand', 'body', 'helmet', 'gloves', 'boots', 'belt', 'amulet', 'ring'];
const SLOT_LABEL = { body: 'Body armour', helmet: 'Helmets', gloves: 'Gloves', boots: 'Boots', belt: 'Belts', amulet: 'Amulets', ring: 'Rings' };
const ARMOUR_SLOTS = new Set(['body', 'helmet', 'gloves', 'boots']);
// A stash tab's grid.
export const TAB = { cols: 12, rows: 12 };
export const TAB_CELLS = TAB.cols * TAB.rows;
// A step of a ladder has at least this much more of its one stat than the step before it, or it
// is not worth a swap. This project's own choice, and the page says so.
export const STEP_MARGIN = 1.1;
// Where levelling ends for the count of levels a piece serves: NeverSink's filter for Path of
// Exile 2 switches from its levelling rules to its endgame rules at area level 65 (its README).
export const ROAD_END = 65;
// How many of a class are worn at once: a ladder keeps that many.
const WORN = { ring: 2 };
// The size of a piece nobody recorded: the size recorded most often for others
// of its item class, else the game's usual size for the slot.
const USUAL_SIZE = { weapon: [2, 4], offHand: [2, 3], body: [2, 3], helmet: [2, 2], gloves: [2, 2], boots: [2, 2], belt: [2, 1], amulet: [1, 1], ring: [1, 1] };

// The purposes, in the levelling guide's rough order of what matters (Maxroll's 0.5.5 guide by
// ZiggyD, "Remember the Gearing Fundamentals": movement speed; resistances; life; base damage;
// damage scaling; armour, evasion, energy shield). The order is used for one thing only: who gets
// room in the tab first. Group 7 is what the guide does not rank and players keep for a need:
// attributes to meet a requirement, mana, chaos resistance, charm slots, a granted skill.
export const GROUPS = ['movement speed', 'resistances', 'life', 'base damage', 'damage scaling', 'defences', 'what fixes a need'];
const PURPOSES = new Map([
  ['move', [1, 'movement speed', '%']],
  ['fire', [2, 'fire resistance', '%']], ['cold', [2, 'cold resistance', '%']], ['lightning', [2, 'lightning resistance', '%']],
  ['life', [3, 'life', '']],
  ['dps', [4, 'damage per second', '']], ['physDps', [4, 'physical damage per second', '']],
  ['added', [4, 'added attack damage', '']], ['extra', [4, 'damage gained as extra', '%']], ['spirit', [4, 'Spirit', '']],
  ['cast', [5, 'cast speed', '%']], ['attack', [5, 'attack speed', '%']],
  ['armour', [6, 'armour', '']], ['evasion', [6, 'evasion', '']], ['es', [6, 'energy shield', '']],
  ['str', [7, 'Strength', '']], ['dex', [7, 'Dexterity', '']], ['int', [7, 'Intelligence', '']], ['mana', [7, 'mana', '']],
  ['chaos', [7, 'chaos resistance', '%']], ['charms', [7, 'charm slots', '']],
  // Rarity of items found: worn for roaming when a zone is easy, and handed down.
  ['rarity', [7, 'rarity', '%']],
]);
// What a piece of each kind is picked for. A weapon is picked for what it does to damage, never for
// the life or the attribute it happens to carry; attributes are kept on jewellery, which is what
// players swap to meet a requirement. Everything a piece has still counts in "outclassed".
const DAMAGE = (id) => ['dps', 'physDps', 'extra'].includes(id) || /^(levels|inc):/.test(id);
const PICKED_FOR = {
  attack: DAMAGE,
  caster: (id) => id === 'cast' || id === 'extra' || /^(levels|inc|grants):/.test(id),
  sceptre: (id) => id === 'spirit' || /^(levels|inc|grants):/.test(id),
  worn: (id) => !['str', 'dex', 'int'].includes(id),
  jewellery: () => true,
};
// Rarity is a reason on any kind of gear that carries it.
const pickedFor = (kind, id) => id === 'rarity' || PICKED_FOR[kind](id);
const kindOf = (slot, itemClass, base) => (slot === 'weapon' ? (hits(base) ? 'attack' : /Sceptres/.test(itemClass) ? 'sceptre' : 'caster') : ['belt', 'amulet', 'ring'].includes(slot) ? 'jewellery' : 'worn');

// Purposes named by the piece's own words: levels to a kind of skill, a kind of increased damage,
// the level of the skill a base grants.
export function purposeOf(id) {
  if (PURPOSES.has(id)) { const [group, label, unit] = PURPOSES.get(id); return { id, group, label, unit }; }
  const [kind, what] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
  if (kind === 'levels') return { id, group: 4, label: `levels added to ${what} skills`, unit: '' };
  if (kind === 'inc') return { id, group: 5, label: `increased ${what}`, unit: '%' };
  // A level is the highest, not the most ("most level of Firebolt of your staves" was on the page).
  return { id, group: 7, label: `${what} level`, most: 'highest', unit: '' }; // grants:<skill>
}

const modsOf = (p) => [...(p.implicit || []), ...(p.explicit || []), ...(p.rune || []), ...(p.enchant || [])];
const num = (s) => Number(String(s).replace(/,/g, ''));
const round1 = (n) => Math.round(n * 10) / 10;
const sum = (lines, re) => lines.reduce((n, l) => { const m = re.exec(l); return m ? n + Number(m[1]) : n; }, 0);

// ---- the level a piece needs ---------------------------------------------------------------------
// The level of the lowest tier that could have rolled this line on this base, or null when the
// line is not a modifier gear rolls (an implicit, a unique's own line).
function tierLevel(line, base, index) {
  const t = templateOf(line);
  const tiers = t && index.tiers?.get(t.key);
  if (!tiers) return null;
  const tags = new Set(base?.tags || []);
  // The first of a tier's tags that the base has decides whether it rolls there.
  const rolls = (tier) => { for (let i = 0; i < tier.on.length; i++) if (tags.has(tier.on[i])) return tier.weights[i] > 0; return false; };
  const fits = tiers.filter((tier) => (!base || rolls(tier)) && tier.ranges.length === t.ranges.length && tier.ranges.every((r, i) => t.ranges[i][0] >= r[0] && t.ranges[i][0] <= r[1]));
  return fits.length ? Math.min(...fits.map((x) => x.level)) : null;
}

// A piece's lines without the base's own implicit lines. A read that does not tell the kinds of
// line apart lists every line together, and a base's implicit is no rolled tier: a Topaz Ring's own
// "+29% to Lightning Resistance" read as a rolled modifier is a level 49 tier, which made a ring
// that needs level 16 look like one that needs 39.
function rolled(lines, base) {
  const rest = [...lines];
  for (const own of base?.implicit || []) {
    const t = templateOf(own);
    const at = t ? rest.findIndex((l) => { const x = templateOf(l); return x && x.key === t.key && x.ranges.length === t.ranges.length && x.ranges.every((r, i) => r[0] >= t.ranges[i][0] && r[0] <= t.ranges[i][1]); }) : -1;
    if (at >= 0) rest.splice(at, 1);
  }
  return rest;
}

const grantsSkill = (base) => (base?.implicit || []).some((l) => /^Grants Skill: Level /.test(l));

// The level a character must be to wear a piece, and how it is known:
// - 'read': the tooltip's own "Requires: Level N" (a full read with no such line needs no level
//   beyond its base's).
// - 'worked out': the read may not hold its requirements (a picture read with lines it was not
//   sure of). The level is Path of Building's own rule for a crafted item (Classes/Item.lua: the
//   larger of the base's level and four fifths of each modifier's level, rounded down), the
//   base's own implicit lines left out. It leaves out a rune's level: "about".
// - 'plain': a plain piece (no rolled modifier) needs its base's level and no more.
// - 'base': a unique or an unidentified piece read short. Only its base's level is known, and the
//   piece may need more; a unique whose base grants a skill needs more the later it dropped.
export function needsLevel(parsed, base, index, { full }) {
  const baseLevel = base?.level || 0;
  if (full) return { level: Math.max(parsed.requirements?.level || 0, baseLevel), how: 'read' };
  if (parsed.rarity === 'Unique' || parsed.unidentified) return { level: baseLevel, how: 'base' };
  const lines = rolled(parsed.explicit || [], base);
  if (!lines.length) return { level: baseLevel, how: parsed.rarity === 'Normal' && base ? 'plain' : 'base' };
  const top = Math.max(0, ...lines.map((l) => tierLevel(l, base, index) || 0));
  return { level: Math.max(baseLevel, Math.floor(top * 0.8)), how: 'worked out' };
}

// ---- the class a piece competes in ---------------------------------------------------------------
const DEFENCES = [['Armour', 'Armour', 'Armour', 'armour'], ['Evasion', 'Evasion Rating', 'Evasion', 'evasion'], ['EnergyShield', 'Energy Shield', 'Energy Shield', 'es']];
const hits = (base) => !!(base?.weapon?.AttackRateBase && base.weapon.PhysicalMax);

export function classOf(parsed) {
  const slot = slotFor(parsed.itemClass);
  if (!SLOT_ORDER.includes(slot)) return null;
  if (slot === 'weapon' || slot === 'offHand') return { id: parsed.itemClass, label: parsed.itemClass, slot };
  return { id: slot, label: SLOT_LABEL[slot], slot };
}

// ---- a piece's own numbers -----------------------------------------------------------------------
const average = (range) => { const m = /(\d[\d,]*)-(\d[\d,]*)/.exec(range); return m ? (num(m[1]) + num(m[2])) / 2 : 0; };
// The damage a weapon's own "Adds a to b ... Damage" lines put on each hit, for the kinds named.
const added = (mods, kinds) => mods.reduce((n, l) => { const m = new RegExp(`^Adds (\\d+) to (\\d+) (?:${kinds}) Damage$`).exec(l); return m ? n + (Number(m[1]) + Number(m[2])) / 2 : n; }, 0);
const OTHER_DAMAGE = 'Fire|Cold|Lightning|Chaos';

// An attack weapon's damage per second, and the physical part of it. From the tooltip's own lines
// where the read has them, else from the base's damage and speed and the piece's own modifiers the
// way Path of Building works a weapon out (Classes/Item.lua): added physical damage joins the
// base's before "increased Physical Damage" raises both, added fire, cold, lightning and chaos
// damage go on as they are, and the attack rate is rounded to two places.
function weaponDamage(parsed, base, mods) {
  const p = parsed.properties || {};
  if (p['Attacks per Second']) {
    const rate = num(p['Attacks per Second']);
    const physical = average(String(p['Physical Damage'] || ''));
    const hit = Object.entries(p).filter(([k]) => /Damage$/.test(k)).reduce((n, [, v]) => n + String(v).split(',').reduce((a, part) => a + average(part), 0), 0);
    // A read that lost the tooltip's elemental damage line still has the modifier that makes it.
    const lost = Object.keys(p).some((k) => new RegExp(`^(?:Elemental|${OTHER_DAMAGE}) Damage$`).test(k)) ? 0 : added(mods, OTHER_DAMAGE);
    return { dps: (hit + lost) * rate, physical: physical * rate, about: !!lost };
  }
  if (!hits(base)) return null;
  const w = base.weapon;
  const physical = ((w.PhysicalMin + w.PhysicalMax) / 2 + added(mods, 'Physical')) * (1 + sum(mods, /^(\d+)% increased Physical Damage$/) / 100);
  const rate = Math.round(w.AttackRateBase * (1 + sum(mods, /^(\d+)% increased Attack Speed$/) / 100) * 100) / 100;
  return { dps: (physical + added(mods, OTHER_DAMAGE)) * rate, physical: physical * rate, about: true };
}

// A piece's armour, evasion and energy shield: read, or worked out from its base (base plus flat,
// times increased, as Path of Building does).
function defences(parsed, base, mods) {
  const read = DEFENCES.map(([, prop]) => num(String(parsed.properties?.[prop] || '0').match(/[\d,]+/)?.[0] || 0));
  if (read.some(Boolean)) return { each: Object.fromEntries(DEFENCES.map(([, , , id], i) => [id, read[i]])), about: false };
  if (!base?.armour) return null;
  const each = {};
  for (const [key, , word, id] of DEFENCES) {
    if (!base.armour[key]) continue;
    const name = word === 'Evasion' ? 'Evasion Rating' : word === 'Energy Shield' ? 'maximum Energy Shield' : word;
    const flat = sum(mods, new RegExp(`^\\+(\\d+) to ${name}$`));
    // "30% increased Armour and Evasion" raises both of a mixed piece; a piece with one defence
    // says "increased Evasion Rating".
    const more = mods.reduce((n, l) => { const m = /^(\d+)% increased ([A-Za-z ]+)$/.exec(l); return m && m[2].split(/ and |, /).map((x) => x.trim().replace(/ Rating$/, '')).includes(word) ? n + Number(m[1]) : n; }, 0);
    each[id] = Math.round((base.armour[key] + flat) * (1 + more / 100));
  }
  return { each, about: true };
}

// A weapon's and a piece of armour's own lines, which its damage and its defences already hold.
const LOCAL_WEAPON = [/^\d+% increased Physical Damage$/, /^Adds \d+ to \d+ \w+ Damage$/, /^\d+% increased Attack Speed$/];
const LOCAL_ARMOUR = [/^\+\d+ to (?:Armour|Evasion Rating|maximum Energy Shield)$/, /^\d+% increased (?:Armour|Evasion Rating|Evasion|Energy Shield)(?:(?: and |, )(?:Armour|Evasion|Energy Shield))*$/];

// Everything compared about one piece: each purpose it has something of (`values`), and every line
// it has as a number by its wording (`lines`), for "has at least as much of every line".
export function numbers(parsed, base, slot) {
  const mods = modsOf(parsed);
  const values = new Map();
  const put = (id, value, about = false) => { if (value > 0) values.set(id, { value: round1(value), about: about || values.get(id)?.about || false }); };
  const bump = (id, value) => put(id, (values.get(id)?.value || 0) + value);

  put('move', sum(mods, /^(\d+)% increased Movement Speed$/));
  put('rarity', rarityOf(mods));
  const att = { str: 0, dex: 0, int: 0 };
  const res = { fire: 0, cold: 0, lightning: 0, chaos: 0 };
  for (const l of mods) {
    let m;
    if ((m = /^\+(\d+)% to (.+?) Resistances?$/.exec(l))) {
      const what = m[2].toLowerCase();
      const kinds = what === 'all elemental' ? ['fire', 'cold', 'lightning'] : what === 'all' ? Object.keys(res) : what.split(/ and |, /);
      for (const k of kinds) if (k in res) res[k] += Number(m[1]);
    } else if ((m = /^\+(\d+) to (Strength|Dexterity|Intelligence|all Attributes)(?: and (Strength|Dexterity|Intelligence))?$/.exec(l))) {
      for (const word of m[2] === 'all Attributes' ? ['Strength', 'Dexterity', 'Intelligence'] : [m[2], m[3]].filter(Boolean)) att[word.slice(0, 3).toLowerCase()] += Number(m[1]);
    } else if ((m = /^\+(\d+) to Level of all (.+?) Skills$/.exec(l))) bump(`levels:${m[2].toLowerCase()}`, Number(m[1]));
    else if ((m = /^Gain (\d+)% of Damage as Extra \w+ Damage$/.exec(l))) bump('extra', Number(m[1]));
    else if ((m = /^Adds (\d+) to (\d+) \w+ [Dd]amage to Attacks$/.exec(l))) bump('added', (Number(m[1]) + Number(m[2])) / 2);
    else if ((m = /^(Allies in your Presence deal )?(\d+)% increased ((?:(?:Spell|Fire|Cold|Lightning|Chaos|Physical|Elemental|Attack|Projectile|Melee|Minion|Global|Area) )*)Damage( with Attacks)?$/.exec(l))) {
      // A weapon's own increased physical damage is in its damage per second already.
      if (!(slot === 'weapon' && hits(base) && m[3] === 'Physical ' && !m[1] && !m[4])) bump(`inc:${m[1] ? "allies' " : ''}${m[3].toLowerCase()}damage${m[4] ? ' with attacks' : ''}`, Number(m[2]));
    } else if ((m = /^Grants Skill: Level (\d+) (.+)$/.exec(l))) put(`grants:${m[2]}`, Number(m[1]));
    else if ((m = /^Has (\d+) Charm Slots?$/.exec(l))) bump('charms', Number(m[1]));
  }
  for (const [k, v] of Object.entries(res)) put(k, v);
  for (const [k, v] of Object.entries(att)) put(k, v);
  // Strength is life and Intelligence is mana, two for each point (the game's rule; Path of
  // Building's Modules/CalcPerform.lua).
  put('life', sum(mods, /^\+(\d+) to maximum Life$/) + 2 * att.str);
  put('mana', sum(mods, /^\+(\d+) to maximum Mana$/) + 2 * att.int);
  // A sceptre's Spirit is its base's, raised by "increased Spirit"; other pieces add to it.
  put('spirit', (base?.spirit || 0) * (1 + sum(mods, /^(\d+)% increased Spirit$/) / 100) + sum(mods, /^\+(\d+) to Spirit$/));
  put('cast', sum(mods, /^(\d+)% increased Cast Speed$/));
  const weapon = slot === 'weapon' ? weaponDamage(parsed, base, mods) : null;
  if (weapon) { put('dps', weapon.dps, weapon.about); put('physDps', weapon.physical, weapon.about); } else put('attack', sum(mods, /^(\d+)% increased Attack Speed$/));
  const own = ARMOUR_SLOTS.has(slot) || slot === 'offHand' ? defences(parsed, base, mods) : null;
  if (own) for (const [id, v] of Object.entries(own.each)) put(id, v, own.about);

  // Every line as a number under its own wording. A weapon's and a piece of armour's own lines are
  // left out: its damage and defences hold them. `odd` is what cannot be compared as "more is
  // better": a line that takes something away.
  const lines = new Map();
  const odd = [];
  const local = weapon ? LOCAL_WEAPON : own ? LOCAL_ARMOUR : [];
  for (const l of mods) {
    if (local.some((re) => re.test(l))) continue;
    if (/^-\d|\bless\b/.test(l)) { odd.push(l); continue; }
    const t = templateOf(l);
    if (!t || !t.ranges.length) { lines.set(`=${l.toLowerCase()}`, true); continue; }
    lines.set(t.key, (lines.get(t.key) || 0) + t.ranges.reduce((n, r) => n + r[0], 0) / t.ranges.length);
  }
  if (weapon) { lines.set('=damage per second', weapon.dps); lines.set('=physical damage per second', weapon.physical); }
  if (own) for (const [id, v] of Object.entries(own.each)) if (v) lines.set(`=${id}`, v);
  return { values, lines, odd, mods };
}

// ---- the ladders ---------------------------------------------------------------------------------
// Which attributes a piece of armour is built for, from what its base defends with: armour is
// Strength, evasion Dexterity, energy shield Intelligence (the bases' own requirements in the game
// data follow this). Weapons of one type and jewellery ask the same of everyone who uses them.
const FAMILY = { Armour: 'str', Evasion: 'dex', 'Energy Shield': 'int' };
const familyOf = (base) => (base?.armour && base.subType ? base.subType.split('/').map((x) => FAMILY[x.trim()]).filter(Boolean) : []);
// Whether whoever can wear `b` can wear `a` too: `a` is built for no attribute `b` is not.
const asksNoMore = (a, b) => a.family.every((k) => b.family.includes(k));

// One class's ladder for one purpose: going up the levels, a piece is a step when fewer than `worn`
// of the steps before it leave it without a tenth more. A step built for an attribute the piece is
// not built for is no use to that piece's wearer and is not held against it: the best evasion
// boots stay a step beside better boots made for Strength.
function ladder(pieces, id, worn) {
  const have = pieces.filter((p) => p.values.has(id)).sort((a, b) => a.level - b.level || b.values.get(id).value - a.values.get(id).value || (a.title < b.title ? -1 : 1));
  const steps = [];
  for (const piece of have) {
    const value = piece.values.get(id).value;
    const ahead = steps.filter((s) => asksNoMore(s.piece, piece) && (value <= s.value || value < s.value * STEP_MARGIN));
    if (ahead.length < worn) steps.push({ piece, value, from: piece.level });
  }
  // A step serves until `worn` later ones its wearer could also wear are a tenth better.
  for (const [i, s] of steps.entries()) s.until = steps.slice(i + 1).filter((x) => asksNoMore(x.piece, s.piece) && x.value >= s.value * STEP_MARGIN)[worn - 1]?.from ?? null;
  return steps;
}

// Whether `a` makes `b` needless: wearable no later, wearable by whoever wears `b`, and with at
// least as much of every line `b` has.
function outclasses(a, b) {
  if (a === b || a.levelHow === 'base' || Math.max(1, a.level) > Math.max(1, b.level) || !asksNoMore(a, b)) return false;
  for (const [key, value] of b.lines) {
    const mine = a.lines.get(key);
    if (mine === undefined || (value !== true && mine < value)) return false;
  }
  return true;
}

// ---- room in the tab -----------------------------------------------------------------------------
// Places rectangles in the tab, tallest first, each at the first free spot reading across then
// down. Returns each one's cell, or null when one finds no room.
export function arrange(sizes, tab = TAB) {
  const taken = Array.from({ length: tab.rows }, () => new Array(tab.cols).fill(false));
  const order = sizes.map((s, i) => [s, i]).sort(([a, i], [b, j]) => b.h - a.h || b.w - a.w || i - j);
  const at = new Array(sizes.length);
  for (const [s, i] of order) {
    let placed = null;
    for (let row = 0; row + s.h <= tab.rows && !placed; row++) for (let col = 0; col + s.w <= tab.cols && !placed; col++) {
      let free = true;
      for (let r = row; r < row + s.h && free; r++) for (let c = col; c < col + s.w && free; c++) if (taken[r][c]) free = false;
      if (free) placed = { col, row };
    }
    if (!placed) return null;
    for (let r = placed.row; r < placed.row + s.h; r++) for (let c = placed.col; c < placed.col + s.w; c++) taken[r][c] = true;
    at[i] = { ...placed, w: s.w, h: s.h };
  }
  return at;
}

// ---- the box -------------------------------------------------------------------------------------
const same = (s) => String(s || '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();

// `entries` is the stash inventory (stash.mjs inventory); `picks` the upgrade picks for the
// character in play, whose "wear this" pieces stay with that character; `index` the wording index.
// `tab` is the stash tab named for it (counted from 1, as the page counts) and `weaponsFirst` the
// weapon types given room before the other weapons: both from the companion's settings
// (`altGear`). `special` is the levelling guide's list of the best
// uniques to level with (guide/levelling-uniques.json), which the box keeps first.
export function altBox(entries, picks, index, { character = null, tab = null, weaponsFirst = [], first: givenFirst = [], special = null } = {}) {
  // The purposes that get room before everything else (the settings' `altGear.first`).
  const roomFirst = new Set(givenFirst.map((x) => String(x).toLowerCase()));
  const ranked = new Map(Object.entries(special?.uniques || {}).map(([name, places]) => [same(name), places]));
  if (!index?.bases) return null;
  const forMain = new Map();
  for (const g of picks || []) for (const c of g.candidates) {
    if (c.wear) forMain.set(c.key, `for ${character?.name || `your main`} to wear now`);
    else if (c.later) forMain.set(c.key, `kept for ${character?.name || `your main`} at level ${c.later.level}`);
  }
  // One piece read twice (a copy and a picture of it, or two reads of a rare) is one:
  // a rare's name is its own. Two uniques of one name are two pieces unless their lines are alike.
  // A magic or plain piece has no name of its own: two reads with the same base and the same lines
  // are one piece unless both were seen lying in different places.
  const twinOf = (p, base = null) => (p.rarity === 'Rare' ? `${same(p.name)}|${same(p.base)}` : p.rarity === 'Unique' ? `${same(p.name)}|${same(p.base)}|${modsOf(p).map(same).sort().join('|')}` : base ? `${same(base.name)}|${modsOf(p).map((l) => l.toLowerCase()).sort().join('|')}` : null);
  const apart = (a, b) => !!(a?.cell && b?.cell && (a.kind !== b.kind || a.tab !== b.tab || a.cell.col !== b.cell.col || a.cell.row !== b.cell.row));
  const mainTwins = new Set(entries.filter((e) => forMain.has(e.key) && twinOf(e.parsed)).map((e) => twinOf(e.parsed)));
  // The size recorded most often for an item class, for a piece whose size nobody read.
  const sizes = new Map();
  for (const e of entries) if (e.place?.cell) { const k = `${e.parsed.itemClass}|${e.place.cell.w}x${e.place.cell.h}`; sizes.set(k, (sizes.get(k) || 0) + 1); }
  const usual = (itemClass, slot) => {
    const seen = [...sizes].filter(([k]) => k.startsWith(`${itemClass}|`)).sort((a, b) => b[1] - a[1])[0];
    const [w, h] = seen ? seen[0].split('|')[1].split('x').map(Number) : USUAL_SIZE[slot];
    return { w, h };
  };

  const left = [];
  const pieces = [];
  const seen = new Map();
  for (const e of entries) {
    const p = e.parsed;
    if (e.worn || !SLOT_ORDER.includes(e.slot) || e.place?.kind === 'sold' || e.place?.kind === 'gone') continue;
    const cls = classOf(p);
    if (!cls) continue;
    const title = p.name ? `${p.name}, ${p.base}` : p.base;
    const base = baseOf([p.name, p.base].filter(Boolean), p.rarity, index);
    // A picture read with lines it was not sure of may be missing its numbers.
    const full = !e.picture?.notSure?.length;
    const size = e.place?.cell ? { w: e.place.cell.w, h: e.place.cell.h } : usual(p.itemClass, cls.slot);
    const piece = {
      key: e.key, name: p.name || '', base: p.base, baseName: base?.name || null, rarity: p.rarity, itemClass: p.itemClass, title, slot: cls.slot, classId: cls.id, classLabel: cls.label,
      place: e.place, via: e.via || null, partial: !full, mayBeGone: !!e.mayBeGone, lastSeen: e.lastSeen, unique: p.rarity === 'Unique',
      w: size.w, h: size.h, cells: size.w * size.h, sizeRead: !!e.place?.cell, kind: kindOf(cls.slot, p.itemClass, base), family: familyOf(base),
    };
    const twin = twinOf(p, base);
    if (forMain.has(e.key)) { left.push({ ...piece, why: forMain.get(e.key) }); continue; }
    if (twin && mainTwins.has(twin)) continue;
    if (p.unidentified || (!full && p.rarity !== 'Normal' && !modsOf(p).length)) { left.push({ ...piece, why: 'Not identified, so there is nothing to compare yet' }); continue; }
    // A base the game data does not have is never guessed into a comparison: it is a misread
    // name, or a base newer than the data.
    if (!base) { left.push({ ...piece, why: 'Its base type is not in the game data this page has, so it is not compared' }); continue; }
    const need = needsLevel(p, base, index, { full });
    const n = numbers(p, base, cls.slot);
    const req = full ? p.requirements || {} : base.req || {};
    Object.assign(piece, {
      level: need.level, levelHow: need.how, levelUnsure: need.how === 'base' && (piece.unique || grantsSkill(base)),
      needs: { str: req.str || 0, dex: req.dex || 0, int: req.int || 0 }, needsHow: full ? 'read' : 'base',
      values: n.values, lines: n.lines, odd: n.odd, mods: n.mods, reasons: [],
      // Where the levelling guide ranks it, when it is a unique the guide names.
      guide: piece.unique ? ranked.get(same(p.name)) || null : null,
    });
    if (twin && seen.has(twin) && !apart(seen.get(twin).place, piece.place)) {
      const first = seen.get(twin);
      // The fuller read of the two is the one to go by; of two alike, the newer.
      if ((first.partial && !piece.partial) || (first.partial === piece.partial && piece.lastSeen > first.lastSeen)) Object.assign(first, piece);
      continue;
    }
    if (twin && !seen.has(twin)) seen.set(twin, piece);
    pieces.push(piece);
  }

  const classes = new Map();
  for (const piece of pieces) {
    if (!classes.has(piece.classId)) classes.set(piece.classId, { id: piece.classId, label: piece.classLabel, slot: piece.slot, pieces: [] });
    classes.get(piece.classId).pieces.push(piece);
  }
  for (const c of classes.values()) {
    const worn = WORN[c.slot] || 1;
    // A reason for each step of each purpose's ladder.
    for (const id of new Set(c.pieces.flatMap((p) => [...p.values.keys()]))) {
      const purpose = purposeOf(id);
      for (const s of ladder(c.pieces.filter((p) => pickedFor(p.kind, id)), id, worn)) {
        const span = Math.max(1, Math.min(s.until ?? ROAD_END, ROAD_END) - Math.max(1, s.from));
        s.piece.reasons.push({ purpose: id, label: purpose.label, most: purpose.most, unit: purpose.unit, group: purpose.group, value: s.value, about: s.piece.values.get(id).about, from: s.from, until: s.until, span, worn });
      }
    }
    for (const piece of c.pieces) {
      // The guide's best levelling uniques are kept whatever their numbers: what makes them special
      // is in their own lines. One the guide warns against says so and earns nothing by it.
      for (const g of piece.guide || []) {
        if (g.poor) piece.warned = `The levelling guide names it in "${g.section}": a unique it warns against`;
        else piece.reasons.push({ purpose: 'guide', group: 0, label: 'the levelling guide', text: `${g.place ? `${g.place} in` : 'named in'} the levelling guide's "${g.section}"${g.costly ? ' (the guide calls it costly)' : ''}`, span: ROAD_END, from: piece.level, until: null, worn: 1 });
      }
      // Every piece with rarity is kept: one that is no step up for its kind is a spare for a
      // second character, and says so.
      const found = piece.values.get('rarity')?.value || 0;
      if (found) piece.rarityFound = found;
      if (found && !piece.reasons.some((r) => r.purpose === 'rarity')) piece.reasons.push({ purpose: 'rarity', spare: true, label: 'rarity', unit: '%', group: PURPOSES.get('rarity')[0], value: found, about: false, from: piece.level, until: null, span: 0, worn });
      // A purpose the player said comes first is the piece's first reason, and is what gives it room.
      const lead = (r) => (roomFirst.has(r.purpose) ? (r.spare ? 1 : 0) : 2);
      piece.reasons.sort((a, b) => lead(a) - lead(b) || a.group - b.group || b.span - a.span || (a.label < b.label ? -1 : 1));
      piece.roomFirst = piece.reasons.length ? lead(piece.reasons[0]) : 2;
      if (piece.reasons.length) { piece.status = 'wanted'; continue; }
      // A unique's own lines are not compared, and a line that takes something away cannot be.
      const beats = piece.unique || piece.odd.length ? [] : c.pieces.filter((a) => outclasses(a, piece));
      if (piece.unique) Object.assign(piece, { status: 'judge', why: `A unique: its special effects are not compared here. Look at it yourself before letting it go` });
      else if (beats.length >= worn) Object.assign(piece, { status: 'outclassed', by: { title: beats[0].title, level: beats[0].level }, why: `${beats[0].title === piece.title ? `Another ${piece.title}` : beats[0].title} has at least as much of everything it has and can be worn ${Math.max(1, beats[0].level) === Math.max(1, piece.level) ? 'at the same level' : 'sooner'}` });
      else Object.assign(piece, { status: 'mix', why: piece.values.size ? `It is not the best of your pieces at any one thing, and no single piece beats it on everything` : 'It has none of the things this page compares' });
    }
  }
  const ordered = [...classes.values()].sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot) || (a.label < b.label ? -1 : 1));

  // Room: the pieces with a reason, in the guide's order of what matters and then by the levels
  // they serve, each taken while an arrangement of the tab still exists; then the uniques to judge.
  const first = (p) => p.reasons[0] || { group: GROUPS.length + 1, span: 0 };
  // Among weapons, the types named in the settings come first.
  const named = new Set(weaponsFirst.map((x) => String(x).toLowerCase()));
  for (const p of ordered.flatMap((c) => c.pieces)) p.favoured = p.slot === 'weapon' && named.has(p.classLabel.toLowerCase());
  const inOrder = (a, b) => first(a).group - first(b).group || Number(b.favoured) - Number(a.favoured) || first(b).span - first(a).span || a.cells - b.cells || (a.title < b.title ? -1 : 1);
  // The tab is for characters of every class: each kind of gear gets one piece before any kind gets a second. A kind is a class,
  // and for armour a class together with the attribute its base is built for.
  const kinds = new Map();
  for (const p of ordered.flatMap((c) => c.pieces).filter((x) => x.status === 'wanted').sort(inOrder)) {
    const kind = `${p.classId}|${[...p.family].sort().join('+')}`;
    if (!kinds.has(kind)) { kinds.set(kind, p); p.covers = true; }
  }
  // Room, in this order: one piece for every kind, then the rest; within each, the guide's best
  // levelling uniques first (their reason is group 0, so such a unique is its kind's one piece).
  const wanted = ordered.flatMap((c) => c.pieces).filter((p) => p.status === 'wanted' || p.status === 'judge')
    .sort((a, b) => (a.roomFirst ?? 2) - (b.roomFirst ?? 2) || Number(!!b.covers) - Number(!!a.covers) || inOrder(a, b));
  const box = [];
  let cells = [];
  for (const piece of wanted) {
    const tried = box.reduce((n, p) => n + p.cells, 0) + piece.cells <= TAB_CELLS ? arrange([...box, piece]) : null;
    if (tried) { box.push(piece); cells = tried; piece.fits = true; } else piece.fits = false;
  }
  for (const [i, piece] of box.entries()) piece.to = cells[i];
  // The list reads across the tab, then down.
  box.sort((a, b) => a.to.row - b.to.row || a.to.col - b.to.col);
  for (const [i, piece] of box.entries()) piece.order = i + 1;
  const waiting = wanted.filter((p) => !p.fits);
  // The rarity gear together, lowest level first: a set a new character can put on as it levels.
  const rarity = ordered.flatMap((c) => c.pieces).filter((p) => p.rarityFound).sort((a, b) => a.level - b.level || b.rarityFound - a.rarityFound || (a.title < b.title ? -1 : 1))
    .map((p) => ({ key: p.key, title: p.title, itemRarity: p.rarity, value: p.rarityFound, level: p.level, levelHow: p.levelHow, class: p.classLabel, slot: p.slot, fits: !!p.fits, spare: !!p.reasons.find((r) => r.purpose === 'rarity')?.spare }));
  const rank = (p) => (p.fits ? 0 : p.status === 'wanted' || p.status === 'judge' ? 1 : p.status === 'mix' ? 2 : 3);
  for (const c of ordered) c.pieces.sort((a, b) => rank(a) - rank(b) || a.level - b.level || (a.title < b.title ? -1 : 1));

  // Maps do not travel as JSON.
  const all = ordered.flatMap((c) => c.pieces);
  for (const piece of all) { piece.values = Object.fromEntries(piece.values); delete piece.lines; }
  const count = (status) => all.filter((p) => p.status === status).length;
  return {
    version: index.version || null,
    classes: ordered,
    box,
    waiting,
    rarity,
    // The order room was given in, by key.
    roomOrder: wanted.map((p) => p.key),
    first: [...roomFirst],
    left: left.sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot)),
    groups: GROUPS,
    counts: {
      inBox: box.length, kinds: kinds.size, kindsInBox: [...kinds.values()].filter((p) => p.fits).length, waiting: waiting.length, outclassed: count('outclassed'), mix: count('mix'), judge: count('judge'), left: left.length, classes: ordered.length,
      cells: box.reduce((n, p) => n + p.cells, 0), cellsWanted: wanted.reduce((n, p) => n + p.cells, 0), tabCells: TAB_CELLS, sizesGuessed: wanted.filter((p) => !p.sizeRead).length,
      levelWorkedOut: box.filter((p) => p.levelHow === 'worked out').length, levelFromBase: box.filter((p) => p.levelHow === 'base').length,
    },
    stepMargin: STEP_MARGIN, roadEnd: ROAD_END, tab: Number.isInteger(tab) ? tab : null, weaponsFirst: [...weaponsFirst], special: special?.source || null,
  };
}

// One reason in words: "most cold resistance of your rings: 26%, from level 12 until 30".
export function reasonText(r, classLabel) {
  if (r.purpose === 'guide') return r.text;
  const of = classLabel.toLowerCase();
  if (r.spare) return `a spare with ${r.label}: ${r.value}${r.unit}, ${r.from > 1 ? `from level ${r.from}` : 'from the start'}`;
  const lead = r.worn > 1 ? `one of your ${r.worn === 2 ? 'two' : r.worn} best ${of} for ${r.label}` : `${r.most || 'most'} ${r.label} of your ${of}`;
  const levels = `${r.from > 1 ? `from level ${r.from}` : 'from the start'}${r.until ? ` until level ${r.until}` : ''}`;
  return `${lead}: ${r.about ? 'about ' : ''}${r.value}${r.unit}, ${levels}`;
}

// Every piece with rarity as a short list, in the tab or not, with where each lies: none of them
// is to be sold.
export function rarityList(alt) {
  if (!alt) return [];
  const byKey = new Map(alt.classes.flatMap((c) => c.pieces).map((p) => [p.key, p]));
  return (alt.rarity || []).map((r) => byKey.get(r.key)).filter(Boolean).map((p) => ({
    name: p.name, base: p.baseName || p.base, rarity: p.rarity, itemClass: p.itemClass, class: p.classLabel, slot: p.slot, level: p.level, levelHow: p.levelHow,
    rarityFound: p.rarityFound, inBox: !!p.fits, order: p.fits ? p.order : null,
    place: p.place ? { kind: p.place.kind, tab: p.place.tab ?? null, cell: p.place.cell || null, sure: !!p.place.sure } : null,
  }));
}

// The alt gear tab as a short list (/api/alt-gear): what tells a piece apart, where it lies now, where it goes
// in the box (`to`, a cell counted from 0 across and down) and why it is there.
export function boxList(alt) {
  if (!alt) return [];
  return alt.box.map((p) => ({
    order: p.order, name: p.name, base: p.baseName || p.base, rarity: p.rarity, itemClass: p.itemClass, class: p.classLabel, slot: p.slot,
    level: p.level, levelHow: p.levelHow, rarityFound: p.rarityFound || null, why: p.status === 'judge' ? ['a unique to judge yourself'] : p.reasons.map((r) => reasonText(r, p.classLabel)),
    place: p.place ? { kind: p.place.kind, tab: p.place.tab ?? null, cell: p.place.cell || null, sure: !!p.place.sure } : null,
    to: p.to,
  }));
}
