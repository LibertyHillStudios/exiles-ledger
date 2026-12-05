// Which attribute to pick on a "+5 to any Attribute" passive, and why.
//
// There is no score and no exchange rate between Strength, Dexterity and Intelligence. One
// principle: pick the attribute the player will run short of first. In order:
//
//   1. Short now, for something the player uses (worn gear, a skill gem at its present level, the player's socketed
//      support gems): the largest shortfall.
//   2. Short before the look-ahead ends: with a guide, the guide's skills the player holds at every gem
//      level a character of the bracket's last level can reach, the supports the guide's setup
//      still wants, and the guide's weapon when the player does not wear that base yet. Without a guide,
//      the skills the player holds one gem level ahead (this project's own choice of horizon, said on the
//      page). The attribute that comes up short soonest.
//   3. Nothing short: the attribute with the least to spare, because it is the first a gear change
//      or a gem level would break. The next bracket (a respec such as the level 52 swap) is
//      looked at first: if its tree's attribute nodes cannot cover what its setup needs, a node
//      that stays in that tree takes the attribute that would be short there.
//   4. Nothing the player uses asks for an attribute: say so, and what a point of each one gives.
//
// Where the numbers come from (Path of Building, the copy this project reads its data from):
//   - a skill gem's requirement: Modules/CalcTools.lua, calcLib.getGemStatRequirement, with the
//     gem's shares from Data/Gems.lua and the character level each gem level asks;
//   - 5 of its colour's attribute for every socketed support gem, added up over every skill:
//     Modules/CalcSetup.lua, the "Support Gems" row of the requirements table;
//   - "Equipment and Skill Gems have N% reduced Attribute Requirements" and the Gemling's Adaptive
//     Capability: Modules/CalcPerform.lua, "Process attribute requirements";
//   - what a point gives (2 Life, 6 Accuracy, 2 Mana): Modules/CalcPerform.lua, "Add attribute
//     bonuses", and Modules/Data.lua, AccuracyPerDexBase.
// The player's totals are worked out, not read (attributeTotals in upgrades.mjs).
import { missingSupports, replacedSkills, withDefaults } from './advisor.mjs';
import { attributeTotals, attributesOf } from './upgrades.mjs';

const KEYS = ['str', 'dex', 'int'];
export const WORD = { str: 'Strength', dex: 'Dexterity', int: 'Intelligence' };
const KEY = { Strength: 'str', Dexterity: 'dex', Intelligence: 'int' };
// What one point gives besides meeting requirements.
const GIVES = { str: { per: 2, what: 'maximum Life' }, dex: { per: 6, what: 'Accuracy' }, int: { per: 2, what: 'maximum Mana' } };
const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0] || '');
const nameOf = (item) => item.name || item.base;
// A base's own requirements. `bases` is wording.json's table, or the reader's index of it (a Map
// keyed by the name in small letters).
const baseReq = (bases, name) => (bases instanceof Map ? bases.get(String(name || '').toLowerCase()) : bases?.[name])?.req || null;

// What a skill gem asks of one attribute. `level` is the character level its gem level asks,
// `share` the gem's share for that attribute (0, 50 or 100 in the game's data).
export function gemRequirement(level, share, isSupport = false) {
  if (!share || isSupport) return 0;
  const req = Math.floor((5 + (level - 3) * 1.7) * (share / 100) ** 0.9 + 0.5) + 4;
  return req < 8 ? 0 : req;
}

// The passives and worn lines that change requirements for this character.
export function requirementRules(character, tree) {
  let inc = 0;
  let highest = false;
  const other = [];
  const scan = (line, passive) => {
    let m;
    if ((m = /^Equipment and Skill Gems have (\d+)% (reduced|increased) Attribute Requirements$/.exec(line))) inc += (m[2] === 'reduced' ? -1 : 1) * Number(m[1]);
    else if (/^Attribute Requirements of Gems can be satisi?fied by your highest Attribute$/.test(line)) highest = true;
    else if (passive && /Attribute [Rr]equirements/.test(line)) other.push(line);
  };
  for (const id of character.passives?.allocated || []) for (const line of tree?.nodes?.[id]?.[4] || []) scan(line, true);
  for (const item of [...(character.equipment || []), ...(character.jewels || [])]) for (const line of [...(item.implicit || []), ...(item.explicit || []), ...(item.rune || []), ...(item.enchant || [])]) scan(line, false);
  return { inc, multiplier: Math.max(0, 1 + inc / 100), highest, other };
}

