// Compares the live character with the build guide and says what to do next.
// Every step names its source: "Guide" is the guide's own instruction or data; "Check" is a
// comparison made here between the character and the guide. No number is made up: each one is
// read from the character, the guide or the game's tree data.
//
// A guide is its data (build.json) and, optionally, its rules (notes.json). Everything a guide's
// author said in words lives in its notes; without them the advice comes from the data alone.
import { slotFor } from './itemtext.mjs';
import { rarityOf, totals } from './character.mjs';
import { stackableNamed, whatItDoes } from './stackables.mjs';

// The rules a guide without a notes.json has: none.
export const EMPTY_NOTES = Object.freeze({
  skills: {}, thirdSocket: null, flaskLevels: [], flaskWhy: null, boots: null, weapon: [], milestones: [], swapRules: [],
  currency: {}, jewels: null, notForThisBuild: [], notForThisBuildWhy: null, attributes: null,
});
// The mark on a skill the guide calls optional: "Optional · for movement" when the guide's notes
// say what it is for (`purpose`, with `purposeSource`), plain "Optional" when they do not. No
// purpose is ever made up here.
export const optionalLabel = (rule, join = ' \u00b7 ') => (rule?.optional ? `Optional${rule.purpose ? `${join}for ${rule.purpose}` : ''}` : '');
// Every optional skill's rule carries its mark as `label`, so the page prints what the steps say.
export const withDefaults = (notes) => ({ ...EMPTY_NOTES, ...(notes || {}), skills: Object.fromEntries(Object.entries(notes?.skills || {}).map(([name, rule]) => [name, rule?.optional ? { ...rule, label: optionalLabel(rule) } : rule])) });

export function bracketFor(build, level) {
  const leveling = build.brackets.filter((b) => b.levels);
  let pick = leveling[0];
  for (const b of leveling) if (level >= b.levels.from) pick = b;
  return pick;
}

const tier = (name) => ({ I: 1, II: 2, III: 3, IV: 4, V: 5 })[name.match(/ (I|II|III|IV|V)$/)?.[1]] || 0;
const family = (name) => name.replace(/ (I|II|III|IV|V)$/, '');

// The skills another skill has taken the place of, for this character: a rule's `replaces` is in
// force once the character holds the new skill, or has reached the level the guide gives for it.
// The guide's setup still lists the old skill for the bracket, so without this the advice would ask
// for the new skill and for more to be spent on the old one at the same time.
// A rule may end (`untilLevel`): the guide's level 52 setup uses Frost Bomb again, beside the Oil
// Grenade that replaced it at 31. The end is held against the first level of the bracket in use,
// not the character's level: a character past 52 who has not made the swap is still on the setup
// where the rule holds. A bracket with no levels (the endgame ones) is past every end.
export function replacedSkills(character, bracket, notes, mine) {
  const out = new Map();
  for (const g of bracket.skills.gems) {
    const rule = notes.skills[g.skill] || {};
    if (!rule.replaces) continue;
    if (rule.untilLevel !== undefined && (bracket.levels?.from ?? Infinity) > rule.untilLevel) continue;
    if (mine.has(g.skill) || (rule.fromLevel && character.level >= rule.fromLevel)) out.set(rule.replaces, { by: g.skill, why: rule.why });
  }
  return out;
}

