#!/usr/bin/env node
// Builds companion/data/gemlevels.json: for every skill gem, the character level each gem level
// needs, from Path of Building's skill data (Data/Skills/act_*.lua: each skill's `levels` table
// gives `levelRequirement` per gem level). The dashboard uses it to say which skill an uncut skill
// gem in the stash can raise now (companion/lib/upgrades.mjs).
//
// It also holds what the attribute advice needs (companion/lib/attributes.mjs): each skill gem's
// three attribute shares (Data/Gems.lua: reqStr, reqDex, reqInt, the `multi` of Path of Building's
// calcLib.getGemStatRequirement), and each support gem's colour as the attribute it asks 5 of
// (Data/Skills/sup_*.lua: color 1 is Strength, 2 Dexterity, 3 Intelligence).
//
// Usage: node tools/build-gemlevels.mjs [<Path of Building data folder>]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.argv[2] || join(homedir(), '.var/app/community.pathofbuilding.PathOfBuilding/data/RustyPathOfBuilding2/Data');
const beside = (name) => { const f = join(dataDir, '..', name); return existsSync(f) ? readFileSync(f, 'utf8') : ''; };

// One skill is `skills["Id"] = {` up to the next one. Its name is the first `name = "..."` at one
// tab; its levels are the `[n] = { ... levelRequirement = r ... }` lines of its `levels` table.
// A skill of several parts repeats nothing here: the table is the gem's own.
export function parseSkills(lua) {
  const out = {};
  const blocks = lua.split(/^skills\["[^"]+"\] = \{$/m).slice(1);
  for (const block of blocks) {
    const name = /^\tname = "([^"]+)",$/m.exec(block)?.[1];
    const table = /^\tlevels = \{\n([\s\S]*?)^\t\},$/m.exec(block)?.[1];
    if (!name || !table) continue;
    const needs = [];
    for (const m of table.matchAll(/^\t\t\[(\d+)\] = \{[^\n]*?levelRequirement = (\d+)/gm)) needs[Number(m[1])] = Number(m[2]);
    if (needs.length < 2) continue;
    // Index 0 is unused: needs[n] is what gem level n asks of the character.
    const list = Array.from({ length: needs.length }, (_, i) => (i === 0 ? null : needs[i] ?? null));
    // Two skills can share a name (a player's skill and a monster's). The player's comes with a
    // gem, so the one with the longer table of levels is kept.
    if (!out[name] || list.length > out[name].length) out[name] = list;
  }
  return out;
}

// Data/Gems.lua: one gem is `["Metadata/..."] = {` up to its closing `},` at one tab. A skill gem's
// shares are kept as [str, dex, int]; a support's are left out (a support asks a flat 5, by colour).
export function parseShares(lua) {
  const out = {};
  for (const block of lua.split(/^\t\["[^"]+"\] = \{$/m).slice(1)) {
    const name = /^\t\tname = "([^"]+)",$/m.exec(block)?.[1];
    const n = (k) => Number(new RegExp(`^\\t\\t${k} = (\\d+),$`, 'm').exec(block)?.[1] ?? NaN);
    const shares = [n('reqStr'), n('reqDex'), n('reqInt')];
    if (!name || shares.some(Number.isNaN) || /^\t\t\tsupport = true,$/m.test(block)) continue;
    // Two gems can share a name (a skill and the monster's copy): the one that asks something is kept.
    if (!out[name] || shares.some((x) => x > 0)) out[name] = shares;
  }
  return out;
}

// Data/Skills/sup_*.lua: each support's `color`, as the attribute a socketed support of it asks for.
export function parseSupportColours(lua) {
  const out = {};
  for (const block of lua.split(/^skills\["[^"]+"\] = \{$/m).slice(1)) {
    const name = /^\tname = "([^"]+)",$/m.exec(block)?.[1];
    const colour = ['str', 'dex', 'int'][Number(/^\tcolor = (\d),$/m.exec(block)?.[1]) - 1];
    if (name && colour && /^\tsupport = true,$/m.test(block) && !/^\thidden = true,$/m.test(block)) out[name] = colour;
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const skills = {};
  for (const file of ['act_str.lua', 'act_dex.lua', 'act_int.lua']) {
    const f = join(dataDir, 'Skills', file);
    if (!existsSync(f)) { console.error(`missing ${f}`); process.exit(1); }
    Object.assign(skills, parseSkills(readFileSync(f, 'utf8')));
  }
  const gemsFile = join(dataDir, 'Gems.lua');
  if (!existsSync(gemsFile)) { console.error(`missing ${gemsFile}`); process.exit(1); }
  const shares = parseShares(readFileSync(gemsFile, 'utf8'));
  const supports = {};
  for (const file of ['sup_str.lua', 'sup_dex.lua', 'sup_int.lua']) {
    const f = join(dataDir, 'Skills', file);
    if (!existsSync(f)) { console.error(`missing ${f}`); process.exit(1); }
    Object.assign(supports, parseSupportColours(readFileSync(f, 'utf8')));
  }
  const version = {
    pathOfBuilding: /<Version[^>]*\bnumber="([^"]+)"/.exec(beside('manifest.xml'))?.[1] || null,
    game: JSON.parse(readFileSync(join(root, 'companion/data/wording.json'), 'utf8')).version?.game || null,
  };
  const out = {
    builtFrom: 'Path of Building (PoE2) data: Data/Skills/act_str.lua, act_dex.lua, act_int.lua (each skill\'s levels table, levelRequirement); Data/Gems.lua (each skill gem\'s reqStr, reqDex, reqInt, kept as shares [str, dex, int]); Data/Skills/sup_str.lua, sup_dex.lua, sup_int.lua (each support\'s color, kept as the attribute it asks 5 of)',
    version, skills, shares, supports,
  };
  writeFileSync(join(root, 'companion/data/gemlevels.json'), JSON.stringify(out));
  console.log(`${Object.keys(skills).length} skills, ${Object.keys(shares).length} with attribute shares, ${Object.keys(supports).length} supports -> companion/data/gemlevels.json (Path of Building ${version.pathOfBuilding}, game ${version.game})`);
}