// What a skill gem needs at a character level, after the character's requirement passives.
function gemNeeds(name, level, gems, rules) {
  const shares = gems?.shares?.[name];
  if (!shares || level === null || level === undefined) return null;
  return Object.fromEntries(KEYS.map((k, i) => [k, Math.floor(gemRequirement(level, shares[i]) * rules.multiplier)]));
}
const levelFor = (gems, name, gemLevel) => gems?.skills?.[name]?.[gemLevel] ?? null;
const gemSkills = (character) => (character.skills || []).filter((s) => s.group === 'SkillSlots');

// Support gems by the attribute each asks 5 of. Names the data does not know are left out.
function supportCount(names, gems) {
  const n = { str: 0, dex: 0, int: 0 };
  for (const name of names) { const k = gems?.supports?.[name]; if (k) n[k] += 1; }
  return n;
}

// A guide rule's level range is held against the first level of the bracket in use, not the
// character's level: a character past 52 who has not made the swap is still on the old setup.
const inRange = (rule, bracket) => {
  const from = bracket?.levels?.from ?? Infinity;
  return (rule.fromLevel === undefined || from >= rule.fromLevel) && (rule.untilLevel === undefined || from <= rule.untilLevel);
};

// The guide's stated reason for picking `attr`, and whether it still holds for this character:
// the skill it is for must be in the bracket's setup and not replaced by another.
function guideReason(attr, bracket, notes, replaced) {
  const rule = (notes.attributes?.picks || []).find((r) => r.attribute === attr && inRange(r, bracket));
  if (!rule) return { rule: null, holds: false, lapsed: null };
  if (!rule.forSkill) return { rule, holds: true, lapsed: null };
  const gone = replaced.get(rule.forSkill);
  if (gone) return { rule, holds: false, lapsed: `${gone.by} has taken the place of ${rule.forSkill} for you, so that reason no longer holds.` };
  if (!bracket.skills.gems.some((g) => g.skill === rule.forSkill)) return { rule, holds: false, lapsed: `The guide's ${bracket.title} setup no longer uses ${rule.forSkill}, so that reason no longer holds.` };
  return { rule, holds: true, lapsed: null };
}

// The bracket after the one in use: the swap that is waiting, else the next one with levels.
function nextBracket(build, bracket, swapWaiting) {
  if (swapWaiting) return swapWaiting;
  const at = build.brackets.indexOf(bracket);
  const next = at < 0 ? null : build.brackets[at + 1];
  return next?.levels ? next : null;
}

