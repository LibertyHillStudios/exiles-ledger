// Search strings for the stash's "Highlight Items" box, so the game itself picks out the items
// worth copying. Each string is built only from operators that appear in the guide's own vendor
// search string (the one its author wrote for the vendor's search box), so it uses syntax the
// guide already shows the game accepting. What the game was seen to do with such strings is
// written down in companion/data/search-tried.json: it dims what does not match, it takes
// nothing with a no-break space in it (the guide's text as imported is full of them), and only
// some forms have been seen to work.
import { readFileSync } from 'node:fs';
import { activeBracket } from './advisor.mjs';
import { totals } from './character.mjs';

// What the game was seen to do (see the file's own "about").
const TRIED = JSON.parse(readFileSync(new URL('../data/search-tried.json', import.meta.url), 'utf8'));

// A string as the game takes it: every kind of space an ordinary space. The guide's page writes
// its search string with no-break spaces, and the game matched nothing with one in it.
export const plainSpaces = (text) => String(text ?? '').replace(/[\u00a0\u2000-\u200b\u202f\u3000]/g, ' ');

// The guide's vendor search string: the line after "Vendor Regex:" in a bracket's summary, the
// character's own bracket first.
export function vendorString(build, bracket) {
  const order = [bracket, ...(build?.brackets || [])].filter(Boolean);
  for (const b of order) {
    const m = /Vendor Regex:\s*\n\s*(.+)/.exec(b.summary || '');
    if (m) return { text: plainSpaces(m[1]).trim(), bracket: b.title };
  }
  return null;
}

// The operators a search string uses: quotes, negation, alternation, groups, character classes
// (and a range inside one), anchors, the wildcard and repetition, and each backslash escape.
export function operatorsOf(text) {
  const ops = new Set();
  let inClass = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { ops.add(`\\${text[i + 1] ?? ''}`); i++; continue; }
    if (c === '[') inClass = true;
    if (c === ']') inClass = false;
    if (c === '-' && inClass) { ops.add('range'); continue; }
    if ('"!|()[]^$.*+?{}'.includes(c)) ops.add(c);
  }
  return ops;
}

export const usesOnly = (text, allowed) => [...operatorsOf(text)].every((op) => allowed.has(op));

// Whether a string is of a form the game was seen to take: quoted terms, no more of them together
// than a working string had, every sign in it one that a working string used.
const termsOf = (text) => (/^"[^"]*"( "[^"]*")*$/.test(text) ? text.match(/"[^"]*"/g) : null);
export const mostTerms = (tried = TRIED) => Math.max(1, ...(tried?.worked || []).map((s) => termsOf(s)?.length || 1));
export function triedForm(text, tried = TRIED) {
  const terms = termsOf(text);
  if (!terms || terms.length > mostTerms(tried)) return false;
  const seen = new Set((tried?.worked || []).flatMap((s) => [...operatorsOf(s)]));
  return [...operatorsOf(text)].every((op) => seen.has(op));
}

// The game's item class names for the guide's item class words (as they appear in a copied item's
// "Item Class:" line; slotFor in itemtext.mjs reads the same names).
const CLASS = { helmet: 'Helmets', 'body-armour': 'Body Armours', gloves: 'Gloves', boots: 'Boots', belt: 'Belts', amulet: 'Amulets', ring: 'Rings', crossbow: 'Crossbows', staff: 'Staves' };
const SLOT_WORD = { helmet: 'helmets', 'body-armour': 'body armours', gloves: 'gloves', boots: 'boots', belt: 'belts', amulet: 'amulets', ring: 'rings', crossbow: 'crossbows', staff: 'staves' };
const list = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0]);

const wornIn = (character, slot) => character.equipment.filter((i) => i.slot === slot);
const statOf = (items, key) => totals({ equipment: items, passives: { questRewards: [] } })[key];

