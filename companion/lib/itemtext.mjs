// Reads the text the game puts on the clipboard when you press Ctrl+C over an item
// (Ctrl+Alt+C adds each modifier's tier). One copy is one read: Grinding Gear Games' rules
// for tools allow the clipboard to be read once per manual key press.
const RULE = /^-{4,}$/;
const HEADER = /^\{\s*(.+?)\s*\}$/;
const TAG = /\s*\((implicit|rune|enchant|crafted|desecrated|fractured|augmented|unmet|mutated|sanctified)\)\s*$/;

export const looksLikeItem = (text) => typeof text === 'string' && /^Item Class: .+/.test(text.trimStart()) && text.includes('--------');

export function parseItemText(text) {
  if (!looksLikeItem(text)) return null;
  return parseReadText(text);
}

// The same reading for text this program built itself from a tooltip picture, where an item with
// nothing under its name (an uncut gem, a currency item whose count was not read) has no rule line.
export function parseReadText(text) {
  if (typeof text !== 'string' || !/^Item Class: .+\nRarity: .+\n.+/.test(text.trimStart())) return null;
  const sections = [[]];
  for (const raw of text.replace(/\r/g, '').trim().split('\n')) {
    const line = raw.trimEnd();
    if (RULE.test(line.trim())) sections.push([]);
    else sections[sections.length - 1].push(line);
  }
  const head = sections.shift() || [];
  const item = {
    itemClass: null, rarity: null, name: '', base: '', properties: {}, requirements: {}, itemLevel: null,
    sockets: null, implicit: [], explicit: [], rune: [], enchant: [], crafted: [], notes: [], stackSize: null,
    corrupted: false, unidentified: false, mirrored: false, quality: null, flavour: null, recovers: null,
    unmet: [], // requirements the game marks "(unmet)" in the copy: level, str, dex, int
  };
  const rec = /^Recovers ([\d,]+)(?:\([^)]*\))? (Life|Mana) over ([\d.]+)/m.exec(text);
  if (rec) item.recovers = { amount: Number(rec[1].replace(/,/g, '')), kind: rec[2], seconds: Number(rec[3]) };
  const names = [];
  for (const line of head) {
    let m;
    if ((m = /^Item Class: (.+)$/.exec(line))) item.itemClass = m[1].trim();
    else if ((m = /^Rarity: (.+)$/.exec(line))) item.rarity = m[1].trim();
    else if (line.trim()) names.push(line.trim());
  }
  if (names.length >= 2) [item.name, item.base] = [names[0], names[names.length - 1]];
  else item.base = names[0] || '';

  let seenItemLevel = false;
  for (const sec of sections) {
    const lines = sec.filter((l) => l.trim());
    if (!lines.length) continue;
    const first = lines[0];
    if (lines.length === 1 && /^(Corrupted|Unidentified|Mirrored|Twice Corrupted)$/.test(first)) {
      if (/Corrupted/.test(first)) item.corrupted = true;
      if (first === 'Unidentified') item.unidentified = true;
      if (first === 'Mirrored') item.mirrored = true;
      continue;
    }
    if (/^Requirements?:?$/.test(first) || /^Requires:? /.test(first)) {
      const body = lines.join(', ').replace(/^Requirements?:?,?\s*|^Requires:?\s*/, '');
      for (const part of body.split(',')) {
        const unmet = /\(unmet\)\s*$/.test(part.trim());
        const p = part.replace(TAG, '').trim();
        let m;
        let key = null;
        if ((m = /^Level:? (\d+)/.exec(p))) { key = 'level'; item.requirements.level = Number(m[1]); }
        else if ((m = /^(\d+) (Str|Dex|Int)/.exec(p)) || (m = /^(Str|Dex|Int)\w*:? (\d+)/.exec(p))) {
          const [a, b] = [m[1], m[2]];
          key = (/^\d+$/.test(a) ? b : a).toLowerCase().slice(0, 3);
          item.requirements[key] = Number(/^\d+$/.test(a) ? a : b);
        }
        if (unmet && key && !item.unmet.includes(key)) item.unmet.push(key);
      }
      continue;
    }
    if (/^Item Level: \d+/.test(first)) {
      item.itemLevel = Number(first.match(/\d+/)[0]);
      seenItemLevel = true;
      continue;
    }
    if (/^Sockets: /.test(first)) { item.sockets = first.replace('Sockets: ', '').trim().split(/\s+/).length; continue; }
    if (/^Stack Size: /.test(first)) {
      const m = /^Stack Size: ([\d,]+)\/([\d,]+)/.exec(first);
      if (m) item.stackSize = { have: Number(m[1].replace(/,/g, '')), max: Number(m[2].replace(/,/g, '')) };
      for (const l of lines.slice(1)) addProperty(item, l);
      continue;
    }
    const allProps = lines.every((l) => /^[A-Z][A-Za-z '()%-]+: .+/.test(l.replace(TAG, '')) || /^[A-Z][A-Za-z ,'-]+$/.test(l));
    if (!seenItemLevel && allProps && !lines.some((l) => TAG.test(l) && /(implicit|rune|enchant)\)/.test(l))) {
      for (const l of lines) addProperty(item, l);
      continue;
    }
    if (lines.every((l) => /\((implicit)\)\s*$/.test(l))) { item.implicit.push(...lines.map(strip)); continue; }
    if (lines.every((l) => /\((rune)\)\s*$/.test(l))) { item.rune.push(...lines.map(strip)); continue; }
    if (lines.every((l) => /\((enchant)\)\s*$/.test(l))) { item.enchant.push(...lines.map(strip)); continue; }
    if (seenItemLevel || lines.some((l) => /\d/.test(l) && !/: /.test(l))) {
      // Advanced copies (Ctrl+Alt+C, or the game's detailed setting) put a line such as
      // "{ Implicit Modifier - Mana }" above each modifier, which says what kind it is.
      const looksLikeMods = lines.some((l) => !HEADER.test(l.trim()) && /\d|Grants Skill|Has \d|Cannot|Always|Leeches/.test(l));
      if (looksLikeMods && item.rarity !== 'Currency' && item.itemClass !== 'Stackable Currency') {
        let kind = 'explicit';
        for (const raw of lines) {
          const l = raw.trim();
          const head = HEADER.exec(l);
          if (head) { kind = /Implicit/i.test(head[1]) ? 'implicit' : /Rune/i.test(head[1]) ? 'rune' : /Enchant/i.test(head[1]) ? 'enchant' : /Crafted/i.test(head[1]) ? 'crafted' : 'explicit'; continue; }
          if (/^\(.*\)$/.test(l)) continue; // an explanation line under a modifier
          const tagged = /\((implicit|rune|enchant|crafted)\)\s*$/.exec(l)?.[1];
          const k = tagged || kind;
          if (k === 'crafted') { item.crafted.push(strip(l)); item.explicit.push(strip(l)); }
          else item[k].push(strip(l));
        }
        continue;
      }
    }
    if (!item.flavour && lines.every((l) => !/\d/.test(l)) && item.rarity === 'Unique') { item.flavour = lines.join(' '); continue; }
    item.notes.push(lines.join(' '));
  }
  return item;
}

