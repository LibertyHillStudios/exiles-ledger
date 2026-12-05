// The upgrade view: for every slot of the character's worn gear, what the player wears, the kept item that
// would be better there (the stash's "Wear it" pick, companion/lib/stash.mjs upgradePicks), exactly
// what the swap changes line by line, and what the player holds that would improve the piece the player wears. Then
// the same for the player's skill gems: which skill an uncut gem in the stash can raise now.
//
// Nothing here ranks items: the pick and its verdict are upgradePicks' (the guide's rules through
// judgeItem). This module adds what a pick needs before it can be trusted at a glance:
//
//   - a ledger of every number the swap changes, gains and losses alike, with the character's
//     total before and after;
//   - the lines neither side's numbers cover, word for word, so nothing lost is hidden;
//   - a check of Strength, Dexterity and Intelligence after the swap against what every worn piece
//     needs. The character read does not hold attribute totals, so they are worked out: what the
//     class starts with (the tree data's base_str, base_dex, base_int), every taken passive that
//     gives an attribute, and the gear (Path of Building shows the same sums). Skill gems
//     and socketed supports need attributes too: what they need is worked out in attributes.mjs
//     and handed in as `gemNeeds`, so a swap that would drop an attribute under one is blocked.
import { missingSupports, replacedSkills, withDefaults } from './advisor.mjs';
import { rarityOf, totals } from './character.mjs';
import { stackableNamed } from './stackables.mjs';

// The most of each resistance the game counts (Path of Building's game data, Data/Misc.lua,
// "base_maximum_all_resistances_%"). stash.mjs holds the same number and passes it in; this is the
// default for a caller that does not.
const CAP = 75;