// What the next bracket's setup needs on its first level, and whether its tree's attribute nodes
// can cover it: what the class starts with, the gear worn now, every fixed attribute line on that
// tree and the picks the player keeps (attribute nodes the player has taken that stay in it), against the nodes
// still free to choose.
function lookLater({ character, notes, tree, gems, bases, rules, totals, next }) {
  const level = next.levels.from;
  const mine = new Map(character.skills.map((s) => [s.name, s]));
  const replaced = replacedSkills(character, next, notes, mine);
  const most = Object.fromEntries(KEYS.map((k) => [k, { need: 0, what: null }]));
  const raise = (k, need, what) => { if (need > most[k].need) most[k] = { need, what }; };
  const counted = next.skills.gems.filter((g) => !replaced.has(g.skill) && (!notes.skills[g.skill]?.optional || mine.has(g.skill)));
  for (const g of counted) {
    const table = gems?.skills?.[g.skill] || [];
    let top = 0;
    for (let l = 1; l < table.length; l++) if (table[l] !== null && table[l] <= level) top = l;
    // A skill the guide says not to invest in stays at the level the player holds it at.
    if (notes.skills[g.skill]?.doNotInvest) top = mine.get(g.skill)?.level || 0;
    const needs = top ? gemNeeds(g.skill, table[top], gems, rules) : null;
    if (needs) for (const k of KEYS) raise(k, needs[k], `${g.skill} at gem level ${top}`);
  }
  const sup = supportCount(counted.flatMap((g) => g.supports || []), gems);
  for (const k of KEYS) if (sup[k]) raise(k, sup[k] * 5, `the setup's ${sup[k]} ${WORD[k]} support gem${sup[k] > 1 ? 's' : ''} (5 each)`);
  for (const slot of ['weapon', 'weaponSet2']) {
    const base = next.equipment?.slots?.[slot]?.name;
    const req = baseReq(bases, base);
    if (req) for (const k of KEYS) raise(k, Math.floor((req[k] || 0) * rules.multiplier), `the guide's ${base}`);
  }
  // The tree: fixed attribute lines, the attribute nodes the player keeps, and the ones still free.
  const fixed = { str: 0, dex: 0, int: 0 };
  const kept = { str: 0, dex: 0, int: 0 };
  const taken = new Set(character.passives.allocated);
  const choices = character.passives.attributeChoices || {};
  let nodes = 0; let free = 0; let keptNodes = 0; let amount = 5;
  for (const id of next.passives.main || []) {
    for (const line of tree.nodes[id]?.[4] || []) {
      const got = attributesOf(line);
      if (!got) continue;
      if (got.unknown) {
        nodes += 1; amount = got.unknown;
        const k = taken.has(id) ? KEY[choices[id]] : null;
        if (k) { kept[k] += got.unknown; keptNodes += 1; } else free += 1;
      } else for (const k of KEYS) fixed[k] += got[k] || 0;
    }
  }
  const base = Object.fromEntries(KEYS.map((k) => [k, totals.parts.start[k] + totals.parts.gear[k] + fixed[k]]));
  const uncovered = Object.fromEntries(KEYS.map((k) => [k, Math.max(0, most[k].need - base[k] - kept[k])]));
  const nodesNeeded = KEYS.reduce((n, k) => n + Math.ceil(uncovered[k] / amount), 0);
  const covered = nodesNeeded <= free;
  // With every pick made again from nothing (each kept one refunded): the most the tree can do.
  const fromNothing = KEYS.reduce((n, k) => n + Math.ceil(Math.max(0, most[k].need - base[k]) / amount), 0);
  const asks = KEYS.filter((k) => most[k].need).sort((a, b) => most[b].need - most[a].need);
  const top = asks[0];
  const pieces = [`${character.level >= level ? `When you move to the guide's ${next.title} setup` : `Coming at level ${level} (the guide's ${next.title} setup)`}${top ? `: ${most[top].need} ${WORD[top]} is needed for ${most[top].what}` : ''}${asks.length > 1 ? `, and it needs ${list(asks.slice(1).map((k) => `${most[k].need} ${WORD[k]}`))}` : ''}.`];
  const have = `With what a ${character.class} starts with, the gear you wear now${keptNodes ? ` and the ${keptNodes} you have already picked` : ''}`;
  if (!top) pieces.push('Nothing in it asks for an attribute.');
  else if (covered && !nodesNeeded) pieces.push(`${have}, you already have enough for all of it.`);
  else if (covered) pieces.push(`Its tree has ${nodes} attribute nodes. ${have}, ${nodesNeeded} of the ${free} still to pick cover all of it, so nothing needs saving for it now.`);
  else if (fromNothing <= nodes) pieces.push(`Its tree has ${nodes} attribute nodes. ${have}, the ${free} still to pick cannot cover all of it (it would take ${nodesNeeded}): some of the picks you keep will need changing then, and refunding a passive point costs gold.`);
  else pieces.push(`Its tree has ${nodes} attribute nodes, and ${have.replace(/^W/, 'w')}, even all ${nodes} cannot cover it (it would take ${fromNothing}): the rest has to come from gear.`);
  return { level, title: next.title, needs: most, base, kept, uncovered, nodes, free, keptNodes, nodesNeeded, covered, text: pieces.join(' '), stays: new Set((next.passives.main || []).map(Number)) };
}

