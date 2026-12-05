#!/usr/bin/env node
// Builds the passive tree file the dashboard draws from Path of Building's tree data.
// Usage: node tools/build-tree.mjs <PathOfBuilding-PoE2>/src/TreeData/<version>/tree.json companion/data/tree.json
// Each node becomes [x, y, kind, name, stats, ascendancy, icon] and each link [from, to, orbit]:
// orbit 0 is a straight line, any other number an arc on the orbit of that radius (its sign is
// the side the arc bows to). The orbit radii are kept so the page can draw those arcs.
import { readFileSync, writeFileSync } from 'node:fs';

const [src, out] = process.argv.slice(2);
if (!src || !out) {
  console.error('usage: build-tree.mjs <tree.json> <out.json>');
  process.exit(2);
}
const tree = JSON.parse(readFileSync(src, 'utf8'));
const radii = tree.constants.orbitRadii;
const angles = tree.constants.orbitAnglesByOrbit;

const kindOf = (n) => {
  if (n.classesStart) return 'start';
  if (n.isAscendancyStart) return 'ascStart';
  if (n.isKeystone) return 'keystone';
  if (n.isNotable) return 'notable';
  if (n.isJewelSocket) return 'jewel';
  if (n.isAttribute) return 'attribute';
  return 'small';
};

// Path of Building's data breaks a long stat over two lines ("Gain 4% of Damage as Extra Fire Damage for",
// "every different Grenade fired in the past 8 seconds"). A stat of the game starts with a capital, a
// number or a sign, so a line that starts in lower case is the rest of the line before it. One case is
// not: a list under a line that ends in a colon ("Storm and Plant Spells:", "deal 50% more damage",
// "cost 50% less"), whose items stay lines of their own.
function wholeStats(stats) {
  const out = []; let list = false;
  for (const line of stats) {
    const rest = /^[a-z]/.test(line) && out.length;
    if (rest && !list && !/:$/.test(out[out.length - 1])) out[out.length - 1] += ` ${line}`;
    else { list = rest ? true : false; out.push(line); }
  }
  return out;
}

const nodes = {};
const links = [];
for (const [id, n] of Object.entries(tree.nodes)) {
  // Path of Building numbers groups from 1; the list here starts at 0. Each group names its own
  // nodes, which is the check that the right one was picked.
  const g = [tree.groups[n.group - 1], tree.groups[n.group]].find((x) => x?.nodes?.includes(Number(id)));
  if (!g || n.orbit === undefined) continue;
  const angle = angles[n.orbit]?.[n.orbitIndex] ?? 0;
  const r = radii[n.orbit] ?? 0;
  const x = Math.round(g.x + Math.sin(angle) * r);
  const y = Math.round(g.y - Math.cos(angle) * r);
  nodes[id] = [x, y, kindOf(n), n.name || '', wholeStats(n.stats || []), n.ascendancyName || '', n.icon || ''];
  for (const c of n.connections || []) {
    // 2147483647 marks a link the game does not draw.
    if (tree.nodes[c.id] && c.orbit !== 2147483647) links.push([Number(id), c.id, c.orbit || 0]);
  }
}
// `base` is what a character of the class starts with (the tree data's base_str, base_dex, base_int):
// the dashboard adds the tree's and the gear's attributes to it (companion/lib/upgrades.mjs).
const classes = tree.classes.map((c) => ({ name: c.name, base: { str: c.base_str, dex: c.base_dex, int: c.base_int }, ascendancies: (c.ascendancies || []).map((a) => ({ id: a.internalId, name: a.name })) }));
writeFileSync(out, JSON.stringify({ version: tree.tree, orbitRadii: radii, nodes, links, classes }));
console.log(`${Object.keys(nodes).length} nodes, ${links.length} links, tree ${tree.tree} -> ${out}`);