const ATTR = { Strength: 'str', Dexterity: 'dex', Intelligence: 'int' };
const ATTR_WORD = { str: 'Strength', dex: 'Dexterity', int: 'Intelligence' };
const avg = (text) => { const m = /(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/.exec(String(text || '')); return m ? (Number(m[1]) + Number(m[2])) / 2 : 0; };
const num = (text) => { const m = /-?\d+(?:\.\d+)?/.exec(String(text || '').replace(/,/g, '')); return m ? Number(m[0]) : 0; };
const round = (n) => Math.round(n * 10) / 10;

// What one modifier line gives in attributes, or null when it gives none. `choice` is the attribute
// picked on a passive that reads "+5 to any Attribute".
export function attributesOf(line, choice = null) {
  let m;
  if ((m = /^\+(\d+) to (Strength|Dexterity|Intelligence)$/.exec(line))) return { [ATTR[m[2]]]: Number(m[1]) };
  if ((m = /^\+(\d+) to (Strength|Dexterity|Intelligence) and (Strength|Dexterity|Intelligence)$/.exec(line))) return { [ATTR[m[2]]]: Number(m[1]), [ATTR[m[3]]]: Number(m[1]) };
  if ((m = /^\+(\d+) to all Attributes$/.exec(line))) return { str: Number(m[1]), dex: Number(m[1]), int: Number(m[1]) };
  if ((m = /^\+(\d+) to any Attribute$/.exec(line))) return choice && ATTR[choice] ? { [ATTR[choice]]: Number(m[1]) } : { unknown: Number(m[1]) };
  return null;
}
const mentionsAttribute = (line) => /\b(Strength|Dexterity|Intelligence|Attributes?)\b/.test(line) && !/Requires|requirement/i.test(line);

const linesOf = (item) => [...(item.enchant || []), ...(item.implicit || []), ...(item.rune || []), ...(item.explicit || [])];
const propsOf = (item) => (Array.isArray(item.properties) ? Object.fromEntries(item.properties.map((p) => [p.name, p.value])) : item.properties || {});
const needsOf = (item) => { const r = item.requirements || {}; return { level: r.level ?? item.requiredLevel ?? null, str: r.str ?? null, dex: r.dex ?? null, int: r.int ?? null }; };
const nameOf = (item) => item.name || item.base;

// Strength, Dexterity and Intelligence as worked out: class start, taken passives, gear and jewels.
// `unread` are lines that name an attribute in a way this does not add up (a percentage, say): with
// any of those the totals are a floor, and the page says so.
export function attributeTotals(character, tree) {
  const cls = (tree?.classes || []).find((c) => c.name === character?.class);
  if (!cls?.base) return null;
  const parts = { start: { ...cls.base }, tree: { str: 0, dex: 0, int: 0 }, gear: { str: 0, dex: 0, int: 0 } };
  const unread = [];
  let unchosen = 0;
  const add = (into, got) => { for (const k of ['str', 'dex', 'int']) into[k] += got[k] || 0; unchosen += got.unknown || 0; };
  const choices = character.passives?.attributeChoices || {};
  for (const id of character.passives?.allocated || []) {
    for (const line of tree.nodes?.[id]?.[4] || []) {
      const got = attributesOf(line, choices[id]);
      if (got) add(parts.tree, got);
      else if (mentionsAttribute(line)) unread.push(line);
    }
  }
  const worn = [...(character.equipment || []).filter((i) => !i.slot.startsWith('flask') && !i.slot.startsWith('charm')), ...(character.jewels || [])];
  for (const line of [...worn.flatMap(linesOf), ...(character.passives?.questRewards || [])]) {
    const got = attributesOf(line);
    if (got) add(parts.gear, got);
    else if (mentionsAttribute(line)) unread.push(line);
  }
  const total = Object.fromEntries(['str', 'dex', 'int'].map((k) => [k, parts.start[k] + parts.tree[k] + parts.gear[k]]));
  return { ...total, parts, unread, unchosen, how: `Calculated from your class, passives and gear. Your character sheet in game is the final word.` };
}

// Every number of one item the ledger compares, and the lines those numbers came from.
export function itemNumbers(item) {
  const n = { life: 0, fire: 0, cold: 0, lightning: 0, chaos: 0, movementSpeed: 0, spirit: 0, str: 0, dex: 0, int: 0, added: 0 };
  const used = new Set();
  for (const line of linesOf(item)) {
    let m;
    const got = attributesOf(line);
    if (got && !got.unknown) { for (const k of ['str', 'dex', 'int']) n[k] += got[k] || 0; used.add(line); }
    else if ((m = /^\+(\d+) to maximum Life$/.exec(line))) { n.life += Number(m[1]); used.add(line); }
    else if ((m = /^\+(\d+)% to (Fire|Cold|Lightning|Chaos) Resistance$/.exec(line))) { n[m[2].toLowerCase()] += Number(m[1]); used.add(line); }
    else if ((m = /^\+(\d+)% to all Elemental Resistances$/.exec(line))) { for (const k of ['fire', 'cold', 'lightning']) n[k] += Number(m[1]); used.add(line); }
    else if ((m = /^\+(\d+)% to (Fire|Cold|Lightning) and (Fire|Cold|Lightning) Resistances$/.exec(line))) { n[m[2].toLowerCase()] += Number(m[1]); n[m[3].toLowerCase()] += Number(m[1]); used.add(line); }
    else if ((m = /^(\d+)% increased Movement Speed$/.exec(line))) { n.movementSpeed += Number(m[1]); used.add(line); }
    else if ((m = /^\+(\d+) to Spirit$/.exec(line))) { n.spirit += Number(m[1]); used.add(line); }
    else if ((m = /^Adds (\d+) to (\d+) \w+ [Dd]amage to Attacks$/.exec(line))) { n.added += (Number(m[1]) + Number(m[2])) / 2; used.add(line); }
  }
  // The item's own numbers, from its property lines: a weapon's damage, a piece's defences, what a
  // flask gives. A weapon's "increased Physical Damage" and "Adds x to y" lines are already in its
  // damage, so they are counted as covered and not shown a second time.
  const p = propsOf(item);
  const dmg = { phys: avg(p['Physical Damage']), ele: avg(p['Fire Damage']) + avg(p['Cold Damage']) + avg(p['Lightning Damage']) + avg(p['Elemental Damage']), chaos: avg(p['Chaos Damage']) };
  const w = { phys: dmg.phys, ele: dmg.ele, hit: dmg.phys + dmg.ele + dmg.chaos, aps: num(p['Attacks per Second']), crit: num(p['Critical Hit Chance']), reload: num(p['Reload Time']) };
  if (w.hit) for (const line of linesOf(item)) if (/^\d+% increased Physical Damage$|^Adds \d+ to \d+ \w+ Damage$/.test(line)) used.add(line);
  const d = { armour: num(p.Armour), evasion: num(p['Evasion Rating']), es: num(p['Energy Shield']) };
  if (d.armour || d.evasion || d.es) for (const line of linesOf(item)) if (/^\+\d+ to (Armour|Evasion Rating|maximum Energy Shield)$|^\d+% increased (Armour|Evasion Rating|Energy Shield|Armour and Evasion|Armour and Energy Shield|Evasion and Energy Shield|Armour, Evasion and Energy Shield)$/.test(line)) used.add(line);
  const recovers = item.recovers?.amount || num(Object.keys(p).find((k) => /^Recovers /.test(k)) || (Array.isArray(item.properties) ? item.properties.map((x) => x.name).find((x) => /^Recovers /.test(x)) : ''));
  return { ...n, ...w, ...d, recovers, used };
}

// The ledger's rows, in the order they are read: the piece's own numbers first, then what it adds
// to the character. `total` rows carry the character's number before and after.
const ROWS = [
  ['hit', 'Damage per hit', '', 'own'], ['phys', 'Physical damage', '', 'own'], ['ele', 'Elemental damage', '', 'own'], ['aps', 'Attacks per second', '', 'own'], ['crit', 'Critical hit chance', '%', 'own'],
  ['armour', 'Armour', '', 'own'], ['evasion', 'Evasion', '', 'own'], ['es', 'Energy shield', '', 'own'], ['recovers', 'Recovers per use', '', 'own'],
  ['life', 'Maximum life', '', 'total'], ['fire', 'Fire resistance', '%', 'total'], ['cold', 'Cold resistance', '%', 'total'], ['lightning', 'Lightning resistance', '%', 'total'], ['chaos', 'Chaos resistance', '%', 'total'],
  ['movementSpeed', 'Movement speed', '%', 'total'], ['spirit', 'Spirit', '', 'total'], ['added', 'Added damage to attacks', '', 'own'],
  ['str', 'Strength', '', 'total'], ['dex', 'Dexterity', '', 'total'], ['int', 'Intelligence', '', 'total'],
];
const TOTAL_KEY = { str: 'strength', dex: 'dexterity', int: 'intelligence' };

// What wearing `item` in `slot` instead of what is there changes. `character` is as the player is now.
export function compare(item, worn, character, attributes, slot, cap = CAP, gemNeeds = []) {
  const a = itemNumbers(item);
  const b = worn ? itemNumbers(worn) : itemNumbers({});
  const now = totals(character);
  const ledger = [];
  for (const [id, label, unit, kind] of ROWS) {
    const [to, from] = [round(a[id] || 0), round(b[id] || 0)];
    if (!to && !from) continue;
    const row = { id, label, unit, from, to, delta: round(to - from), tone: to > from ? 'gain' : to < from ? 'loss' : 'same' };
    if (kind === 'total') {
      const base = ['str', 'dex', 'int'].includes(id) ? attributes?.[id] ?? null : now[TOTAL_KEY[id] || id];
      if (base !== null && base !== undefined) row.total = { now: base, after: round(base + row.delta), ...(['fire', 'cold', 'lightning', 'chaos'].includes(id) ? { cap } : {}) };
    }
    ledger.push(row);
  }
  // The lines no number above covers: what the player would gain and lose, word for word.
  const [mine, theirs] = [linesOf(worn || {}), linesOf(item)];
  const gains = theirs.filter((l) => !a.used.has(l) && !mine.includes(l));
  const loses = mine.filter((l) => !b.used.has(l) && !theirs.includes(l));

  const cautions = [];
  const need = needsOf(item);
  if (need.level && need.level > character.level) cautions.push({ tone: 'block', text: `It needs level ${need.level}. You are level ${character.level}.` });
  for (const k of item.unmet || []) if (k !== 'level') cautions.push({ tone: 'block', text: `The game marked its ${ATTR_WORD[k]} requirement as not met when you copied it.` });
  if (attributes) {
    // Every piece worn after the swap, the new one included, against the attributes after it.
    const after = Object.fromEntries(['str', 'dex', 'int'].map((k) => [k, attributes[k] + (a[k] || 0) - (b[k] || 0)]));
    const pieces = [...character.equipment.filter((i) => i.slot !== slot), { ...item, slot }];
    for (const k of ['str', 'dex', 'int']) {
      const short = pieces.map((i) => ({ i, n: needsOf(i)[k] || 0 })).filter((x) => x.n > after[k]).sort((x, y) => y.n - x.n)[0];
      if (!short) continue;
      const own = short.i.slot === slot;
      cautions.push({ tone: 'block', text: own ? `It needs ${short.n} ${ATTR_WORD[k]}. You would have ${after[k]}.` : `${ATTR_WORD[k]} would fall to ${after[k]}, and your ${nameOf(short.i)} needs ${short.n}.` });
    }
    // A skill gem or the player's support gems the player meets now and would not after the swap. A need the
    // highest attribute meets (Adaptive Capability) is held against the highest after the swap.
    const top = (set) => Math.max(set.str, set.dex, set.int);
    const said = new Set();
    for (const n of gemNeeds.slice().sort((x, y) => y.need - x.need)) {
      const [was, now] = n.attr === 'highest' ? [top(attributes), top(after)] : [attributes[n.attr], after[n.attr]];
      if (said.has(n.attr) || n.need > was || n.need <= now) continue; // met now, and not after
      said.add(n.attr);
      cautions.push({ tone: 'block', text: `${n.attr === 'highest' ? `Your highest attribute` : ATTR_WORD[n.attr]} would fall to ${now}, and ${n.what} needs ${n.need}.` });
    }
  }
  for (const row of ledger) {
    if (!row.total || !['life', 'fire', 'cold', 'lightning', 'chaos', 'movementSpeed'].includes(row.id)) continue;
    // A total that falls is in the ledger's own row, in red: it is not said again here.
    if (row.total.cap && row.total.after > row.total.cap && row.delta > 0) cautions.push({ tone: 'note', text: `${row.label} would be ${row.total.after}%. The game counts ${row.total.cap}% at most, so ${row.total.after - Math.max(row.total.cap, row.total.now)}% of it does nothing.` });
  }
  // Clean: every number is as good or better and no line is lost. Anything else is a trade, and the
  // page shows it as one, whatever the guide's ranking says of it.
  const clean = ledger.every((r) => r.tone !== 'loss') && !loses.length;
  return { ledger, gains, loses, cautions, clean, blocked: cautions.some((c) => c.tone === 'block') };
}

// One kept item as the view shows it beside the worn piece.
function candidateView(pick, entry, worn, character, attributes, slot, cap, gemNeeds) {
  const item = entry.parsed;
  const c = compare(item, worn, character, attributes, slot, cap, gemNeeds);
  if (pick.mayBeGone) c.cautions.push({ tone: 'note', text: `May have moved. ${pick.mayBeGone}` });
  return {
    key: pick.key, name: item.name || '', base: item.base, rarity: item.rarity, itemClass: item.itemClass, unidentified: !!item.unidentified,
    properties: propsOf(item), requirements: needsOf(item), itemLevel: item.itemLevel || null,
    lines: { enchant: item.enchant || [], implicit: item.implicit || [], rune: item.rune || [], explicit: item.explicit || [], crafted: item.crafted || [] },
    place: pick.place, lastSeen: pick.lastSeen, via: pick.via, verdict: pick.verdict, headline: pick.headline, reasons: pick.reasons, source: pick.source,
    wear: pick.wear === slot, ...c,
  };
}

// Which of a rune's lines apply in this slot: the general one for weapons or armour, and the one
// for the piece's own kind. The game's data writes them as "Weapon: ...", "Helmet: ...".
const RUNE_WHERE = { helmet: ['Armour', 'Helmet'], body: ['Armour', 'Body armour'], gloves: ['Armour', 'Gloves'], boots: ['Armour', 'Boots'] };
function runeWhere(slot, worn) {
  if (RUNE_WHERE[slot]) return RUNE_WHERE[slot];
  const kind = String(Array.isArray(worn.properties) ? worn.properties[0]?.name : '').toLowerCase();
  if (slot === 'offHand') return ['Armour', /buckler/.test(kind) ? 'Buckler' : /focus/.test(kind) ? 'Focus' : 'Shield'];
  if (/wand/.test(kind)) return ['Wand', 'Caster'];
  if (/staff/.test(kind) && !/quarter/.test(kind)) return ['Staff', 'Caster'];
  if (/sceptre/.test(kind)) return ['Sceptre', 'Caster'];
  const own = { bow: 'Bow', quarterstaff: 'Quarterstaff', spear: 'Spear', 'one hand mace': 'One hand mace', 'two hand mace': 'Two hand mace', talisman: 'Talisman' }[kind];
  return ['Weapon', ...(own ? [own] : [])];
}

// What the player holds that would improve the piece the player wears: a rune for an empty socket, and the currency
// the guide says to spend on this slot.
// Whether a currency rule's `when` holds for the piece worn. A guide's notes.json writes it beside the
// rule: { rarity, modifiersBelow, socketsBelow, base }. No `when` means the rule always applies.
// The game lets a rare hold six modifiers (Path of Building, Classes/Item.lua, the affix limit), so
// a rule for a currency that adds one gives modifiersBelow 6.
function applies(when, worn) {
  if (!when) return true;
  if (when.rarity && ![].concat(when.rarity).includes(worn.rarity)) return false;
  if (when.base && worn.base !== when.base) return false;
  if (when.modifiersBelow !== undefined && (worn.explicit || []).length >= when.modifiersBelow) return false;
  if (when.socketsBelow !== undefined && (worn.sockets || []).length >= when.socketsBelow) return false;
  return true;
}

function improvements(slot, worn, held, notes, level) {
  const out = [];
  const empty = (worn.sockets || []).length - (worn.socketed || []).length;
  if (empty > 0) {
    const where = runeWhere(slot, worn);
    const runes = held.filter((e) => stackableNamed(e.parsed.base)?.class === 'Augment').map((e) => {
      const does = stackableNamed(e.parsed.base).does.map((l) => { const [w, ...rest] = l.split(': '); return where.includes(w) ? rest.join(': ') : null; }).filter(Boolean);
      return does.length ? { key: e.key, name: e.parsed.base, count: e.parsed.stackSize?.have || e.count || 1, place: e.place, does } : null;
    }).filter(Boolean);
    out.push({
      kind: 'socket', source: 'Check', title: `${empty} empty socket${empty > 1 ? 's' : ''}`,
      detail: runes.length ? `You have ${runes.length === 1 ? 'a rune that fits' : 'runes that fit'}. Each line below is the game's own description of what it does in this piece. A rune cannot be taken out again, only replaced.` : `No rune that fits it is known in your stash.`,
      items: runes,
    });
  }
  const spend = Object.entries(notes.currency || {}).filter(([, rule]) => rule.action === `use on ${slot}` && applies(rule.when, worn));
  // The guide's next weapon, when it is close: currency spent on this one is then soon left behind.
  const next = slot === 'weapon' ? (notes.weapon || []).filter((w) => w.fromLevel > level && w.base !== worn.base).sort((a, b) => a.fromLevel - b.fromLevel)[0] : null;
  const soon = next && next.fromLevel - level <= 3 ? `The guide moves you to a ${next.base} at level ${next.fromLevel}, so it is better spent on that one.` : null;
  for (const [name, rule] of spend) {
    const have = held.filter((e) => e.parsed.base === name || e.parsed.base.startsWith(name));
    if (!have.length) continue;
    const count = have.reduce((n, e) => n + (e.parsed.stackSize?.have || e.count || 1), 0);
    out.push({ kind: 'currency', source: rule.source || 'Guide', title: `${name}: you hold ${count}`, detail: rule.why, wait: soon, items: have.map((e) => ({ key: e.key, name: e.parsed.base, count: e.parsed.stackSize?.have || e.count || 1, place: e.place, does: stackableNamed(e.parsed.base)?.does?.slice(0, 1) || [] })) });
  }
  return out;
}

const SLOTS = [
  ['weapon', 'Weapon'], ['offHand', 'Off hand'], ['helmet', 'Helmet'], ['body', 'Body armour'], ['gloves', 'Gloves'], ['boots', 'Boots'], ['belt', 'Belt'],
  ['amulet', 'Amulet'], ['ringLeft', 'Ring (left)'], ['ringRight', 'Ring (right)'], ['flaskLife', 'Life flask'], ['flaskMana', 'Mana flask'],
];

// ---- skill gems ------------------------------------------------------------------------------------
const UNCUT = /^Uncut (Skill|Support|Spirit) Gem(?: \(Level (\d+)\))?$/;
const heldCount = (e) => e.count || 1;

// Which skills an uncut skill gem the player holds can raise now. A gem of level L makes a skill gem of
// level L, and each gem level asks a character level (gemLevels, from the game's skill data). The
// skills are the guide's for the player's level, in the guide's order, leaving out one the guide says not to
// invest in, one another skill has replaced, and an optional one. Each skill takes one gem. The
// highest gem goes to the skill furthest behind, where it gains the most levels.
export function gemPlan(character, bracket, notes, held, gemLevels) {
  notes = withDefaults(notes);
  const uncut = held.map((e) => ({ e, m: UNCUT.exec(e.parsed.base) })).filter((x) => x.m);
  const skillGems = uncut.filter((x) => x.m[1] === 'Skill' && x.m[2]).map((x) => ({ key: x.e.key, name: x.e.parsed.base, level: Number(x.m[2]), count: heldCount(x.e), place: x.e.place, mayBeGone: x.e.mayBeGone || null }))
    .sort((a, b) => b.level - a.level);
  const noLevel = uncut.filter((x) => x.m[1] === 'Skill' && !x.m[2]).reduce((n, x) => n + heldCount(x.e), 0);
  const supports = uncut.filter((x) => x.m[1] === 'Support').map((x) => ({ key: x.e.key, name: x.e.parsed.base, level: x.m[2] ? Number(x.m[2]) : null, count: heldCount(x.e), place: x.e.place }));
  const mine = new Map(character.skills.map((s) => [s.name, s]));
  const wantedSkills = [];
  if (bracket) {
    const replaced = replacedSkills(character, bracket, notes, mine);
    for (const g of bracket.skills.gems) {
      const rule = notes.skills[g.skill] || {};
      if (rule.doNotInvest || rule.optional || replaced.has(g.skill) || !mine.has(g.skill)) continue;
      wantedSkills.push(mine.get(g.skill));
    }
  }
  // The highest gem first, each to the skill it lifts the most levels (the one furthest behind);
  // where two are as far behind, the earlier in the guide's order. One gem a skill.
  const raise = [];
  const taken = new Set();
  const usable = (g, s) => { const needs = gemLevels?.skills?.[s.name]; return !!needs && !!s.level && g.level > s.level && needs[g.level] !== null && needs[g.level] !== undefined && needs[g.level] <= character.level; };
  for (const g of skillGems) {
    for (let n = 0; n < g.count; n++) {
      const s = wantedSkills.filter((x) => !taken.has(x.name) && usable(g, x)).sort((a, b) => a.level - b.level)[0];
      if (!s) break;
      taken.add(s.name);
      raise.push({ skill: s.name, art: s.art || s.icon || null, from: s.level, to: g.level, needsLevel: gemLevels.skills[s.name][g.level], gem: { key: g.key, name: g.name, place: g.place, mayBeGone: g.mayBeGone } });
    }
  }
  // A gem too high for the player's level yet, named once with the level it waits for.
  const waiting = [];
  for (const g of skillGems) {
    const s = wantedSkills.find((x) => gemLevels?.skills?.[x.name]?.[g.level] > character.level && x.level < g.level);
    if (s && !raise.some((r) => r.gem.key === g.key)) waiting.push({ gem: g.name, level: gemLevels.skills[s.name][g.level] });
  }
  const missing = bracket ? missingSupports(character, bracket, notes) : [];
  return {
    raise, waiting,
    supports: { missing, held: supports, count: supports.reduce((n, s) => n + s.count, 0) },
    held: { skill: skillGems.reduce((n, g) => n + g.count, 0) + noLevel, noLevel },
    keep: notes.uncutGems || null,
  };
}

// ---- the whole view --------------------------------------------------------------------------------
// `entries` are the inventory's rows (with their parsed item), `picks` upgradePicks' answer for the
// same rows, `steps` the advice's steps (those that name a slot are shown on it).
export function upgradesView({ character, entries = [], picks = [], steps = [], notes = null, bracket = null, tree = null, gemLevels = null, gemNeeds = [], cap = CAP, now = Date.now() }) {
  if (!character) return null;
  notes = withDefaults(notes);
  const attributes = attributeTotals(character, tree);
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const by = Object.fromEntries(character.equipment.map((i) => [i.slot, i]));
  // What the player holds and does not wear, still thought to be the player's.
  const held = entries.filter((e) => !e.worn && e.place?.kind !== 'sold' && e.place?.kind !== 'gone');
  const slotList = SLOTS.filter(([slot]) => slot !== 'offHand' || by.offHand || !by.weaponSet2).map(([slot, label]) => {
    const worn = by[slot] || null;
    // A pick group lists every slot it covers among its worn pieces, an empty slot included.
    const group = picks.find((g) => g.worn.some((w) => w.slot === slot));
    const view = (c) => (byKey.has(c.key) ? candidateView(c, byKey.get(c.key), worn, character, attributes, slot, cap, gemNeeds) : null);
    const pick = group?.candidates.find((c) => c.wear === slot) || null;
    const swap = pick ? view(pick) : null;
    // The next best, for a look: anything the guide's rules do not call a skip, that is not the
    // pick for this or the other slot of the group.
    const others = (group?.candidates || []).filter((c) => !c.wear && c.verdict !== 'skip' && !c.unidentified).slice(0, 3).map(view).filter(Boolean);
    const improve = worn ? improvements(slot, worn, held, notes, character.level) : [];
    const advice = steps.filter((s) => s.slot === slot).map((s) => ({ title: s.title, detail: s.detail, source: s.source, weight: s.weight }));
    const state = swap ? (swap.blocked ? 'blocked' : swap.clean ? 'swap' : 'trade') : improve.some((i) => i.items?.length) || advice.some((a) => a.weight >= 60) ? 'improve' : worn ? 'fine' : 'empty';
    return { slot, label, worn, state, swap, others, improve, advice };
  });
  // Rarity gear, for roaming when a zone is easy (config altGear.first): how much rarity the player wears now,
  // and for each slot the piece the player holds with the most of it that the player could put on, with what the
  // swap changes besides (the same ledger a pick is shown with). Armour and jewellery only: a
  // weapon with rarity would take the build's weapon's place.
  const rarity = (() => {
    const slots = [];
    const taken = new Set();
    for (const [slot, label] of SLOTS) {
      if (['weapon', 'offHand', 'flaskLife', 'flaskMana'].includes(slot)) continue;
      const kind = slot.startsWith('ring') ? 'ring' : slot;
      const wornHere = by[slot] || null;
      const have = wornHere ? rarityOf(linesOf(wornHere)) : 0;
      const best = held.filter((e) => e.slot === kind && !taken.has(e.key) && !e.parsed.unidentified && rarityOf(e.parsed) > have)
        .map((e) => ({ e, found: rarityOf(e.parsed), c: compare(e.parsed, wornHere, character, attributes, slot, cap, gemNeeds) }))
        .filter((x) => !x.c.blocked).sort((a, b) => b.found - a.found || (nameOf(a.e.parsed) < nameOf(b.e.parsed) ? -1 : 1))[0];
      if (!best) continue;
      taken.add(best.e.key);
      const said = (row) => `${Math.abs(row.delta)}${row.unit} ${row.label.toLowerCase()}`;
      const other = (l) => !/Rarity of Items found$/.test(l);
      slots.push({
        slot, label, key: best.e.key, name: nameOf(best.e.parsed), itemRarity: best.e.parsed.rarity, found: best.found, gain: best.found - have, worn: wornHere ? nameOf(wornHere) : null,
        loses: [...best.c.ledger.filter((r) => r.tone === 'loss').map(said), ...best.c.loses.filter(other)],
        gains: [...best.c.ledger.filter((r) => r.tone === 'gain').map(said), ...best.c.gains.filter(other)],
      });
    }
    const worn = rarityOf(character.equipment.filter((i) => !/^(flask|charm)/.test(i.slot)).flatMap(linesOf));
    return { worn, slots, most: slots.reduce((n, s) => n + s.gain, 0) };
  })();
  const charms = { worn: character.equipment.filter((i) => i.slot.startsWith('charm')), held: held.filter((e) => e.parsed.itemClass === 'Charms').map((e) => ({ key: e.key, name: e.parsed.name || e.parsed.base, base: e.parsed.base, place: e.place, lines: linesOf(e.parsed) })) };
  const gems = gemPlan(character, bracket, notes, held, gemLevels);
  const swaps = slotList.filter((s) => s.state === 'swap' || s.state === 'trade');
  const blocked = slotList.filter((s) => s.state === 'blocked');
  // Every clean swap taken together: the character's numbers before and after, and whether the
  // attributes still carry everything worn.
  const all = (() => {
    if (!swaps.length) return null;
    const delta = {};
    for (const s of swaps) for (const row of s.swap.ledger) if (row.total) delta[row.id] = round((delta[row.id] || 0) + row.delta);
    const nowTotals = totals(character);
    const rows = ROWS.filter(([id, , , kind]) => kind === 'total' && delta[id]).map(([id, label, unit]) => {
      const base = ['str', 'dex', 'int'].includes(id) ? attributes?.[id] ?? null : nowTotals[TOTAL_KEY[id] || id];
      return base === null ? null : { id, label, unit, now: base, after: round(base + delta[id]), delta: delta[id], tone: delta[id] > 0 ? 'gain' : 'loss', ...(['fire', 'cold', 'lightning', 'chaos'].includes(id) ? { cap } : {}) };
    }).filter(Boolean);
    const cautions = [];
    if (attributes) {
      const after = Object.fromEntries(['str', 'dex', 'int'].map((k) => [k, attributes[k] + (delta[k] || 0)]));
      const pieces = [...character.equipment.filter((i) => !swaps.some((s) => s.slot === i.slot)), ...swaps.map((s) => ({ name: s.swap.name, base: s.swap.base, requirements: s.swap.requirements }))];
      for (const k of ['str', 'dex', 'int']) {
        const short = pieces.map((i) => ({ i, n: needsOf(i)[k] || 0 })).filter((x) => x.n > after[k]).sort((x, y) => y.n - x.n)[0];
        if (short) cautions.push({ tone: 'block', text: `Taken together, ${ATTR_WORD[k]} would be ${after[k]}, and ${nameOf(short.i)} needs ${short.n}. Make the swaps one at a time and stop when a piece turns red.` });
      }
    }
    return { rows, cautions };
  })();
  const oldest = swaps.map((s) => s.swap.lastSeen).filter(Boolean).sort()[0] || null;
  return {
    computedAt: new Date(now).toISOString(),
    character: character.name, level: character.level, syncedAt: character.fetchedAt || null,
    attributes, slots: slotList, charms, gems,
    rarity,
    summary: {
      swaps: swaps.length, clean: swaps.filter((s) => s.state === 'swap').length, trades: swaps.filter((s) => s.state === 'trade').length, blocked: blocked.length, improve: slotList.filter((s) => s.state === 'improve').length, gems: gems.raise.length,
      total: swaps.length + blocked.length + slotList.filter((s) => s.state === 'improve').length + gems.raise.length,
      all, oldestRead: oldest, mayBeGone: swaps.filter((s) => s.swap.cautions.some((c) => /^May be gone/.test(c.text))).length,
    },
  };
}