// The plan. `gems` is companion/data/gemlevels.json, `bases` wording.json's bases. `bracket` and
// `swapWaiting` are activeBracket's answer, or null with no guide. `path` is the passive plan's
// order (advice.passives.order), for the next attribute node on the player's way.
export function attributePlan({ character, tree, gems = null, bases = null, build = null, notes = null, bracket = null, swapWaiting = null, path = [] }) {
  if (!character) return null;
  notes = withDefaults(notes);
  const totals = attributeTotals(character, tree);
  if (!totals) return { known: false, why: `Attribute totals are not known for the ${character.class}: the tree data has no starting attributes for it.` };
  const have = Object.fromEntries(KEYS.map((k) => [k, totals[k]]));
  const rules = requirementRules(character, tree);
  const topAttr = KEYS.slice().sort((a, b) => have[b] - have[a])[0];
  const guided = !!(build && bracket);
  const mine = new Map(character.skills.map((s) => [s.name, s]));
  const replaced = guided ? replacedSkills(character, bracket, notes, mine) : new Map();

  // ---- every need, with what asks it and when ------------------------------------------------------
  const needs = [];
  const add = (attr, need, what, kind, when, at, skill = null) => {
    if (!need) return;
    // Adaptive Capability: a gem's requirement is met by the highest attribute, whichever it is.
    const via = skill && rules.highest;
    needs.push({ attr: via ? topAttr : attr, need, what: skill ? `${skill} ${what}` : what, kind, when, at, ...(skill ? { skill, tail: what } : {}), ...(via ? { highest: true, asked: attr } : {}) });
  };
  for (const item of character.equipment || []) {
    const r = item.requirements || {};
    for (const k of KEYS) add(k, r[k] || 0, `your ${nameOf(item)}`, 'gear', 'now', character.level);
  }
  const notCounted = [];
  const noData = [];
  const horizonLevel = guided ? Math.max(bracket.levels?.to ?? character.level, character.level) : null;
  for (const s of gemSkills(character)) {
    const reqLevel = s.requiredLevel ?? levelFor(gems, s.name, s.level);
    const now = gemNeeds(s.name, reqLevel, gems, rules);
    if (!now) { if (!gems?.shares?.[s.name]) noData.push(s.name); continue; }
    const gone = replaced.get(s.name);
    if (gone) {
      const asks = KEYS.filter((k) => now[k]).map((k) => ({ attr: k, need: now[k], short: Math.max(0, now[k] - (rules.highest ? have[topAttr] : have[k])) }));
      notCounted.push({ skill: s.name, level: s.level, by: gone.by, needs: asks, text: `${s.name} (level ${s.level}) is not counted: ${gone.by} has taken its place.${asks.length ? ` It needs ${list(asks.map((a) => `${a.need} ${WORD[a.attr]}`))}${asks.some((a) => a.short) ? `, and you are ${list(asks.filter((a) => a.short).map((a) => `${a.short} ${WORD[a.attr]}`))} short, so the game will not let you use it as it is` : ''}.` : ''}` });
      continue;
    }
    for (const k of KEYS) add(k, now[k], `(level ${s.level})`, 'gem', 'now', character.level, s.name);
    // Ahead: with a guide, its skills at every gem level the bracket's last level can reach; without
    // one, every held skill one gem level on.
    const table = gems?.skills?.[s.name] || [];
    const rule = notes.skills[s.name] || {};
    const inSetup = guided && bracket.skills.gems.some((g) => g.skill === s.name);
    if (guided && (!inSetup || rule.doNotInvest)) continue;
    // A skill the guide replaces later in this bracket is looked at only up to that level.
    const until = guided ? Math.min(horizonLevel, ...Object.values(notes.skills).filter((r) => r.replaces === s.name && r.fromLevel && inRange({ untilLevel: r.untilLevel }, bracket)).map((r) => r.fromLevel - 1)) : null;
    for (let l = (s.level || 0) + 1; l < table.length; l++) {
      if (table[l] === null || (guided ? table[l] > until : l > s.level + 1)) break;
      const then = gemNeeds(s.name, table[l], gems, rules);
      for (const k of KEYS) add(k, then[k], `at gem level ${l}`, 'gem', 'ahead', table[l], s.name);
    }
  }
  const socketed = supportCount(character.skills.flatMap((s) => (s.supports || []).map((x) => x.name)), gems);
  for (const k of KEYS) add(k, socketed[k] * 5, `your ${socketed[k]} ${WORD[k]} support gem${socketed[k] > 1 ? 's' : ''} (5 each)`, 'supports', 'now', character.level);
  if (guided) {
    const wanted = supportCount(missingSupports(character, bracket, notes).map((m) => m.support), gems);
    for (const k of KEYS) if (wanted[k]) add(k, (socketed[k] + wanted[k]) * 5, `your ${WORD[k]} support gems once the guide's ${wanted[k]} more are in (5 each)`, 'supports', 'ahead', character.level);
    const worn = new Set((character.equipment || []).filter((i) => i.slot === 'weapon' || i.slot === 'weaponSet2').map((i) => i.base));
    for (const w of notes.weapon || []) {
      if (w.toLevel < character.level || w.fromLevel > horizonLevel || worn.has(w.base)) continue;
      const req = baseReq(bases, w.base);
      if (req) for (const k of KEYS) add(k, Math.floor((req[k] || 0) * rules.multiplier), `a ${w.base} (the guide's weapon from level ${w.fromLevel})`, 'weapon', 'ahead', Math.max(w.fromLevel, character.level));
    }
  }

  // ---- the ledger: what the player has, the most anything needs, what is to spare ---------------------------
  // Skills that ask the same at the same time are named together ("Explosive Grenade and Gas
  // Grenade at gem level 12").
  const together = (n, all) => {
    if (!n?.skill) return n;
    const same = all.filter((x) => x.skill && x.need === n.need && x.when === n.when && x.at === n.at && x.tail === n.tail).map((x) => x.skill);
    return same.length > 1 ? { ...n, what: `${list(same)} ${n.tail}` } : n;
  };
  const biggest = (rows) => together(rows.slice().sort((a, b) => b.need - a.need || a.at - b.at)[0] || null, rows);
  const ledger = KEYS.map((k) => {
    const all = needs.filter((n) => n.attr === k);
    const now = biggest(all.filter((n) => n.when === 'now'));
    const most = biggest(all);
    // The first need ahead that the player does not meet: the soonest, then the largest.
    const firstShort = together(all.filter((n) => n.when === 'ahead' && n.need > have[k]).sort((a, b) => a.at - b.at || b.need - a.need)[0] || null, all);
    return { attr: k, word: WORD[k], have: have[k], now, most, firstShort, need: most?.need || 0, spare: have[k] - (most?.need || 0), shortNow: now && now.need > have[k] ? now.need - have[k] : 0 };
  });
  const row = Object.fromEntries(ledger.map((r) => [r.attr, r]));

  const next = guided ? nextBracket(build, bracket, swapWaiting) : null;
  const later = next ? lookLater({ character, notes, tree, gems, bases, rules, totals, next }) : null;

  // The worn piece that gives the most of an attribute, when taking it off would leave the player short.
  const leans = (k) => {
    const piece = (character.equipment || []).map((i) => ({ i, n: [...(i.implicit || []), ...(i.explicit || []), ...(i.rune || []), ...(i.enchant || [])].reduce((t, l) => t + (attributesOf(l)?.[k] || 0), 0) })).sort((a, b) => b.n - a.n)[0];
    return piece && piece.n > 0 && piece.n > row[k].spare ? `${piece.n} of your ${WORD[k]} comes from your ${nameOf(piece.i)}: without it you would have ${have[k] - piece.n}.` : null;
  };
  const givesLine = (k) => `5 ${WORD[k]} also gives ${5 * GIVES[k].per} ${GIVES[k].what}.`;
  // A character past the bracket's last level who has not moved on (the swap can wait) is looked
  // at as the player is.
  const horizon = guided
    ? (character.level > (bracket.levels?.to ?? character.level) ? `at level ${character.level}, still on the guide's ${bracket.title} setup` : `through level ${horizonLevel}, the end of the guide's ${bracket.title} setup`)
    : `one gem level ahead on each skill you hold (how far to look is this project's own choice: there is no guide in use)`;
  const general = guided && notes.attributes?.general ? notes.attributes.general : null;
  const ownRule = `This page's own rule: the attribute you will run short of first.`;

  // ---- the pick -------------------------------------------------------------------------------------
  // `stays` is whether the node is in the next bracket's tree (null: not known or no next bracket).
  function pickFor(stays) {
    const shortNow = ledger.filter((r) => r.shortNow).sort((a, b) => b.shortNow - a.shortNow);
    const source = general ? `Guide: attribute nodes are "${general.quote}". ${ownRule}` : ownRule;
    if (shortNow.length) {
      const r = shortNow[0];
      const why = [`You are ${r.shortNow} ${r.word} short now: you have ${r.have}, and ${r.now.need} is needed for ${r.now.what}.${r.now.highest ? ` (With Adaptive Capability a gem counts your highest attribute.)` : ''} The game will not let you use it until you have enough.`];
      if (shortNow.length > 1) why.push(`You are also short of ${list(shortNow.slice(1).map((x) => `${x.shortNow} ${x.word} (${x.now.need} is needed for ${x.now.what})`))}. ${r.word} is the largest gap, so it goes first.`);
      return { attr: r.attr, word: r.word, tier: 1, headline: `Pick ${r.word}`, why, source };
    }
    const ahead = ledger.filter((r) => r.firstShort).sort((a, b) => a.firstShort.at - b.firstShort.at || (b.need - b.have) - (a.need - a.have));
    if (ahead.length) {
      const r = ahead[0];
      const f = r.firstShort;
      const when = f.at > character.level ? `at character level ${f.at}` : `as soon as you make the change`;
      const why = [`${r.word} runs short first: you have ${r.have}, and ${f.need} is needed for ${f.what} ${when}.`];
      if (ahead.length > 1) why.push(`After that: ${list(ahead.slice(1).map((x) => `${x.word} (you have ${x.have}, and ${x.firstShort.need} is needed for ${x.firstShort.what}${x.firstShort.at > character.level ? ` at level ${x.firstShort.at}` : ''})`))}.`);
      return { attr: r.attr, word: r.word, tier: 2, headline: `Pick ${r.word}`, why, source };
    }
    if (!ledger.some((r) => r.need)) {
      return { attr: null, word: null, tier: 4, headline: `Pick any: nothing you use asks for an attribute`, why: [`Nothing you wear or have socketed needs Strength, Dexterity or Intelligence ${guided ? `${horizon}` : 'now, or one gem level ahead'}.`, `What a point gives: Strength ${GIVES.str.per} ${GIVES.str.what}, Dexterity ${GIVES.dex.per} ${GIVES.dex.what}, Intelligence ${GIVES.int.per} ${GIVES.int.what}.`], source: ownRule };
    }
    // Nothing short. A node that stays through a respec its tree cannot cover takes what will be
    // short there; anything else takes the attribute with the least to spare.
    if (later && !later.covered && stays) {
      const k = KEYS.slice().sort((a, b) => later.uncovered[b] - later.uncovered[a])[0];
      return { attr: k, word: WORD[k], tier: 3, headline: `Pick ${WORD[k]}`, why: [`Nothing you use is short of an attribute ${horizon}.`, `This node stays in the guide's ${later.title} tree, and ${WORD[k]} is what that setup will be short of: ${later.needs[k].need} is needed for ${later.needs[k].what}.`], source };
    }
    const order = ledger.slice().sort((a, b) => a.spare - b.spare || (later ? later.uncovered[b.attr] - later.uncovered[a.attr] : 0));
    const r = order[0];
    const tied = order.filter((x) => x.spare === r.spare);
    const spareOf = (x) => `${x.word} ${x.spare}`;
    // The reason first, short enough to read at a glance; what it rests on after it.
    const why = [
      r.most ? `${r.word} has the least to spare: ${r.have}, ${r.most.need} needed.` : `${r.word} has the least to spare: ${r.spare}.`,
      `${r.most ? `${r.most.need} is needed for ${r.most.what}${r.most.when === 'ahead' && r.most.at > character.level ? ` (character level ${r.most.at})` : ''}, which leaves ${r.spare}. ` : ''}To spare on the others: ${list(order.slice(1).map(spareOf))}.`,
      `Nothing you use is short of an attribute ${horizon}.`,
    ];
    if (tied.length > 1) why.push(`${list(tied.map((x) => x.word))} are level${later ? `; ${r.word} is the one the ${later.title} setup needs more of` : `; ${r.word} is named first`}.`);
    const lean = leans(r.attr);
    if (lean) why.push(lean);
    why.push(givesLine(r.attr));
    if (later && stays === false) why.push(`This node is not in the guide's ${later.title} tree, so the point comes back at that respec.`);
    return { attr: r.attr, word: r.word, tier: 3, headline: `Pick ${r.word}`, why, source };
  }

  // ---- node by node ---------------------------------------------------------------------------------
  // What the guide says of one node, in a sentence. `mine` is the attribute taken or picked here.
  const guideText = (g, mine, fromGuide, tier) => {
    if (!g || fromGuide) return null;
    if (g.attr === mine) return `Guide: it picks ${g.word} on this node too.`;
    const reason = g.why ? ` Its reason: ${g.why.replace(/^Guide: /, '')}` : ` It gives no reason for it${general ? `; its general rule is "${general.quote}"` : ''}.`;
    let tail = '';
    if (g.lapsed) tail = ` ${g.lapsed}`;
    else if (g.holds && tier && tier < 3) tail = ' Being short comes first.';
    else if (g.holds && row[g.attr].most) tail = row[g.attr].spare >= 0 ? ` You have enough ${g.word} for that without this node (${row[g.attr].have}, and the most needed is ${row[g.attr].need}).` : ` You are ${-row[g.attr].spare} ${g.word} short for ${row[g.attr].most.what}.`;
    return `Guide: it picks ${g.word} on this node.${reason}${tail}`;
  };

  const picks = [];
  const pickIndex = (p) => { const key = JSON.stringify(p); let i = picks.findIndex((x) => x.key === key); if (i < 0) { picks.push({ key, pick: p }); i = picks.length - 1; } return i; };
  const general0 = pickIndex(pickFor(null));
  const choices = character.passives.attributeChoices || {};
  const taken = new Set(character.passives.allocated);
  const isAny = (id) => (tree.nodes[id]?.[4] || []).some((l) => attributesOf(l)?.unknown);
  const guidePicks = guided ? bracket.passives.attributes || {} : {};
  const ids = new Set([...taken, ...(guided ? bracket.passives.main || [] : []), ...(later ? later.stays : [])].map(Number).filter(isAny));
  const nodes = {};
  const diffs = [];
  const shortNow = ledger.filter((r) => r.shortNow).sort((a, b) => b.shortNow - a.shortNow);
  for (const id of ids) {
    const stays = later ? later.stays.has(id) : null;
    const want = WORD[guidePicks[id]] ? guidePicks[id] : null;
    const reason = want ? guideReason(want, bracket, notes, replaced) : null;
    const guide = want ? { attr: want, word: WORD[want], why: reason.rule?.why || null, holds: reason.holds, lapsed: reason.lapsed } : null;
    if (taken.has(id)) {
      const mineKey = KEY[choices[id]] || null;
      const lines = [];
      let change = null;
      const gap = shortNow.find((r) => r.attr !== mineKey);
      if (mineKey && gap && row[mineKey].spare >= 5) {
        change = { to: gap.attr, word: gap.word };
        lines.push(`Changing this pick to ${gap.word} would cover ${gap.shortNow <= 5 ? 'it' : `5 of the ${gap.shortNow}`}: you are ${gap.shortNow} ${gap.word} short for ${gap.now.what}, and ${WORD[mineKey]} has ${row[mineKey].spare} to spare. To change it you refund this point and take it again; refunding a passive point costs gold.`);
      } else lines.push('Nothing to change.');
      nodes[id] = { taken: choices[id] || null, stays, guide: guide ? { ...guide, text: guideText(guide, mineKey, false, null) } : null, change, lines };
      // The guide picked another attribute here. It is raised only while the guide's reason still
      // holds and the player does not have enough of that attribute for what the player uses.
      if (guide && mineKey && mineKey !== want && guide.holds && row[want].spare < 0) {
        const canChange = row[mineKey].spare >= 5;
        diffs.push({ id, have: choices[id], guide: WORD[want], why: guide.why, short: -row[want].spare, what: row[want].most.what, need: row[want].most.need, canChange,
          text: `The guide picks ${WORD[want]} on this node and you picked ${choices[id]}. ${guide.why || ''} You have ${row[want].have} ${WORD[want]}, and ${row[want].most.need} is needed for ${row[want].most.what}. ${canChange ? `${choices[id]} has ${row[mineKey].spare} to spare, so changing this pick is safe: refund the point and take it again (refunding costs gold).` : `${choices[id]} has only ${Math.max(0, row[mineKey].spare)} to spare, so take ${WORD[want]} on your next attribute nodes and leave this one.`}`.replace(/\s+/g, ' ') });
      }
      continue;
    }
    // Not taken. The guide's own pick leads while its reason holds and nothing is short.
    let pick = pickFor(stays);
    if (guide?.holds && pick.tier >= 3 && pick.attr !== want) {
      pick = { attr: want, word: WORD[want], tier: 3, headline: `Pick ${WORD[want]}`, why: [`${guide.why || `Guide: it picks ${WORD[want]} on this node.`}`, `Nothing you use is short of an attribute ${horizon}, so the guide's pick stands. ${row[want].most ? `You have ${row[want].have} ${WORD[want]}, and ${row[want].most.need} is needed for ${row[want].most.what}.` : `You have ${row[want].have} ${WORD[want]}.`}`], source: 'Guide: its pick for this node. Check: the numbers are this project\'s own working out.', fromGuide: true };
    }
    nodes[id] = { taken: null, stays, guide: guide ? { ...guide, text: guideText(guide, pick.attr, pick.fromGuide, pick.tier) } : null, pick: pickIndex(pick) };
  }

  // The next attribute node on the player's way, for the card beside the tree (a phone has no hover).
  let nextNode = null;
  for (const o of path || []) {
    const at = o.path.find((p) => p.kind === 'attribute' && !taken.has(p.id));
    if (at) { nextNode = { id: at.id, toward: o.target, pick: nodes[at.id]?.pick ?? general0 }; break; }
  }

  const notesOut = [];
  if (rules.inc) notesOut.push(`Your passives ${rules.inc < 0 ? 'lower' : 'raise'} attribute requirements by ${Math.abs(rules.inc)}%. It is counted on skill gems and on a base you do not wear yet; your worn gear's requirements are used as the game reports them.`);
  if (rules.highest) notesOut.push(`Adaptive Capability: a skill gem's requirement is met by your highest attribute, so every gem here is counted against it.`);
  if (rules.other.length) notesOut.push(`Not worked in: ${rules.other.join('; ')}.`);
  if (totals.unchosen) notesOut.push(`The game does not say which attribute you chose on ${totals.unchosen} attribute node${totals.unchosen === 1 ? '' : 's'}, so the totals may be low.`);
  if (totals.unread.length) notesOut.push(`Not added up: ${totals.unread.join('; ')}.`);
  if (noData.length) notesOut.push(`No requirement data for ${list(noData)}, so ${noData.length > 1 ? 'they are' : 'it is'} not counted.`);

  return {
    known: true, guided,
    have, how: totals.how,
    rules: { reducedBy: -rules.inc, highest: rules.highest },
    horizon, horizonLevel,
    needs: needs.sort((a, b) => (a.when === b.when ? b.need - a.need : a.when === 'now' ? -1 : 1)),
    ledger, notCounted, notes: notesOut,
    picks: picks.map((p) => p.pick), general: general0,
    later: later ? { level: later.level, title: later.title, text: later.text, covered: later.covered, needs: later.needs, nodes: later.nodes, free: later.free, keptNodes: later.keptNodes, nodesNeeded: later.nodesNeeded } : null,
    nodes, next: nextNode, diffs,
    gives: Object.fromEntries(KEYS.map((k) => [k, `${GIVES[k].per} ${GIVES[k].what} a point`])),
    sources: `Requirements are calculated with Path of Building's formulas, and your totals from your class, passives and gear. The game's own character sheet is the final word.`,
  };
}