function gemSteps(character, bracket, notes) {
  notes = withDefaults(notes);
  const steps = [];
  const mine = new Map(character.skills.map((s) => [s.name, s]));
  const replaced = replacedSkills(character, bracket, notes, mine);
  for (const g of bracket.skills.gems) {
    const rule = notes.skills[g.skill] || {};
    const have = mine.get(g.skill);
    const gone = replaced.get(g.skill);
    if (gone) {
      // Nothing more goes into it. Once the new skill is in, say the old one can come off.
      if (have && mine.has(gone.by)) steps.push({ area: 'gems', source: 'Guide', weight: 25, title: `${gone.by} has taken the place of ${g.skill}`, detail: `${gone.why || `The guide's setup uses ${gone.by} in its place.`} ${g.skill} can come off your skill bar, and it needs no more supports or levels.` });
      continue;
    }
    if (!have) {
      if (rule.fromLevel && character.level < rule.fromLevel) continue;
      steps.push({
        area: 'gems', source: 'Guide', weight: rule.optional ? 20 : 70,
        ...(rule.optional ? { tag: optionalLabel(rule) } : {}),
        title: `${rule.optional ? `${optionalLabel(rule, ', ')}: add` : 'Add'} ${g.skill}${g.supports.length ? ` with ${g.supports.join(' and ')}` : ''}`,
        detail: [rule.why, rule.replaces && mine.has(rule.replaces) ? `It takes the place of ${rule.replaces}.` : null].filter(Boolean).join(' ')
          || `The guide's ${bracket.title} setup uses ${g.skill}${g.supports.length ? ` with ${g.supports.join(' and ')}` : ''}. Cut it from an uncut skill gem and socket it.`,
      });
      continue;
    }
    const haveSupports = have.supports.map((s) => s.name);
    for (const want of g.supports) {
      if (haveSupports.includes(want)) continue;
      const lower = haveSupports.find((h) => family(h) === family(want) && tier(h) < tier(want));
      if (lower) {
        steps.push({ area: 'gems', source: 'Guide', weight: 80, title: `Upgrade ${lower} to ${want} on ${g.skill}`, detail: notes.supportUpgrade || `The guide's setup for this level uses ${want}, the stronger version of ${lower}. Cut it from an uncut support gem and swap it in.` });
        continue;
      }
      if (rule.doNotInvest) continue;
      const free = have.sockets - haveSupports.length;
      if (free > 0) {
        steps.push({ area: 'gems', source: 'Guide', weight: 75, title: `Put ${want} in ${g.skill}`, detail: `${g.skill} has ${free} empty support socket${free > 1 ? 's' : ''}. Cut ${want} from an uncut support gem and socket it.` });
      } else if (notes.thirdSocket?.skill === g.skill) {
        steps.push({ area: 'gems', source: 'Guide', weight: 65, title: `Add a third socket to ${g.skill}, then socket ${want}`, detail: `${g.skill} has ${have.sockets} sockets and both are used. Use a Lesser Jeweller's Orb on it. ${notes.thirdSocket.why}` });
      } else {
        steps.push({ area: 'gems', source: 'Guide', weight: 40, title: `${g.skill} needs a socket for ${want}`, detail: `It has ${have.sockets} sockets and all are used. A Lesser Jeweller's Orb adds a third.` });
      }
    }
    const rival = [...mine.values()].filter((s) => s.group === 'SkillSlots' && s.name !== g.skill).map((s) => s.level || 0);
    const top = Math.max(have.level || 0, ...rival);
    if (rule.keepLevelled && have.level && top - have.level >= 2) {
      steps.push({ area: 'gems', source: 'Guide', weight: 60, title: `Level up ${g.skill} (it is level ${have.level})`, detail: rule.keepLevelled });
    }
  }
  const wanted = new Set(bracket.skills.gems.map((g) => g.skill));
  for (const s of character.skills) {
    if (s.group !== 'SkillSlots' && s.group !== 'DefaultAttackSkills') continue;
    if (wanted.has(s.name) || !s.supports.length) continue;
    steps.push({
      area: 'gems', source: 'Check', weight: 15,
      title: `${s.name} is not in the build and holds ${s.supports.map((x) => x.name).join(' and ')}`,
      detail: `The guide's ${bracket.title} setup does not use ${s.name}. Nothing is lost by leaving it, but its supports are free to move if another skill needs them.`,
    });
  }
  return steps;
}

// The supports the guide's setup wants that the character has not socketed yet.
export function missingSupports(character, bracket, notes) {
  notes = withDefaults(notes);
  const out = [];
  const mine = new Map(character.skills.map((s) => [s.name, s]));
  const replaced = replacedSkills(character, bracket, notes, mine);
  for (const g of bracket.skills.gems) {
    const have = mine.get(g.skill);
    const rule = notes.skills[g.skill] || {};
    if (rule.doNotInvest || rule.optional || replaced.has(g.skill)) continue;
    if (!have && rule.fromLevel && character.level < rule.fromLevel) continue;
    const names = have ? have.supports.map((s) => s.name) : [];
    for (const want of g.supports) if (!names.some((n) => family(n) === family(want) && tier(n) >= tier(want))) out.push({ support: want, skill: g.skill });
  }
  return out;
}

// The shortest way from what is allocated to a target node, walking only nodes the guide takes.
function pathTo(target, allocated, allowed, neighbours) {
  if (allocated.has(target)) return [];
  const prev = new Map([[target, null]]);
  const queue = [target];
  while (queue.length) {
    const at = queue.shift();
    for (const n of neighbours.get(at) || []) {
      if (prev.has(n)) continue;
      if (allocated.has(n)) {
        const path = [];
        for (let p = at; p !== null; p = prev.get(p)) path.push(p);
        return path;
      }
      if (!allowed.has(n)) continue;
      prev.set(n, at);
      queue.push(n);
    }
  }
  return null;
}

export function passivePlan(character, bracket, tree) {
  const neighbours = new Map();
  for (const [a, b] of tree.links) {
    if (!neighbours.has(a)) neighbours.set(a, []);
    if (!neighbours.has(b)) neighbours.set(b, []);
    neighbours.get(a).push(b);
    neighbours.get(b).push(a);
  }
  const allocated = new Set(character.passives.allocated);
  const name = (id) => tree.nodes[id]?.[3] || `node ${id}`;
  const kind = (id) => tree.nodes[id]?.[2] || 'small';
  const stats = (id) => tree.nodes[id]?.[4] || [];
  const guideMain = new Set(bracket.passives.main || []);
  const guideAsc = new Set(bracket.passives.ascendancy || []);
  const spendable = (id) => !['start', 'ascStart'].includes(kind(id));

  const missingMain = [...guideMain].filter((id) => !allocated.has(id) && spendable(id));
  const missingAsc = [...guideAsc].filter((id) => !allocated.has(id) && spendable(id));
  const offGuide = [...allocated].filter((id) => tree.nodes[id] && !guideMain.has(id) && !guideAsc.has(id) && spendable(id));

  const order = [];
  const planned = new Set(allocated);
  for (const target of bracket.passives.mainOrder || []) {
    if (planned.has(target.id)) continue;
    const path = pathTo(target.id, planned, guideMain, neighbours);
    if (!path) continue;
    order.push({ target: target.name, points: path.length, path: path.map((id) => ({ id, name: name(id), kind: kind(id), stats: stats(id) })) });
    for (const id of path) planned.add(id);
  }
  const rest = missingMain.filter((id) => !planned.has(id));

  const ascOrder = [];
  for (const target of bracket.passives.ascendancyOrder || []) {
    if (allocated.has(target.id)) continue;
    const path = pathTo(target.id, new Set([...allocated, ...[...guideAsc].filter((id) => kind(id) === 'ascStart')]), guideAsc, neighbours) || [target.id];
    ascOrder.push({ target: target.name, points: path.length, path: path.map((id) => ({ id, name: name(id), kind: kind(id), stats: stats(id) })) });
  }

  return {
    allocated: allocated.size,
    guideTotal: [...guideMain, ...guideAsc].filter(spendable).length,
    missing: missingMain.length + missingAsc.length,
    order,
    rest: rest.map((id) => ({ id, name: name(id), kind: kind(id), stats: stats(id) })),
    ascendancyOrder: ascOrder,
    offGuide: offGuide.map((id) => ({ id, name: name(id), kind: kind(id), stats: stats(id) })),
    // Attribute nodes where the guide's pick still matters: set by withAttributes (attributes.mjs),
    // which knows what each attribute is needed for.
    attributeDiffs: [],
  };
}

function passiveSteps(plan, notes) {
  const steps = [];
  const next = plan.order[0];
  if (next) {
    steps.push({
      area: 'passives', source: 'Guide', weight: 78,
      title: `Next passive: ${next.target} (${next.points} point${next.points > 1 ? 's' : ''})`,
      detail: `Take, in order: ${next.path.map((p) => p.name).join(', then ')}. ${next.path[next.path.length - 1].stats.join('; ')}.`,
    });
    const after = plan.order.slice(1, 4).map((o) => `${o.target} (${o.points})`);
    if (after.length) steps.push({ area: 'passives', source: 'Guide', weight: 30, title: `After that: ${after.join(', then ')}`, detail: `The number is how many points each one costs from where you are.` });
  }
  const asc = plan.ascendancyOrder[0];
  if (asc) steps.push({ area: 'ascendancy', source: 'Guide', weight: 50, title: `Next ascendancy pick: ${asc.target}`, detail: `${notes.ascendancyOrder || `Guide order from here: ${plan.ascendancyOrder.map((o) => o.target).join(', ')}.`} ${asc.path[asc.path.length - 1].stats.join('; ')}.` });
  const notable = plan.offGuide.filter((n) => n.kind === 'notable' || n.kind === 'keystone');
  if (notable.length) {
    steps.push({
      area: 'passives', source: 'Check', weight: 25,
      title: `You took ${notable.map((n) => n.name).join(' and ')} early`,
      detail: `The guide's tree for your level does not have ${notable.length > 1 ? 'them' : 'it'} yet (${plan.offGuide.length} point${plan.offGuide.length > 1 ? 's' : ''} in all sit off the guide's path). ${notes.offGuidePassives || 'No need to undo anything: refunding passive points costs gold.'}`,
    });
  }
  return steps;
}

const hasMod = (item, re) => [...item.implicit, ...item.explicit, ...item.rune, ...(item.enchant || [])].some((m) => re.test(m));

// With no bracket (a character the guide is not written for) only the checks that hold for any
// character are made: plain white items, old flasks, empty jewel sockets.
function gearSteps(character, bracket, notes) {
  notes = withDefaults(notes);
  const steps = [];
  const guided = !!bracket;
  const by = Object.fromEntries(character.equipment.map((i) => [i.slot, i]));
  const sum = totals(character);

  if (guided && notes.boots && by.boots && !hasMod(by.boots, /increased Movement Speed/)) {
    const example = (bracket.equipment.slots?.boots?.mods || []).find((m) => /increased Movement Speed/.test(m));
    steps.push({ area: 'gear', slot: 'boots', source: 'Guide', weight: 85, title: `Replace your boots: ${by.boots.name || by.boots.base} has no movement speed`, detail: `${notes.boots} Look for any boots with increased Movement Speed${example ? ` (the guide's boots at your level have ${example})` : ''}, then life and resistances.` });
  }
  for (const item of character.equipment) {
    if (item.slot.startsWith('flask') || item.slot.startsWith('charm')) continue;
    if (item.rarity === 'Normal') {
      steps.push({ area: 'gear', slot: item.slot, source: 'Check', weight: 72, title: `${item.slotName}: your ${item.base} is a plain white item`, detail: `It has no modifiers of its own${item.implicit.length ? ` beyond its built-in ${item.implicit.join(', ')}` : ''}. Use an Orb of Transmutation and an Orb of Augmentation on it, or swap in any magic or rare ${item.slot.startsWith('ring') ? 'ring' : item.slotName.toLowerCase()} with life, a resistance, or (rings and gloves) added damage to attacks.` });
    }
  }
  const weaponRule = guided ? (notes.weapon || []).find((w) => character.level >= w.fromLevel && character.level <= w.toLevel) : null;
  if (weaponRule && by.weapon) {
    if (by.weapon.base !== weaponRule.base) {
      steps.push({ area: 'gear', slot: 'weapon', source: 'Guide', weight: 82, title: `Weapon: move to a ${weaponRule.base}`, detail: `You are using a ${by.weapon.base}. ${weaponRule.why}` });
    } else if (by.weapon.rarity === 'Rare') {
      const open = 6 - by.weapon.explicit.length;
      if (open > 0 && character.level < weaponRule.toLevel - 3) {
        steps.push({ area: 'gear', slot: 'weapon', source: 'Guide', weight: 45, title: `Weapon: ${by.weapon.name} has ${open} open modifier${open > 1 ? 's' : ''}`, detail: `It has ${by.weapon.explicit.length} of a rare item's 6 modifiers. ${weaponRule.why} An Exalted Orb adds one random modifier; you keep this crossbow until level ${weaponRule.toLevel + 1}.` });
      }
    }
  }
  const freeSockets = (character.passives.jewelSockets ?? 0) - character.jewels.length;
  if (freeSockets > 0) {
    steps.push({ area: 'passives', source: 'Check', weight: 58, title: `You have ${freeSockets === 1 ? 'an empty jewel socket' : `${freeSockets} empty jewel sockets`} on your passive tree`, detail: `You spent a point on a jewel socket and nothing is in it. Put any jewel in. A jewel's own text in game reads: "Place into an allocated Jewel Socket on the Passive Skill Tree."${notes.jewels ? ` ${notes.jewels}` : ''}` });
  }
  const lifeSlots = character.equipment.filter((i) => hasMod(i, /^\+\d+ to maximum Life$/)).length;
  const wornSlots = character.equipment.filter((i) => !i.slot.startsWith('flask') && !i.slot.startsWith('charm')).length;
  // Where the guide's gear for this level carries life, read from its data.
  const guideLife = guided ? Object.entries(bracket.equipment.slots || {}).map(([slot, i]) => [SLOT_WORDS[slot] || slot, (i.mods || []).find((m) => /^\+\d+ to maximum Life$/.test(m))]).filter(([, m]) => m) : [];
  if (guided && guideLife.length && lifeSlots <= 2) {
    const where = guideLife.map(([slot, m]) => `the ${slot} (${m.replace(' to maximum Life', '')})`);
    const list = where.length > 1 ? `${where.slice(0, -1).join(', ')} and ${where[where.length - 1]}` : where[0];
    steps.push({ area: 'gear', source: 'Check', weight: 68, title: lifeSlots === 0 ? `None of your ${wornSlots} worn items has maximum Life` : `Only ${lifeSlots} of your ${wornSlots} worn items ${lifeSlots === 1 ? 'has' : 'have'} maximum Life (+${sum.life - questLife(character)} in all)`, detail: `The guide's gear for ${bracket.title} has life on ${list}.${notes.lifeNote ? ` ${notes.lifeNote}` : ''} When you replace a piece, pick the one with maximum Life.` });
  }
  const best = Math.max(...notes.flaskLevels.filter((l) => l <= character.level));
  for (const key of ['flaskLife', 'flaskMana']) {
    const f = by[key];
    if (!f) { steps.push({ area: 'flasks', source: 'Check', weight: 60, title: `No ${key === 'flaskLife' ? 'life' : 'mana'} flask equipped`, detail: notes.flaskWhy || `Put a ${key === 'flaskLife' ? 'life' : 'mana'} flask in your belt: it is how you recover ${key === 'flaskLife' ? 'life' : 'mana'} in a fight.` }); continue; }
    if (f.requiredLevel !== null && f.requiredLevel < best) {
      steps.push({ area: 'flasks', slot: key, source: 'Guide', weight: 62, title: `Buy a new ${f.slotName.toLowerCase()}: yours is the level ${f.requiredLevel} one`, detail: `You are level ${character.level}, so the vendor sells the level ${best} flask. ${notes.flaskWhy}` });
    }
  }
  return steps;
}

const SLOT_WORDS = { weapon: 'weapon', weaponSet2: 'weapon set 2', offHand: 'off hand', helmet: 'helmet', body: 'body armour', gloves: 'gloves', boots: 'boots', belt: 'belt', amulet: 'amulet', ringLeft: 'left ring', ringRight: 'right ring' };

const questLife = (character) => character.passives.questRewards.reduce((n, r) => n + (Number(/^\+(\d+) to maximum Life$/.exec(r)?.[1]) || 0), 0);

function milestoneSteps(character, notes) {
  const upcoming = withDefaults(notes).milestones.filter((m) => m.level > character.level).slice(0, 2);
  return upcoming.map((m, i) => ({ area: 'milestone', source: 'Guide', weight: 10 - i, title: `At level ${m.level}: ${m.title}`, detail: m.detail }));
}

// A guide is written for one class. Another class's character gets only the general checks.
export function guideFits(build, character) {
  const cls = (build?.source?.tags || []).find((t) => t.startsWith('class: '))?.slice(7);
  return !!build && (!cls || cls === character.class);
}

export function adviseWithoutGuide(character, notes) {
  notes = withDefaults(notes);
  const steps = gearSteps(character, null, notes).sort((a, b) => b.weight - a.weight).map((s, i) => ({ id: i + 1, ...s }));
  return { bracket: null, steps, passives: null, totals: totals(character) };
}

// The guide changes build at its "Swap" bracket, and says the swap can wait. Until the character
// actually carries the new main skill, it is compared with the last bracket before the swap.
export function activeBracket(build, character) {
  const byLevel = bracketFor(build, character.level);
  const swapAt = build.brackets.findIndex((b) => /swap/i.test(b.title));
  if (swapAt < 1 || build.brackets.indexOf(byLevel) < swapAt) return { bracket: byLevel, swapWaiting: null };
  const mainSkill = build.brackets[swapAt].skills.gems[0]?.skill;
  if (!mainSkill || character.skills.some((s) => s.name === mainSkill)) return { bracket: byLevel, swapWaiting: null };
  return { bracket: build.brackets[swapAt - 1], swapWaiting: build.brackets[swapAt] };
}

export function advise(character, build, notes, tree) {
  notes = withDefaults(notes);
  const { bracket, swapWaiting } = activeBracket(build, character);
  const plan = passivePlan(character, bracket, tree);
  const swap = [];
  if (swapWaiting) {
    const m = notes.milestones.find((x) => x.level === swapWaiting.levels?.from);
    swap.push({ area: 'milestone', source: 'Guide', weight: 90, title: `You can make the ${swapWaiting.skills.gems[0].skill} swap when you are ready`, detail: m ? m.detail : swapWaiting.summary });
  }
  const steps = [...swap, ...gemSteps(character, bracket, notes), ...passiveSteps(plan, notes), ...gearSteps(character, bracket, notes), ...milestoneSteps(character, notes)]
    .sort((a, b) => b.weight - a.weight)
    .map((s, i) => ({ id: i + 1, ...s }));
  return { bracket: { id: bracket.id, title: bracket.title, levels: bracket.levels }, steps, passives: plan, totals: totals(character) };
}

// The stats judgeItem ranks gear by, read from an item's modifiers (and a weapon's physical damage).
export function gearScore(lines, props) {
  const s = { life: 0, res: 0, move: 0, flat: 0, phys: 0 };
  for (const l of lines) {
    let m;
    if ((m = /^\+(\d+) to maximum Life$/.exec(l))) s.life += Number(m[1]);
    else if ((m = /^\+(\d+)% to (?:Fire|Cold|Lightning|Chaos) Resistance$/.exec(l))) s.res += Number(m[1]);
    else if ((m = /^\+(\d+)% to all Elemental Resistances$/.exec(l))) s.res += 3 * Number(m[1]);
    else if ((m = /^(\d+)% increased Movement Speed$/.exec(l))) s.move += Number(m[1]);
    else if ((m = /^Adds (\d+) to (\d+) \w+ [Dd]amage(?: to Attacks)?$/.exec(l))) s.flat += (Number(m[1]) + Number(m[2])) / 2;
  }
  const pd = /(\d+)-(\d+)/.exec(props?.['Physical Damage'] || '');
  if (pd) s.phys = (Number(pd[1]) + Number(pd[2])) / 2;
  return s;
}

// One number for a piece of gear from those stats: how judgeItem weighs them against each other.
export const gearValue = (s) => s.life + s.res * 1.2 + s.move * 4 + s.flat * 4;

// What to do with one item the player copied in game.
// Without a build (no guide is in use for this character) only the general rules apply.
export function judgeItem(item, character, build, notes) {
  notes = withDefaults(notes);
  const out = { verdict: 'info', headline: '', reasons: [], source: 'Check', compare: null };
  const base = item.base || item.name;
  if (/Uncut (Skill|Support|Spirit) Gem/.test(base)) {
    out.verdict = 'keep';
    out.source = 'Guide';
    const wanted = character && build && /Support/.test(base) ? missingSupports(character, activeBracket(build, character).bracket, notes) : [];
    if (wanted.length) {
      out.verdict = 'use';
      out.headline = `${base}: check its list for ${wanted.map((w) => w.support).join(' or ')}`;
      out.reasons.push(`The guide's setup for your level still wants ${wanted.map((w) => `${w.support} on ${w.skill}`).join(', and ')}. Right-click the gem: if its list offers one of those, cut it. If not, keep the gem.`);
    } else out.headline = `${base}: keep it`;
    if (build && notes.uncutGems) out.reasons.push(notes.uncutGems);
    else out.reasons.push(`Spare uncut gems are worth keeping for the skills and supports you add later.`);
    if (!build || (!wanted.length && !notes.uncutGems)) out.source = 'Check';
    return out;
  }
  const currency = notes.currency[base] || Object.entries(notes.currency).find(([k]) => base.startsWith(k))?.[1];
  if (currency) {
    out.verdict = /save|keep/.test(currency.action) ? 'keep' : 'use';
    out.headline = `${base}: ${currency.action}`;
    out.reasons.push(currency.why);
    out.source = currency.source || 'Guide';
    return out;
  }
  if (!character) { out.headline = `${item.name || base}`; out.reasons.push('No character is synced yet, so it cannot be compared.'); return out; }
  const bracket = build ? bracketFor(build, character.level) : null;
  if (build && notes.notForThisBuild.includes(item.itemClass)) {
    out.verdict = 'skip';
    out.headline = `${item.name || base}: not for this build`;
    // A piece the player keeps for its rarity (stash.mjs glance) is not told to be sold here either.
    out.reasons.push(`${item.itemClass} are not used. ${notes.notForThisBuildWhy}${rarityOf(item) ? '' : ' Sell it to a vendor or disenchant it.'}`);
    out.source = 'Guide';
    return out;
  }
  const slot = slotFor(item.itemClass);
  if (!slot) {
    out.headline = `${item.name || base}`;
    // An item told by its name (a rune, a shard, an essence, currency the guide has no rule for):
    // what the game's data says it does. No rule of the guide's is made up for it.
    const known = stackableNamed(base);
    const does = whatItDoes(known);
    if (known) {
      out.verdict = 'keep';
      out.headline = `${base}: keep it`;
      if (does) out.reasons.push(`What it does: ${does}.`);
      if (known.class === 'Augment') out.reasons.push('It goes into an empty socket on a weapon or a piece of armour. Once in, it cannot be taken out again, only replaced by another.');
      out.reasons.push(build ? 'The guide in use gives no rule for it.' : 'No guide is in use for this character, so there is no rule for it.');
      out.source = known.class === 'Augment' ? 'Game data (Path of Building)' : 'Game data (poe2db.tw)';
      return out;
    }
    out.reasons.push(`This is not something you wear. Ask about it for a fuller answer.`);
    return out;
  }
  if (slot === 'jewel') {
    const sockets = character.passives.jewelSockets ?? 0;
    const free = sockets - character.jewels.length;
    out.verdict = free > 0 ? 'use' : 'keep';
    out.headline = free > 0 ? `${item.name || base}: ${item.unidentified ? 'identify it, then ' : ''}put it in your empty jewel socket` : `${item.name || base}: keep it for later`;
    if (free > 0) out.reasons.push(`Your character: your passive tree has ${sockets} jewel socket${sockets > 1 ? 's' : ''} taken and ${character.jewels.length} jewel${character.jewels.length === 1 ? '' : 's'} in ${sockets > 1 ? 'them' : 'it'}. Any jewel is better than an empty socket.`);
    else out.reasons.push(`Your character: you have no free jewel socket on your passive tree right now.`);
    if (notes.jewels) out.reasons.push(notes.jewels);
    return out;
  }
  if ((slot === 'flaskLife' || slot === 'flaskMana') && item.recovers) {
    const worn = character.equipment.find((i) => i.slot === slot);
    const mine = Number(/Recovers ([\d,]+)/.exec(worn?.properties.map((p) => p.name).join(' ') || '')?.[1]?.replace(/,/g, '')) || 0;
    const better = item.recovers.amount > mine;
    out.verdict = better ? 'upgrade' : 'skip';
    out.headline = `${item.name || base}: ${better ? 'better than' : 'no better than'} your ${worn ? worn.base : 'empty flask slot'}`;
    out.reasons.push(`It recovers ${item.recovers.amount} ${item.recovers.kind} over ${item.recovers.seconds} seconds${worn ? `; yours recovers ${mine}` : ''}.${item.unidentified ? ' It is unidentified, so its modifiers are not shown yet.' : ''}`);
    if (notes.flaskWhy) out.reasons.push(notes.flaskWhy);
    return out;
  }
  if (item.unidentified) { out.headline = `${base}: identify it first`; out.reasons.push('An unidentified item has no readable modifiers yet.'); return out; }
  if (item.requirements.level && item.requirements.level > character.level) out.reasons.push(`Needs level ${item.requirements.level}; you are ${character.level}.`);

  const worn = character.equipment.filter((i) => (slot === 'ring' ? i.slot.startsWith('ring') : slot === 'charm' ? i.slot.startsWith('charm') : i.slot === slot));
  const mods = [...item.implicit, ...item.explicit, ...item.rune];
  const mine = gearScore(mods, item.properties);
  out.compare = worn.map((w) => {
    const theirs = gearScore([...w.implicit, ...w.explicit, ...w.rune], Object.fromEntries(w.properties.map((p) => [p.name, p.value])));
    return { slotName: w.slotName, name: w.name || w.base, worn: theirs, item: mine };
  });

  if (build && notes.boots && slot === 'boots' && mine.move === 0) { out.verdict = 'skip'; out.headline = `${item.name || base}: no movement speed`; out.reasons.push(notes.boots); out.source = 'Guide'; return out; }
  if (build && notes.flatFireWarning && hasFlatFire(mods) && slot !== 'weapon') out.reasons.push(notes.flatFireWarning);
  // The guide's own weapon rules: which weapon classes it uses, and one it moves to later.
  const wj = build ? notes.weaponJudge : null;
  if (wj && slot === 'weapon') {
    const later = wj.later && wj.later.itemClass === item.itemClass;
    if (!wj.uses.includes(item.itemClass) && !later) { out.verdict = 'skip'; out.headline = `${item.name || base}: wrong weapon type`; out.reasons.push(wj.wrongType); return out; }
    if (later) {
      const plus = mods.find((m) => m.includes(wj.later.mod));
      // The guide names this very base for its swap bracket, still ahead, and the piece lacks the line the guide
      // says that bracket needs: both are true of it, so it is kept and told so in one sentence
      // (the guide's notes' own, `baseWithout`). How many modifiers a rare still has room for
      // follows as a fact; nothing is promised about what would roll.
      const laterBase = !plus && wj.later.baseWithout && build.brackets.some((b) => /swap/i.test(b.title) && (b.levels?.from ?? 0) > character.level && ['weapon', 'weaponSet2'].some((s) => b.equipment?.slots?.[s]?.name === base));
      if (laterBase) {
        const open = item.rarity === 'Rare' ? 6 - (item.explicit || []).length : 0;
        out.verdict = 'keep';
        out.laterWithout = true;
        out.headline = `${item.name || base}: ${wj.later.baseWithout}${open > 0 ? ` (${open} open modifier${open > 1 ? 's' : ''})` : ''}`;
        out.reasons.push(wj.later.why);
        out.source = 'Guide';
        return out;
      }
      out.verdict = plus ? 'keep' : 'info';
      out.headline = plus ? `${item.name || base}: ${wj.later.keep} (${plus})` : `${item.name || base}: ${wj.later.otherwise}`;
      out.reasons.push(wj.later.why);
      out.source = 'Guide';
      return out;
    }
    const cur = out.compare[0];
    if (cur) {
      const better = mine.phys > cur.worn.phys;
      out.verdict = better ? 'upgrade' : 'skip';
      out.headline = `${item.name || base}: ${better ? 'more' : 'less'} physical damage than your ${cur.name} (${mine.phys} against ${cur.worn.phys} average)`;
      out.reasons.push(wj.compare);
      out.source = 'Guide';
      return out;
    }
  }
  const weakest = out.compare.slice().sort((a, b) => gearValue(a.worn) - gearValue(b.worn))[0];
  if (!weakest) { out.verdict = 'upgrade'; out.headline = `${item.name || base}: that slot is empty, wear it`; return out; }
  const gain = gearValue(mine) - gearValue(weakest.worn);
  const parts = [];
  for (const [k, label] of [['life', ' life'], ['res', '% resistance'], ['move', '% movement speed'], ['flat', ' average added damage']]) {
    const d = mine[k] - weakest.worn[k];
    if (d) parts.push(`${d > 0 ? '+' : ''}${Math.round(d * 10) / 10}${label}`);
  }
  out.verdict = gain > 5 ? 'upgrade' : gain < -5 ? 'skip' : 'sidegrade';
  out.headline = `${item.name || base}: ${out.verdict === 'upgrade' ? 'better than' : out.verdict === 'skip' ? 'worse than' : 'about the same as'} your ${slotWord(weakest.slotName)} (${weakest.name})`;
  // A plain item with nothing on it is not "about the same" as a worn piece: it is an empty base.
  if (out.verdict === 'sidegrade' && item.rarity === 'Normal' && !item.explicit.length) out.plain = true;
  // It is kept because it could still be made into something, and the sentence says so: "nothing on it yet,
  // no better than your ring" under the word Keep read as a reason to sell it.
  if (out.plain) out.headline = `${item.name || base}: a plain item, no better than your ${slotWord(weakest.slotName)} (${weakest.name}) until something is put on it`;
  out.reasons.push(parts.length ? `Compared with ${weakest.name}: ${parts.join(', ')}.` : 'It changes none of the stats the guide ranks for this slot.');
  if (item.rarity === 'Normal') out.reasons.push('It is a plain white item with no modifiers of its own. It would need an Orb of Transmutation and an Orb of Augmentation before it could compete.');
  // What the comparison rests on is said once for the whole page (`basis`), not under every item.
  out.basis = compareBasis(build, notes, bracket);
  return out;
}

// A slot as a person would say it: "right ring", not "ring (right)".
export const slotWord = (name) => String(name || '').toLowerCase().replace(/^ring \((left|right)\)$/, '$1 ring');

// What a gear comparison counts, in one sentence: the guide's own note where it gives one.
export function compareBasis(build, notes, bracket) {
  const level = bracket ? ` (${bracket.title})` : '';
  return `${build && notes?.compareNote ? notes.compareNote.replace('{bracket}', level) : `This compares only maximum Life, resistances, movement speed and added damage to attacks${level}.`} Ask about anything it does not cover.`;
}

const hasFlatFire = (mods) => mods.some((m) => /^Adds \d+ to \d+ Fire [Dd]amage/.test(m) || /Gain \d+% of Damage as Extra Fire/i.test(m));
