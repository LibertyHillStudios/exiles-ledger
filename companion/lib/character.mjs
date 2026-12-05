// Turns the character Path of Building fetched from Grinding Gear Games' API into the
// plain shape the dashboard and the advice use. Nothing is guessed: a field the API did not
// send stays absent.
import { artPath } from './art.mjs';
import { plain } from './clientlog.mjs';

const SLOT_NAMES = {
  Weapon: 'Weapon', Offhand: 'Off hand', Weapon2: 'Weapon (set 2)', Offhand2: 'Off hand (set 2)',
  Helm: 'Helmet', BodyArmour: 'Body armour', Gloves: 'Gloves', Boots: 'Boots', Belt: 'Belt',
  Amulet: 'Amulet', Ring: 'Ring (left)', Ring2: 'Ring (right)', Ring3: 'Ring (extra)',
};
const SLOT_KEYS = {
  Weapon: 'weapon', Offhand: 'offHand', Weapon2: 'weaponSet2', Offhand2: 'offHandSet2', Helm: 'helmet',
  BodyArmour: 'body', Gloves: 'gloves', Boots: 'boots', Belt: 'belt', Amulet: 'amulet', Ring: 'ringLeft',
  Ring2: 'ringRight', Ring3: 'ringExtra',
};

const value = (p) => (p.values || []).map((v) => v[0]).join(', ');

// "Recovers {0} Life over {1} Seconds" with values 490 and 4 reads "Recovers 490 Life over 4 Seconds".
function property(p) {
  const name = plain(p.name);
  if (/\{\d\}/.test(name)) return { name: name.replace(/\{(\d)\}/g, (_, i) => p.values?.[Number(i)]?.[0] ?? '?'), value: '' };
  return { name, value: plain(value(p)) };
}

const artUrl = (icon) => { const a = artPath(icon); return a ? `/art/game/${a.path}.webp` : null; };

const requirement = (item, name) => {
  const r = (item.requirements || []).find((q) => plain(q.name) === name);
  return r ? Number(r.values?.[0]?.[0]) : null;
};

const mods = (list) => (list || []).map((m) => plain(typeof m === 'string' ? m : m.description));

function gearItem(item) {
  const id = item.inventoryId;
  let slot = SLOT_KEYS[id];
  let slotName = SLOT_NAMES[id];
  if (id === 'Flask') {
    const isCharm = (item.properties || []).some((p) => plain(p.name) === 'Charm');
    const isMana = /Mana Flask/.test(item.typeLine);
    slot = isCharm ? `charm${item.x}` : isMana ? 'flaskMana' : 'flaskLife';
    slotName = isCharm ? 'Charm' : isMana ? 'Mana flask' : 'Life flask';
  }
  const crafted = (item.explicitMods || []).filter((m) => m?.flags?.crafted).map((m) => plain(m.description));
  const art = artPath(item.icon);
  return {
    slot: slot || id,
    slotName: slotName || id,
    name: item.name || '',
    base: item.typeLine,
    rarity: item.rarity || item.frameTypeId || 'Normal',
    itemLevel: item.ilvl ?? null,
    requiredLevel: requirement(item, 'Level'),
    requirements: Object.fromEntries([['level', 'Level'], ['str', 'Str'], ['dex', 'Dex'], ['int', 'Int']].map(([k, n]) => [k, requirement(item, n)]).filter(([, v]) => v !== null)),
    icon: item.icon || null,
    art: art ? `/art/game/${art.path}.webp` : null,
    cells: art ? [art.w, art.h] : [item.w || 1, item.h || 1],
    properties: (item.properties || []).map(property).filter((p) => p.value || p.name),
    implicit: mods(item.implicitMods),
    explicit: mods(item.explicitMods),
    crafted,
    rune: mods(item.runeMods),
    enchant: mods(item.enchantMods),
    sockets: (item.sockets || []).map((s) => s.type),
    socketed: (item.socketedItems || []).map((s) => s.typeLine),
    socketedArt: (item.socketedItems || []).map((s) => artUrl(s.icon)),
    corrupted: !!item.corrupted,
    flavour: (item.flavourText || []).map(plain).join(' ').trim() || null,
  };
}

function skill(item) {
  const props = (item.properties || []).map(property);
  const find = (n) => props.find((p) => p.name === n)?.value ?? null;
  const tags = props.find((p) => !p.value && p.name.includes(','))?.name || props[0]?.name || '';
  return {
    name: item.typeLine,
    group: item.inventoryId, // SkillSlots, DefaultAttackSkills, AscendancySkills
    position: item.x ?? 0,
    level: Number(find('Level')) || null,
    quality: find('Quality'),
    tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
    cost: find('Cost'),
    cooldown: find('Cooldown Time'),
    reservation: find('Reservation'),
    requiredLevel: requirement(item, 'Level'),
    icon: item.gemSkill || item.icon || null,
    art: artUrl(item.gemSkill || item.icon),
    gemArt: artUrl(item.icon),
    sockets: (item.sockets || []).length,
    supports: (item.socketedItems || []).map((s) => ({ name: s.typeLine, icon: s.icon || null, art: artUrl(s.icon) })),
    stats: (item.gemTabs?.[0]?.pages?.[0]?.stats || []).map((s) => plain(s).replace(/\n/g, ' ')),
  };
}