// What the Armoury's swap check holds a swap against: every skill gem and support requirement the player
// meets now. A need met by the highest attribute (Adaptive Capability) says so.
export const gemNeedsNow = (plan) => (plan?.known ? plan.needs.filter((n) => n.when === 'now' && (n.kind === 'gem' || n.kind === 'supports')).map((n) => ({ attr: n.highest ? 'highest' : n.attr, need: n.need, what: n.what })) : []);

// The advice with the attribute plan set on it: `attributes`, the tree's differences from the
// guide (only those that still matter), a step for anything short now, and the pick named in the
// "Next passive" step when its path crosses an attribute node.
export function withAttributes(advice, { character, tree, gems = null, bases = null, build = null, notes = null, bracket = null, swapWaiting = null }) {
  if (!advice || !character) return advice;
  const plan = attributePlan({ character, tree, gems, bases, build, notes, bracket, swapWaiting, path: advice.passives?.order || [] });
  const out = { ...advice, attributes: plan };
  if (!plan?.known) return out;
  if (advice.passives) out.passives = { ...advice.passives, attributeDiffs: plan.diffs };
  const steps = advice.steps.map(({ id, ...s }) => ({ ...s }));
  const pick = plan.next ? plan.picks[plan.next.pick] : plan.picks[plan.general];
  for (const r of plan.ledger.filter((x) => x.shortNow)) {
    steps.push({ area: 'passives', source: 'Check', weight: 88, title: `You are ${r.shortNow} ${r.word} short for ${r.now.what}`, detail: `${r.now.need} ${r.word} is needed and you have ${r.have}, so the game will not let you use ${/ and /.test(r.now.what) ? 'them' : 'it'}. ${pick.attr === r.attr ? `Take ${r.word} on your next attribute node` : `${pick.headline} on your next attribute node first, then ${r.word}`}${plan.next ? ` (the one on the way to ${plan.next.toward})` : ''}, or wear a piece that gives ${r.word}. The numbers are worked out from your passives and gear, not read from the game.` });
  }
  const nextStep = steps.find((s) => s.area === 'passives' && /^Next passive: /.test(s.title));
  const first = advice.passives?.order?.[0];
  if (nextStep && pick.attr && first?.path.some((p) => p.kind === 'attribute' && p.id === plan.next?.id)) nextStep.detail += ` On the Attribute node, pick ${pick.word}: ${pick.why[pick.tier === 3 && !pick.fromGuide ? 1 : 0]}`;
  out.steps = steps.sort((a, b) => b.weight - a.weight).map((s, i) => ({ id: i + 1, ...s }));
  return out;
}