// Up to three strings for this character at its guide bracket, each with a plain description.
export function searchStrings(character, build, tried = TRIED) {
  if (!character || !build) return { strings: [], vendor: null, why: 'No guide is in use for this character, so there is no guide search syntax to build from.' };
  const { bracket } = activeBracket(build, character);
  const vendor = vendorString(build, bracket);
  if (!vendor) return { strings: [], vendor: null, why: 'The guide has no vendor search string, so there is no search syntax known to work.' };
  const allowed = operatorsOf(vendor.text);
  // Between two quoted terms, and after "s:" in an item class term: an ordinary space. (The guide's
  // own separators were copied here once; they are no-break spaces, and the game took none.)
  const between = ' ';
  const afterClass = ' ';
  const positive = /"([^"!][^"]*)"\s*$/u.exec(vendor.text)?.[1] || '';
  const slots = bracket.equipment?.slots || {};
  const out = [];

  // 1. Resistances: the guide's own resistance term, copied as it is.
  const res = positive.split('|').find((p) => /res$/.test(p) && /%/.test(p));
  if (res) {
    const range = /^\[(\d)-(\d)\]\\d%/.exec(res);
    out.push({ id: 'resistance', text: `"${res}"`, description: `Picks out any item with ${range ? `a resistance from ${range[1]}0% to ${range[2]}9%` : 'a resistance the guide\'s term matches'}. This term is copied from the guide's vendor search.`, from: 'Guide' });
  }

  // 2. Maximum Life, on the slots where the guide's gear has it and the worn piece has less.
  const lifeSlots = Object.entries(slots).map(([slot, i]) => ({ slot, cls: i.itemClass, want: Number((i.mods || []).map((m) => /^\+(\d+) to maximum Life$/.exec(m)?.[1]).find(Boolean)) }))
    .filter((x) => x.want && CLASS[x.cls] && statOf(wornIn(character, x.slot), 'life') < x.want);
  const lifeClasses = [...new Set(lifeSlots.map((x) => x.cls))];
  if (lifeClasses.length) {
    out.push({ id: 'life', text: `"s:${afterClass}(${lifeClasses.map((c) => CLASS[c]).join('|')})"${between}"^\\+.*maximum Life$"`, description: `Picks out ${list(lifeClasses.map((c) => SLOT_WORD[c]))} with flat maximum Life. The guide's gear for ${bracket.title} has Life there and yours has less.`, from: 'Guide' });
  }

  // 3. Movement speed on boots, when the guide's boots have more than the worn pair.
  const boots = Object.entries(slots).find(([slot]) => slot === 'boots')?.[1];
  const wantMove = Number((boots?.mods || []).map((m) => /^(\d+)% increased Movement Speed$/.exec(m)?.[1]).find(Boolean));
  if (wantMove && statOf(wornIn(character, 'boots'), 'movementSpeed') < wantMove && /movem/.test(positive)) {
    out.push({ id: 'movement', text: `"s:${afterClass}Boots"${between}"movem"`, description: `Picks out boots with movement speed. The guide's boots for ${bracket.title} have ${wantMove}% and yours have less. "movem" is the guide's own term.`, from: 'Guide' });
  }

  // 4. The weapon by the stat the guide's weapon carries first, when it is increased Physical Damage.
  const weapon = slots.weapon;
  if (weapon && CLASS[weapon.itemClass] && (weapon.mods || []).some((m) => /increased Physical Damage$/.test(m))) {
    out.push({ id: 'weapon', text: `"s:${afterClass}${CLASS[weapon.itemClass]}"${between}"increased Physical Damage"`, description: `Picks out ${SLOT_WORD[weapon.itemClass]} with increased Physical Damage, the stat on the guide's weapon for ${bracket.title}.`, from: 'Guide' });
  }

  const strings = out.filter((s) => usesOnly(s.text, allowed)).slice(0, 3).map((s) => ({ ...s, tried: triedForm(s.text, tried) }));
  // What the page needs to say the same of a string it makes itself: when and where strings were
  // tried, what the game did, and the signs the working ones used.
  const seen = [...new Set((tried?.worked || []).flatMap((s) => [...operatorsOf(s)]))];
  return { strings, vendor: { text: vendor.text, bracket: vendor.bracket, operators: [...allowed] }, tried: tried ? { effect: tried.effect, ops: seen, terms: mostTerms(tried) } : null, why: null, bracket: bracket.title };
}