const ASCENDANCIES = {
  Mercenary1: ['Mercenary', 'Tactician'], Mercenary2: ['Mercenary', 'Witchhunter'], Mercenary3: ['Mercenary', 'Gemling Legionnaire'],
};

// tree.classes lists every class with its ascendancies and their internal ids ("Mercenary3").
export function className(internal, tree) {
  for (const c of tree?.classes || []) {
    if (c.name === internal) return { class: c.name, ascendancy: null };
    const a = c.ascendancies.find((x) => x.id === internal);
    if (a) return { class: c.name, ascendancy: a.name };
  }
  const known = ASCENDANCIES[internal];
  return known ? { class: known[0], ascendancy: known[1] } : { class: internal, ascendancy: null };
}

export function normalizeCharacter(raw, tree, fetchedAt) {
  const c = raw.character || raw;
  const names = className(c.class, tree);
  const attributeChoices = {};
  for (const [id, o] of Object.entries(c.passives?.skill_overrides || {})) attributeChoices[id] = o.name;
  return {
    name: c.name,
    class: names.class,
    ascendancy: names.ascendancy,
    league: c.league,
    level: c.level,
    experience: c.experience,
    gameVersion: c.metadata?.version || null,
    fetchedAt,
    equipment: (c.equipment || []).map(gearItem),
    skills: (c.skills || []).map(skill).sort((a, b) => a.group.localeCompare(b.group) || a.position - b.position),
    jewels: (c.jewels || []).map(gearItem),
    passives: {
      jewelSockets: (c.passives?.hashes || []).filter((id) => tree?.nodes?.[id]?.[2] === 'jewel').length,
      allocated: c.passives?.hashes || [],
      weaponSets: c.passives?.specialisations || {},
      attributeChoices,
      questRewards: (c.passives?.quest_stats || []).map(plain),
    },
  };
}

// Adds up what the gear and quest rewards give for the numbers the guide cares about.
// A piece's rarity: its "N% increased Rarity of Items found" lines added together (a magic piece can
// carry the line twice, as a prefix and as a suffix). Takes a parsed item or its lines.
const RARITY = /^(\d+)% increased Rarity of Items found$/;
export function rarityOf(item) {
  const lines = Array.isArray(item) ? item : [...(item?.implicit || []), ...(item?.explicit || []), ...(item?.rune || []), ...(item?.enchant || [])];
  return lines.reduce((n, l) => { const m = RARITY.exec(l); return m ? n + Number(m[1]) : n; }, 0);
}

export function totals(character) {
  const sum = { life: 0, fire: 0, cold: 0, lightning: 0, chaos: 0, movementSpeed: 0, spirit: 0, strength: 0, dexterity: 0, intelligence: 0 };
  const lines = [...character.equipment.flatMap((i) => (i.slot.startsWith('flask') || i.slot.startsWith('charm') ? [] : [...i.implicit, ...i.explicit, ...i.rune, ...i.enchant])), ...character.passives.questRewards];
  for (const line of lines) {
    let m;
    if ((m = /^\+(\d+) to maximum Life$/.exec(line))) sum.life += Number(m[1]);
    else if ((m = /^\+(\d+)% to (Fire|Cold|Lightning|Chaos) Resistance$/.exec(line))) sum[m[2].toLowerCase()] += Number(m[1]);
    else if ((m = /^\+(\d+)% to all Elemental Resistances$/.exec(line))) { sum.fire += Number(m[1]); sum.cold += Number(m[1]); sum.lightning += Number(m[1]); }
    else if ((m = /^\+(\d+)% to (Fire|Cold|Lightning) and (Fire|Cold|Lightning) Resistances$/.exec(line))) { sum[m[2].toLowerCase()] += Number(m[1]); sum[m[3].toLowerCase()] += Number(m[1]); }
    else if ((m = /^(\d+)% increased Movement Speed$/.exec(line))) sum.movementSpeed += Number(m[1]);
    else if ((m = /^\+(\d+) to Spirit$/.exec(line))) sum.spirit += Number(m[1]);
    else if ((m = /^\+(\d+) to (Strength|Dexterity|Intelligence)$/.exec(line))) sum[m[2].toLowerCase()] += Number(m[1]);
    else if ((m = /^\+(\d+) to all Attributes$/.exec(line))) { sum.strength += Number(m[1]); sum.dexterity += Number(m[1]); sum.intelligence += Number(m[1]); }
  }
  return sum;
}
