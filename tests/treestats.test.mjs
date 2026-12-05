// A passive's stat is one whole line on the page. Path of Building's data breaks a long stat over
// two lines; tools/build-tree.mjs puts them back together. Left broken, a stat reads "Gain 4% of Damage
// as Extra Fire Damage for; every different Grenade fired in the past 8 seconds".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const tree = JSON.parse(readFileSync(new URL('../companion/data/tree.json', import.meta.url), 'utf8'));
const nodes = Object.values(tree.nodes).map(([, , , name, stats]) => ({ name, stats }));

test('a stat the data broke over two lines is one line', () => {
  const demo = nodes.find((n) => n.name === 'Demolitionist');
  assert.deepEqual(demo.stats, ['Gain 4% of Damage as Extra Fire Damage for every different Grenade fired in the past 8 seconds']);
});

test('no stat line starts in lower case, but the items of a list under a line that ends in a colon', () => {
  const broken = [];
  for (const n of nodes) {
    let list = false;
    n.stats.forEach((line, i) => {
      if (!/^[a-z]/.test(line)) { list = false; return; }
      if (i > 0 && (/:$/.test(n.stats[i - 1]) || list)) { list = true; return; }
      broken.push(`${n.name}: ${n.stats[i - 1] ?? ''} / ${line}`);
    });
  }
  assert.deepEqual(broken, []);
});

test('a list under a colon keeps its items as lines of their own', () => {
  const w = nodes.find((n) => n.name === 'Wildsurge Incantation');
  assert.ok(w.stats.includes('deal 50% more damage') && w.stats.includes('cost 50% less'), JSON.stringify(w.stats));
});
