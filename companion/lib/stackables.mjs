// The items told by their name alone (currency, shards, essences, runes, soul cores, idols), from
// companion/data/stackables.json (tools/build-stackables.mjs builds it and names its sources).
import { readFileSync } from 'node:fs';

let items = null;
function all() {
  if (!items) {
    try { items = JSON.parse(readFileSync(new URL('../data/stackables.json', import.meta.url), 'utf8')).items; } catch { items = {}; }
  }
  return items;
}

// What is known of the item with this exact name, or null: { kind, class, stack, does: [lines] }.
export const stackableNamed = (name) => all()[name] || null;

// What it does, in a sentence or two for the page. A rune's or soul core's lines name the kind of
// item each applies in; the ones for weapons and armour are shown (the rest are for casters).
export function whatItDoes(known) {
  if (!known?.does?.length) return null;
  if (known.class !== 'Augment') return known.does.join('. ');
  const where = { Weapon: 'In a weapon', Armour: 'In armour', Helmet: 'In a helmet', Gloves: 'In gloves', Boots: 'In boots', 'Body armour': 'In a body armour', Shield: 'In a shield', Bow: 'In a bow' };
  const lines = known.does.filter((l) => !/: Bonded:/.test(l)).map((l) => { const [slot, ...rest] = l.split(': '); return where[slot] ? `${where[slot]}: ${rest.join(': ')}` : null; }).filter(Boolean);
  return lines.length ? lines.join('. ') : null;
}