// The plan in plain lines, for the text summary.
export function attributeLines(plan) {
  if (!plan) return [];
  if (!plan.known) return [plan.why];
  const out = [`Attributes (calculated; the game does not send them): ${plan.ledger.map((r) => `${r.have} ${r.word}`).join(', ')}.`];
  for (const r of plan.ledger) out.push(`  ${r.word}: have ${r.have}; ${r.most ? `the most anything needs ${plan.horizon.replace(/ \(how far.*$/, '')} is ${r.need} (${r.most.what}${r.most.when === 'ahead' && r.most.at ? `, from character level ${r.most.at}` : ''})` : 'nothing needs it'}; ${r.spare >= 0 ? `${r.spare} to spare` : `${-r.spare} short`}${r.shortNow ? `; SHORT NOW by ${r.shortNow} for ${r.now.what}` : ''}.`);
  const pick = plan.next ? plan.picks[plan.next.pick] : plan.picks[plan.general];
  out.push(`Next attribute node${plan.next ? ` (on the way to ${plan.next.toward})` : ''}: ${pick.headline}. ${pick.why.join(' ')} [${pick.source}]`);
  if (plan.later) out.push(`  ${plan.later.text}`);
  for (const n of plan.notCounted) out.push(`  ${n.text}`);
  for (const d of plan.diffs) out.push(`  An attribute node where the guide picks ${d.guide} and you picked ${d.have}: you are ${d.short} ${d.guide} short for ${d.what}. ${d.why || ''}`);
  for (const n of plan.notes) out.push(`  ${n}`);
  out.push(`  ${plan.sources}`);
  return out;
}