const strip = (l) => l.replace(/\s*\((implicit|rune|enchant|crafted|desecrated|fractured|mutated|sanctified)\)\s*$/g, '').replace(/\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g, '').trim();

function addProperty(item, line) {
  const clean = line.replace(TAG, '').trim();
  const m = /^([^:]+): (.+)$/.exec(clean);
  if (!m) { if (clean) item.properties[clean] = true; return; }
  item.properties[m[1].trim()] = m[2].trim();
  if (m[1].trim() === 'Quality') item.quality = m[2].trim();
}

// Which slot an item class goes in, or null when it is not worn.
export function slotFor(itemClass) {
  const c = String(itemClass || '');
  if (/Crossbows/.test(c)) return 'weapon';
  if (/Staves|Bows|Wands|Sceptres|Maces|Quarterstaves|Spears|Flails|Swords|Axes|Daggers|Claws|Talismans/.test(c)) return 'weapon';
  if (/Shields|Bucklers|Foci|Quivers/.test(c)) return 'offHand';
  if (/Helmets/.test(c)) return 'helmet';
  if (/Body Armours/.test(c)) return 'body';
  if (/Gloves/.test(c)) return 'gloves';
  if (/Boots/.test(c)) return 'boots';
  if (/Belts/.test(c)) return 'belt';
  if (/Amulets/.test(c)) return 'amulet';
  if (/Rings/.test(c)) return 'ring';
  if (/Life Flasks/.test(c)) return 'flaskLife';
  if (/Mana Flasks/.test(c)) return 'flaskMana';
  if (/Charms/.test(c)) return 'charm';
  if (/Jewels/.test(c)) return 'jewel';
  return null;
}
